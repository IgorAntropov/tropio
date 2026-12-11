ALTER TABLE pois
    ADD COLUMN duplicate_conditions_revision_id uuid NOT NULL DEFAULT gen_random_uuid();

REVOKE UPDATE ON pois FROM tropio_geo_runtime;
GRANT UPDATE (head_revision_id) ON pois TO tropio_geo_runtime;

CREATE FUNCTION advance_poi_duplicate_conditions() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    previous geo.poi_revisions%ROWTYPE;
    following geo.poi_revisions%ROWTYPE;
BEGIN
    IF NEW.head_revision_id = OLD.head_revision_id THEN
        RETURN NEW;
    END IF;

    SELECT * INTO STRICT previous FROM geo.poi_revisions WHERE (poi_id, id) = (OLD.id, OLD.head_revision_id);
    SELECT * INTO STRICT following FROM geo.poi_revisions WHERE (poi_id, id) = (NEW.id, NEW.head_revision_id);

    IF previous.position_revision_id <> following.position_revision_id OR previous.category_id <> following.category_id OR (
        previous.visibility = 'global' AND previous.moderation_status = 'approved' AND previous.deleted_at IS NULL
        AND (following.visibility <> 'global' OR following.moderation_status <> 'approved' OR following.deleted_at IS NOT NULL)
    ) THEN
        NEW.duplicate_conditions_revision_id := gen_random_uuid();
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER poi_duplicate_conditions_head_change
    BEFORE UPDATE OF head_revision_id ON pois
    FOR EACH ROW EXECUTE FUNCTION advance_poi_duplicate_conditions();

CREATE TABLE poi_duplicate_pairs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    first_poi_id uuid NOT NULL REFERENCES pois (id),
    second_poi_id uuid NOT NULL REFERENCES pois (id),
    current_case_id uuid,
    UNIQUE (first_poi_id, second_poi_id),
    CHECK (first_poi_id < second_poi_id)
);

CREATE TABLE poi_duplicate_cases (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    pair_id uuid NOT NULL REFERENCES poi_duplicate_pairs (id),
    revision_id uuid NOT NULL DEFAULT gen_random_uuid(),
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'rejected', 'confirmed', 'withdrawn')),
    current_decision_id uuid,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (pair_id, id),
    CHECK ((state = 'pending') = (current_decision_id IS NULL))
);

ALTER TABLE poi_duplicate_pairs
    ADD CONSTRAINT poi_duplicate_pair_current_case_fk
    FOREIGN KEY (id, current_case_id) REFERENCES poi_duplicate_cases (pair_id, id);

CREATE UNIQUE INDEX poi_duplicate_cases_open_pair_idx ON poi_duplicate_cases (pair_id)
    WHERE state IN ('pending', 'confirmed');

CREATE INDEX poi_duplicate_cases_queue_idx ON poi_duplicate_cases (updated_at DESC, id DESC);

CREATE TABLE poi_duplicate_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES poi_duplicate_cases (id),
    actor_user_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (actor_user_id, idempotency_key)
);

CREATE INDEX poi_duplicate_reports_case_idx ON poi_duplicate_reports (case_id, created_at DESC, id DESC);

CREATE TABLE poi_duplicate_decisions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES poi_duplicate_cases (id),
    actor_user_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    action text NOT NULL CHECK (action IN ('confirm', 'reject', 'reconfirm', 'withdraw')),
    reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
    first_poi_revision_id uuid REFERENCES poi_revisions (id),
    second_poi_revision_id uuid REFERENCES poi_revisions (id),
    duplicate_poi_id uuid REFERENCES pois (id),
    primary_poi_id uuid REFERENCES pois (id),
    previous_decision_id uuid,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (case_id, id),
    UNIQUE (case_id, actor_user_id, idempotency_key),
    UNIQUE (case_id, id, duplicate_poi_id, primary_poi_id),
    FOREIGN KEY (case_id, previous_decision_id) REFERENCES poi_duplicate_decisions (case_id, id),
    CHECK (previous_decision_id IS DISTINCT FROM id),
    CHECK ((duplicate_poi_id IS NULL) = (primary_poi_id IS NULL)),
    CHECK (duplicate_poi_id <> primary_poi_id),
    CHECK (action NOT IN ('confirm', 'reconfirm') OR num_nonnulls(
        first_poi_revision_id, second_poi_revision_id, duplicate_poi_id, primary_poi_id) = 4)
);

ALTER TABLE poi_duplicate_cases
    ADD CONSTRAINT poi_duplicate_case_current_decision_fk
    FOREIGN KEY (id, current_decision_id) REFERENCES poi_duplicate_decisions (case_id, id);

CREATE FUNCTION guard_poi_duplicate_decision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    pair geo.poi_duplicate_pairs%ROWTYPE;
BEGIN
    SELECT p.* INTO STRICT pair FROM geo.poi_duplicate_pairs p
    JOIN geo.poi_duplicate_cases c ON c.pair_id = p.id WHERE c.id = NEW.case_id;

    IF (NEW.first_poi_revision_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM geo.poi_revisions WHERE (poi_id, id) = (pair.first_poi_id, NEW.first_poi_revision_id)
    )) OR (NEW.second_poi_revision_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM geo.poi_revisions WHERE (poi_id, id) = (pair.second_poi_id, NEW.second_poi_revision_id)
    )) OR (NEW.duplicate_poi_id IS NOT NULL AND NOT (
        (NEW.duplicate_poi_id, NEW.primary_poi_id) IN ((pair.first_poi_id, pair.second_poi_id), (pair.second_poi_id, pair.first_poi_id))
    )) THEN
        RAISE EXCEPTION 'Duplicate decision does not match the POI pair' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER poi_duplicate_decision_pair_guard
    BEFORE INSERT ON poi_duplicate_decisions
    FOR EACH ROW EXECUTE FUNCTION guard_poi_duplicate_decision();

CREATE TABLE poi_duplicate_links (
    duplicate_poi_id uuid PRIMARY KEY REFERENCES pois (id),
    primary_poi_id uuid NOT NULL REFERENCES pois (id),
    case_id uuid NOT NULL UNIQUE,
    decision_id uuid NOT NULL,
    duplicate_conditions_revision_id uuid NOT NULL,
    primary_conditions_revision_id uuid NOT NULL,
    FOREIGN KEY (case_id, decision_id, duplicate_poi_id, primary_poi_id)
        REFERENCES poi_duplicate_decisions (case_id, id, duplicate_poi_id, primary_poi_id),
    CHECK (duplicate_poi_id <> primary_poi_id)
);

CREATE INDEX poi_duplicate_links_primary_idx ON poi_duplicate_links (primary_poi_id, duplicate_poi_id);

CREATE FUNCTION guard_poi_duplicate_link() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    PERFORM id FROM geo.pois WHERE id IN (NEW.duplicate_poi_id, NEW.primary_poi_id) ORDER BY id FOR UPDATE;

    IF EXISTS (SELECT FROM geo.poi_duplicate_links WHERE duplicate_poi_id = NEW.primary_poi_id OR primary_poi_id = NEW.duplicate_poi_id) THEN
        RAISE EXCEPTION 'Duplicate links cannot be reciprocal or form a chain' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
        SELECT FROM geo.poi_duplicate_decisions WHERE (case_id, id) = (NEW.case_id, NEW.decision_id) AND action IN ('confirm', 'reconfirm')
    ) THEN
        RAISE EXCEPTION 'A duplicate link requires a confirming decision' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER poi_duplicate_link_guard
    BEFORE INSERT OR UPDATE ON poi_duplicate_links
    FOR EACH ROW EXECUTE FUNCTION guard_poi_duplicate_link();

REVOKE UPDATE, DELETE ON poi_duplicate_pairs, poi_duplicate_cases, poi_duplicate_reports, poi_duplicate_decisions FROM tropio_geo_runtime;
REVOKE UPDATE ON poi_duplicate_links FROM tropio_geo_runtime;
GRANT UPDATE (current_case_id) ON poi_duplicate_pairs TO tropio_geo_runtime;
GRANT UPDATE (revision_id, state, current_decision_id, updated_at) ON poi_duplicate_cases TO tropio_geo_runtime;
GRANT UPDATE (decision_id, duplicate_conditions_revision_id, primary_conditions_revision_id) ON poi_duplicate_links TO tropio_geo_runtime;
