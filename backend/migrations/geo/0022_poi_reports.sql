LOCK TABLE geo.pois, geo.poi_media IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE poi_report_public_revisions (
    poi_id uuid PRIMARY KEY REFERENCES geo.pois (id) ON DELETE CASCADE,
    revision_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
);

INSERT INTO geo.poi_report_public_revisions (poi_id)
SELECT id FROM geo.pois;

CREATE FUNCTION geo.advance_poi_report_head_revision() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    INSERT INTO geo.poi_report_public_revisions (poi_id) VALUES (NEW.id)
    ON CONFLICT (poi_id) DO UPDATE SET revision_id = EXCLUDED.revision_id;
    RETURN NULL;
END;
$$;

CREATE TRIGGER poi_report_revision_on_insert AFTER INSERT ON geo.pois
    FOR EACH ROW EXECUTE FUNCTION geo.advance_poi_report_head_revision();
CREATE TRIGGER poi_report_revision_on_head_change AFTER UPDATE OF head_revision_id ON geo.pois
    FOR EACH ROW WHEN (OLD.head_revision_id IS DISTINCT FROM NEW.head_revision_id)
    EXECUTE FUNCTION geo.advance_poi_report_head_revision();

CREATE FUNCTION geo.advance_poi_report_media_revision() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    previous_poi uuid;
    next_poi uuid;
BEGIN
    IF TG_OP <> 'INSERT' AND OLD.deleted_at IS NULL AND OLD.moderation_status = 'approved'
        AND OLD.media_type IN ('image/png', 'image/jpeg', 'image/webp') THEN
        previous_poi := OLD.poi_id;
    END IF;
    IF TG_OP <> 'DELETE' AND NEW.deleted_at IS NULL AND NEW.moderation_status = 'approved'
        AND NEW.media_type IN ('image/png', 'image/jpeg', 'image/webp') THEN
        next_poi := NEW.poi_id;
    END IF;
    IF TG_OP = 'UPDATE' AND previous_poi IS NOT NULL AND previous_poi = next_poi
        AND (OLD.id, OLD.position, OLD.object_key, OLD.media_type)
            IS NOT DISTINCT FROM (NEW.id, NEW.position, NEW.object_key, NEW.media_type) THEN
        RETURN NULL;
    END IF;

    INSERT INTO geo.poi_report_public_revisions (poi_id)
    SELECT DISTINCT target.poi_id FROM unnest(ARRAY[previous_poi, next_poi]) AS target(poi_id)
    JOIN geo.pois p ON p.id = target.poi_id
    ORDER BY target.poi_id
    ON CONFLICT (poi_id) DO UPDATE SET revision_id = EXCLUDED.revision_id;
    RETURN NULL;
END;
$$;

CREATE TRIGGER poi_report_revision_on_media_change
    AFTER INSERT OR UPDATE OF id, poi_id, position, object_key, media_type, moderation_status, deleted_at OR DELETE
    ON geo.poi_media FOR EACH ROW EXECUTE FUNCTION geo.advance_poi_report_media_revision();

CREATE TABLE poi_report_cases (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    poi_id uuid NOT NULL REFERENCES geo.pois (id),
    reason text NOT NULL CHECK (reason IN ('inaccurate_details', 'wrong_position', 'closed_or_missing',
        'content_violation', 'privacy_disclosure', 'other')),
    target_kind text NOT NULL CHECK (target_kind IN ('name', 'category', 'description', 'position', 'photo', 'place')),
    target_media_id uuid,
    subject_fingerprint text NOT NULL CHECK (subject_fingerprint ~ '^[0-9a-f]{64}$'),
    reviewed_report_revision_id uuid NOT NULL,
    revision_id uuid NOT NULL DEFAULT gen_random_uuid(),
    state text NOT NULL DEFAULT 'under_review' CHECK (state IN ('under_review', 'correction_requested',
        'resolved', 'rejected', 'closed_without_action')),
    outcome text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    closed_at timestamptz,
    FOREIGN KEY (poi_id, target_media_id) REFERENCES geo.poi_media (poi_id, id),
    CHECK ((target_kind = 'photo') = (target_media_id IS NOT NULL)),
    CHECK (CASE reason
        WHEN 'inaccurate_details' THEN target_kind IN ('name', 'category', 'description')
        WHEN 'wrong_position' THEN target_kind = 'position'
        WHEN 'closed_or_missing' THEN target_kind = 'place'
        WHEN 'content_violation' THEN target_kind IN ('name', 'description', 'photo')
        WHEN 'privacy_disclosure' THEN target_kind IN ('name', 'description', 'position', 'photo')
        ELSE true END),
    CHECK (CASE state
        WHEN 'resolved' THEN closed_at IS NOT NULL AND outcome IS NOT NULL
            AND outcome IN ('corrected', 'photo_hidden', 'publication_withdrawn')
        WHEN 'rejected' THEN closed_at IS NOT NULL AND outcome IS NOT NULL AND outcome = 'not_confirmed'
        WHEN 'closed_without_action' THEN closed_at IS NOT NULL AND outcome IS NOT NULL
            AND outcome IN ('already_corrected', 'subject_unavailable')
        ELSE closed_at IS NULL AND outcome IS NULL END)
);

CREATE UNIQUE INDEX poi_report_cases_one_active_subject_idx
    ON poi_report_cases (poi_id, reason, target_kind, target_media_id) NULLS NOT DISTINCT
    WHERE closed_at IS NULL;
CREATE INDEX poi_report_cases_subject_history_idx
    ON poi_report_cases (poi_id, reason, target_kind, target_media_id, closed_at DESC, id DESC);
CREATE INDEX poi_report_cases_queue_idx
    ON poi_report_cases ((reason = 'privacy_disclosure') DESC, updated_at DESC, id DESC);
CREATE INDEX poi_report_cases_state_queue_idx
    ON poi_report_cases (state, (reason = 'privacy_disclosure') DESC, updated_at DESC, id DESC);
CREATE INDEX poi_report_cases_closed_at_idx ON poi_report_cases (closed_at) WHERE closed_at IS NOT NULL;

CREATE TABLE poi_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES geo.poi_report_cases (id),
    reporter_user_id uuid NOT NULL,
    report_revision_id uuid NOT NULL,
    latest_subject_fingerprint text NOT NULL CHECK (latest_subject_fingerprint ~ '^[0-9a-f]{64}$'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (case_id, reporter_user_id)
);

CREATE INDEX poi_reports_case_cursor_idx ON poi_reports (case_id, created_at DESC, id DESC);

CREATE TABLE poi_report_materials (
    report_id uuid NOT NULL REFERENCES geo.poi_reports (id) ON DELETE CASCADE,
    report_revision_id uuid NOT NULL,
    details text NOT NULL CHECK (char_length(btrim(details)) BETWEEN 1 AND 1000),
    PRIMARY KEY (report_id, report_revision_id)
);

CREATE TABLE poi_report_decisions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES geo.poi_report_cases (id),
    actor_id uuid NOT NULL,
    action text NOT NULL CHECK (action IN ('reject', 'close_without_action')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (case_id)
);

CREATE TABLE poi_report_decision_materials (
    decision_id uuid PRIMARY KEY REFERENCES geo.poi_report_decisions (id) ON DELETE CASCADE,
    basis text NOT NULL CHECK (char_length(btrim(basis)) BETWEEN 1 AND 1000)
);

CREATE TABLE poi_report_commands (
    actor_id uuid NOT NULL,
    operation text NOT NULL CHECK (operation IN ('report', 'decision')),
    resource_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    status_code smallint NOT NULL,
    response jsonb NOT NULL CHECK (jsonb_typeof(response) = 'object'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (actor_id, operation, resource_id, idempotency_key),
    CHECK (CASE operation WHEN 'report' THEN status_code IN (200, 201) ELSE status_code = 200 END)
);

REVOKE ALL ON geo.poi_report_public_revisions, geo.poi_report_cases, geo.poi_reports,
    geo.poi_report_materials, geo.poi_report_decisions, geo.poi_report_decision_materials,
    geo.poi_report_commands FROM PUBLIC, tropio_geo_runtime;
GRANT SELECT ON geo.poi_report_public_revisions TO tropio_geo_runtime;
GRANT SELECT, INSERT ON geo.poi_report_cases, geo.poi_reports, geo.poi_report_materials,
    geo.poi_report_decisions, geo.poi_report_decision_materials, geo.poi_report_commands TO tropio_geo_runtime;
GRANT UPDATE (subject_fingerprint, reviewed_report_revision_id, revision_id, state, outcome, updated_at, closed_at)
    ON geo.poi_report_cases TO tropio_geo_runtime;
GRANT UPDATE (latest_subject_fingerprint) ON geo.poi_reports TO tropio_geo_runtime;
REVOKE EXECUTE ON FUNCTION geo.advance_poi_report_head_revision(), geo.advance_poi_report_media_revision()
    FROM PUBLIC, tropio_geo_runtime;
