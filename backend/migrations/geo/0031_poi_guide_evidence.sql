LOCK TABLE geo.pois, geo.poi_duplicate_links, geo.poi_author_withdrawals IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE geo.poi_guide_rule_start (
    singleton boolean PRIMARY KEY CHECK (singleton),
    starts_at timestamptz NOT NULL
);

INSERT INTO geo.poi_guide_rule_start VALUES (true, clock_timestamp());

CREATE TABLE geo.poi_guide_place_periods (
    poi_id uuid NOT NULL,
    author_id uuid NOT NULL,
    eligible_from timestamptz NOT NULL,
    eligible_until timestamptz,
    PRIMARY KEY (poi_id, eligible_from),
    CHECK (eligible_until > eligible_from)
);

CREATE UNIQUE INDEX poi_guide_place_open_idx ON geo.poi_guide_place_periods (poi_id) WHERE eligible_until IS NULL;
CREATE INDEX poi_guide_place_author_idx ON geo.poi_guide_place_periods (author_id, poi_id, eligible_from)
    INCLUDE (eligible_until);

CREATE TABLE geo.poi_guide_duplicate_periods (
    poi_id uuid NOT NULL,
    blocked_from timestamptz NOT NULL,
    blocked_until timestamptz,
    PRIMARY KEY (poi_id, blocked_from),
    CHECK (blocked_until > blocked_from)
);

CREATE UNIQUE INDEX poi_guide_duplicate_open_idx ON geo.poi_guide_duplicate_periods (poi_id) WHERE blocked_until IS NULL;

CREATE TABLE geo.poi_guide_withdrawals (
    author_id uuid PRIMARY KEY,
    blocked_from timestamptz NOT NULL
);

CREATE TABLE geo.poi_guide_runs (
    run_id uuid PRIMARY KEY,
    as_of timestamptz NOT NULL,
    window_start timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (isfinite(as_of) AND window_start = as_of - interval '24 hours')
);

CREATE INDEX poi_guide_runs_expiry_idx ON geo.poi_guide_runs (created_at);

CREATE VIEW geo.poi_guide_public_places AS
    SELECT p.id AS poi_id, p.author_user_id AS author_id
    FROM geo.pois p
    JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
    WHERE r.deleted_at IS NULL AND r.visibility = 'global' AND r.moderation_status = 'approved'
      AND r.approved_position_revision_id = r.position_revision_id;

INSERT INTO geo.poi_guide_place_periods (poi_id, author_id, eligible_from)
SELECT place.poi_id, place.author_id, rule.starts_at
FROM geo.poi_guide_public_places place CROSS JOIN geo.poi_guide_rule_start rule;

INSERT INTO geo.poi_guide_duplicate_periods (poi_id, blocked_from)
SELECT link.duplicate_poi_id, rule.starts_at
FROM geo.poi_duplicate_links link CROSS JOIN geo.poi_guide_rule_start rule;

INSERT INTO geo.poi_guide_withdrawals (author_id, blocked_from)
SELECT withdrawal.author_user_id, rule.starts_at
FROM geo.poi_author_withdrawals withdrawal CROSS JOIN geo.poi_guide_rule_start rule;

CREATE FUNCTION geo.capture_poi_guide_public_place() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    target_poi uuid := COALESCE(NEW.id, OLD.id);
    current_author uuid;
    active geo.poi_guide_place_periods%ROWTYPE;
    transition timestamptz;
BEGIN
    SELECT place.author_id INTO current_author FROM geo.poi_guide_public_places place WHERE place.poi_id = target_poi;
    SELECT * INTO active FROM geo.poi_guide_place_periods WHERE poi_id = target_poi AND eligible_until IS NULL;
    IF current_author IS NOT DISTINCT FROM active.author_id THEN
        RETURN NULL;
    END IF;

    SELECT greatest(geo.poi_integrity_transition_at(), max(eligible_until), active.eligible_from + interval '1 microsecond')
    INTO transition FROM geo.poi_guide_place_periods WHERE poi_id = target_poi;
    UPDATE geo.poi_guide_place_periods SET eligible_until = transition
    WHERE (poi_id, eligible_from) = (target_poi, active.eligible_from);
    IF current_author IS NOT NULL THEN
        INSERT INTO geo.poi_guide_place_periods (poi_id, author_id, eligible_from)
        VALUES (target_poi, current_author, transition);
    END IF;
    RETURN NULL;
END;
$$;

CREATE FUNCTION geo.capture_poi_guide_duplicate() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    target_poi uuid := COALESCE(NEW.duplicate_poi_id, OLD.duplicate_poi_id);
    active_from timestamptz;
    blocked boolean;
    transition timestamptz;
BEGIN
    SELECT EXISTS (SELECT FROM geo.poi_duplicate_links WHERE duplicate_poi_id = target_poi) INTO blocked;
    SELECT blocked_from INTO active_from FROM geo.poi_guide_duplicate_periods
    WHERE poi_id = target_poi AND blocked_until IS NULL;
    IF blocked = (active_from IS NOT NULL) THEN
        RETURN NULL;
    END IF;

    SELECT greatest(geo.poi_integrity_transition_at(), max(blocked_until), active_from + interval '1 microsecond')
    INTO transition FROM geo.poi_guide_duplicate_periods WHERE poi_id = target_poi;
    IF blocked THEN
        INSERT INTO geo.poi_guide_duplicate_periods (poi_id, blocked_from) VALUES (target_poi, transition);
    ELSE
        UPDATE geo.poi_guide_duplicate_periods SET blocked_until = transition
        WHERE (poi_id, blocked_from) = (target_poi, active_from);
    END IF;
    RETURN NULL;
END;
$$;

CREATE FUNCTION geo.capture_poi_guide_withdrawal() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    INSERT INTO geo.poi_guide_withdrawals (author_id, blocked_from)
    VALUES (NEW.author_user_id, geo.poi_integrity_transition_at());
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER poi_guide_public_place
    AFTER INSERT OR UPDATE OF head_revision_id, author_user_id OR DELETE ON geo.pois
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION geo.capture_poi_guide_public_place();

CREATE CONSTRAINT TRIGGER poi_guide_duplicate
    AFTER INSERT OR DELETE ON geo.poi_duplicate_links
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION geo.capture_poi_guide_duplicate();

CREATE CONSTRAINT TRIGGER poi_guide_withdrawal
    AFTER INSERT ON geo.poi_author_withdrawals
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION geo.capture_poi_guide_withdrawal();

REVOKE ALL ON geo.poi_guide_rule_start, geo.poi_guide_place_periods, geo.poi_guide_duplicate_periods,
    geo.poi_guide_withdrawals, geo.poi_guide_runs, geo.poi_guide_public_places FROM PUBLIC, tropio_geo_runtime;
GRANT SELECT ON geo.poi_guide_rule_start, geo.poi_guide_place_periods, geo.poi_guide_duplicate_periods,
    geo.poi_guide_withdrawals, geo.poi_guide_runs TO tropio_geo_runtime;
GRANT INSERT (run_id, as_of, window_start), DELETE ON geo.poi_guide_runs TO tropio_geo_runtime;
REVOKE EXECUTE ON FUNCTION geo.capture_poi_guide_public_place(),
    geo.capture_poi_guide_duplicate(), geo.capture_poi_guide_withdrawal() FROM PUBLIC, tropio_geo_runtime;
