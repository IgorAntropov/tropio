ALTER TABLE geo.poi_report_cases ADD UNIQUE (id, poi_id);

ALTER TABLE geo.poi_report_decisions
    DROP CONSTRAINT poi_report_decisions_case_id_key,
    DROP CONSTRAINT poi_report_decisions_action_check,
    ADD COLUMN author_reason text,
    ADD COLUMN target_kind text,
    ADD COLUMN target_media_id uuid REFERENCES geo.poi_media (id),
    ADD CHECK (action IN ('reject', 'close_without_action', 'request_correction', 'hide_photo',
        'withdraw_publication', 'confirm_correction')),
    ADD CHECK ((action IN ('request_correction', 'hide_photo', 'withdraw_publication')) = (author_reason IS NOT NULL)),
    ADD CHECK (author_reason IN ('inaccurate_details', 'wrong_position', 'closed_or_missing', 'content_violation',
        'privacy_disclosure', 'other')),
    ADD CHECK (target_kind IN ('name', 'category', 'description', 'position', 'photo', 'place')),
    ADD CHECK ((target_kind IS NOT DISTINCT FROM 'photo') = (target_media_id IS NOT NULL)),
    ADD CHECK (action NOT IN ('request_correction', 'hide_photo') OR target_kind IS NOT NULL),
    ADD CHECK (action <> 'hide_photo' OR target_kind = 'photo');

CREATE INDEX poi_report_decisions_case_idx ON geo.poi_report_decisions (case_id, created_at DESC, id DESC);
CREATE INDEX poi_report_commands_case_idx ON geo.poi_report_commands (resource_id)
    WHERE operation = 'decision';
CREATE INDEX poi_report_commands_report_idx ON geo.poi_report_commands ((response->>'report_id'))
    WHERE operation = 'report';

CREATE TABLE geo.poi_report_hidden_media (
    poi_id uuid NOT NULL,
    media_id uuid NOT NULL,
    hidden_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    purge_after timestamptz NOT NULL,
    purged_at timestamptz,
    sensitive boolean NOT NULL,
    PRIMARY KEY (poi_id, media_id),
    FOREIGN KEY (poi_id, media_id) REFERENCES geo.poi_media (poi_id, id),
    CHECK (purge_after BETWEEN hidden_at AND hidden_at + CASE WHEN sensitive THEN interval '7 days' ELSE interval '30 days' END),
    CHECK (purged_at IS NULL OR purged_at >= purge_after)
);

CREATE INDEX poi_report_hidden_media_purge_idx ON geo.poi_report_hidden_media (purge_after, poi_id, media_id)
    WHERE purged_at IS NULL;

CREATE TABLE geo.poi_report_photo_views (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    poi_id uuid NOT NULL,
    media_id uuid NOT NULL,
    variant text NOT NULL CHECK (variant IN ('original', 'redacted')),
    basis_recorded boolean NOT NULL DEFAULT false,
    sensitive boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (case_id, poi_id) REFERENCES geo.poi_report_cases (id, poi_id),
    FOREIGN KEY (poi_id, media_id) REFERENCES geo.poi_media (poi_id, id)
);

CREATE INDEX poi_report_photo_views_case_idx ON geo.poi_report_photo_views (case_id, id);

CREATE TABLE geo.poi_report_photo_view_materials (
    view_id uuid PRIMARY KEY REFERENCES geo.poi_report_photo_views (id) ON DELETE CASCADE,
    basis text NOT NULL CHECK (char_length(btrim(basis)) BETWEEN 1 AND 1000)
);

CREATE TABLE geo.poi_report_case_retention_holds (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES geo.poi_report_cases (id) ON DELETE CASCADE,
    actor_id uuid NOT NULL,
    scope text NOT NULL CHECK (scope IN ('case_materials', 'photo', 'audit')),
    media_id uuid REFERENCES geo.poi_media (id),
    basis text NOT NULL CHECK (char_length(btrim(basis)) BETWEEN 1 AND 1000),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    hold_until timestamptz NOT NULL,
    CHECK ((scope = 'photo') = (media_id IS NOT NULL)),
    CHECK (hold_until > created_at AND hold_until <= created_at + interval '30 days')
);

CREATE INDEX poi_report_retention_holds_case_idx ON geo.poi_report_case_retention_holds (case_id, hold_until);
CREATE INDEX poi_report_retention_holds_photo_idx ON geo.poi_report_case_retention_holds (media_id, hold_until)
    WHERE media_id IS NOT NULL;
CREATE INDEX poi_report_retention_holds_expiry_idx ON geo.poi_report_case_retention_holds (hold_until, id);

CREATE FUNCTION geo.lock_poi_report_retention_hold_target() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    place_id uuid;
    target_media uuid;
BEGIN
    SELECT p.id,c.target_media_id INTO STRICT place_id,target_media FROM geo.poi_report_cases c JOIN geo.pois p ON p.id = c.poi_id
    WHERE c.id = NEW.case_id FOR UPDATE OF p;
    IF NEW.media_id IS NOT NULL AND (NEW.media_id IS DISTINCT FROM target_media OR NOT EXISTS (
        SELECT FROM geo.poi_media m WHERE (m.poi_id,m.id) = (place_id,NEW.media_id)
            AND m.deleted_at IS NULL
    )) THEN
        RAISE EXCEPTION 'Photo retention hold must reference the available photo targeted by the report case' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER poi_report_retention_hold_target BEFORE INSERT ON geo.poi_report_case_retention_holds
    FOR EACH ROW EXECUTE FUNCTION geo.lock_poi_report_retention_hold_target();

CREATE FUNCTION geo.poi_report_retention_held(target_case uuid, target_scope text, checked_at timestamptz) RETURNS boolean
    LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
    SELECT EXISTS (SELECT FROM geo.poi_report_case_retention_holds h
        WHERE h.case_id = target_case AND h.hold_until > checked_at AND (target_scope IS NULL OR h.scope = target_scope));
$$;

CREATE FUNCTION geo.poi_report_short_retention(target_case uuid) RETURNS interval
    LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
    SELECT CASE WHEN c.reason = 'privacy_disclosure' OR EXISTS (
            SELECT FROM geo.poi_report_hidden_media h WHERE h.poi_id = c.poi_id AND h.media_id = c.target_media_id AND h.sensitive
        ) OR EXISTS (
            SELECT FROM geo.poi_report_photo_views v LEFT JOIN geo.poi_report_hidden_media h
                ON (h.poi_id, h.media_id) = (v.poi_id, v.media_id)
            WHERE v.case_id = c.id AND (v.sensitive OR h.sensitive)
        ) THEN interval '7 days' ELSE interval '30 days' END
    FROM geo.poi_report_cases c WHERE c.id = target_case;
$$;

CREATE FUNCTION geo.prune_poi_report_retention() RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    cutoff timestamptz := statement_timestamp();
    item record;
    batch_size integer := 64;
    changed boolean := false;
    holds_materials boolean;
    holds_audit boolean;
    stored_in_geo boolean;
    short_retention interval;
BEGIN
    IF NOT pg_try_advisory_xact_lock(hashtextextended('geo.poi-report-retention', 0)) THEN
        RETURN false;
    END IF;

    DELETE FROM geo.poi_report_case_retention_holds h WHERE h.id IN (
        SELECT id FROM geo.poi_report_case_retention_holds WHERE hold_until <= cutoff
        ORDER BY hold_until,id LIMIT batch_size);
    changed := changed OR FOUND;

    FOR item IN
        SELECT c.id, c.closed_at FROM geo.poi_report_cases c JOIN geo.pois p ON p.id = c.poi_id
        WHERE (
            c.closed_at + interval '7 days' <= cutoff AND c.closed_at + geo.poi_report_short_retention(c.id) <= cutoff
                AND NOT geo.poi_report_retention_held(c.id, 'case_materials', cutoff)
                AND (EXISTS (SELECT FROM geo.poi_reports r JOIN geo.poi_report_materials m ON m.report_id = r.id WHERE r.case_id = c.id)
                    OR EXISTS (SELECT FROM geo.poi_report_decisions d JOIN geo.poi_report_decision_materials m ON m.decision_id = d.id
                        WHERE d.case_id = c.id)
                    OR EXISTS (SELECT FROM geo.poi_report_photo_views v JOIN geo.poi_report_photo_view_materials m ON m.view_id = v.id
                        WHERE v.case_id = c.id))
        ) OR (
            c.closed_at + interval '12 months' <= cutoff
                AND (NOT geo.poi_report_retention_held(c.id, NULL, cutoff)
                    OR (NOT geo.poi_report_retention_held(c.id, 'case_materials', cutoff)
                        AND (EXISTS (SELECT FROM geo.poi_reports r WHERE r.case_id = c.id)
                            OR EXISTS (SELECT FROM geo.poi_report_commands k WHERE k.operation = 'decision' AND k.resource_id = c.id)
                            OR (NOT geo.poi_report_retention_held(c.id, 'audit', cutoff)
                                AND (EXISTS (SELECT FROM geo.poi_report_decisions d WHERE d.case_id = c.id)
                                    OR EXISTS (SELECT FROM geo.poi_report_photo_views v WHERE v.case_id = c.id))))))
        )
        ORDER BY c.closed_at,c.id LIMIT 8 FOR UPDATE OF p SKIP LOCKED
    LOOP
        PERFORM id FROM geo.poi_report_cases WHERE id = item.id FOR UPDATE;
        holds_materials := geo.poi_report_retention_held(item.id, 'case_materials', cutoff);
        holds_audit := geo.poi_report_retention_held(item.id, 'audit', cutoff);
        short_retention := geo.poi_report_short_retention(item.id);

        IF NOT holds_materials AND item.closed_at + short_retention <= cutoff THEN
            DELETE FROM geo.poi_report_materials m WHERE (m.report_id,m.report_revision_id) IN (
                SELECT m.report_id,m.report_revision_id FROM geo.poi_report_materials m JOIN geo.poi_reports r ON r.id = m.report_id
                WHERE r.case_id = item.id
                ORDER BY m.report_id,m.report_revision_id LIMIT batch_size);
            changed := changed OR FOUND;
            DELETE FROM geo.poi_report_decision_materials m WHERE m.decision_id IN (
                SELECT m.decision_id FROM geo.poi_report_decision_materials m JOIN geo.poi_report_decisions d ON d.id = m.decision_id
                WHERE d.case_id = item.id
                ORDER BY m.decision_id LIMIT batch_size);
            changed := changed OR FOUND;
            DELETE FROM geo.poi_report_photo_view_materials m WHERE m.view_id IN (
                SELECT m.view_id FROM geo.poi_report_photo_view_materials m JOIN geo.poi_report_photo_views v ON v.id = m.view_id
                WHERE v.case_id = item.id
                ORDER BY m.view_id LIMIT batch_size);
            changed := changed OR FOUND;
        END IF;

        IF NOT holds_materials AND item.closed_at + interval '12 months' <= cutoff THEN
            DELETE FROM geo.poi_report_commands k WHERE k.ctid IN (
                SELECT k.ctid FROM geo.poi_report_commands k WHERE k.operation = 'decision' AND k.resource_id = item.id
                UNION ALL
                (SELECT k.ctid FROM geo.poi_report_commands k JOIN geo.poi_reports r ON r.id::text = k.response->>'report_id'
                    WHERE k.operation = 'report' AND r.case_id = item.id)
                LIMIT batch_size);
            changed := changed OR FOUND;
            DELETE FROM geo.poi_reports r WHERE r.id IN (
                SELECT r.id FROM geo.poi_reports r WHERE r.case_id = item.id
                AND NOT EXISTS (SELECT FROM geo.poi_report_commands k WHERE k.operation = 'report' AND k.response->>'report_id' = r.id::text)
                ORDER BY r.id LIMIT batch_size);
            changed := changed OR FOUND;

            IF NOT holds_audit THEN
                DELETE FROM geo.poi_report_decisions d WHERE d.id IN (
                    SELECT id FROM geo.poi_report_decisions WHERE case_id = item.id ORDER BY id LIMIT batch_size);
                changed := changed OR FOUND;
                DELETE FROM geo.poi_report_photo_views v WHERE v.id IN (
                    SELECT id FROM geo.poi_report_photo_views WHERE case_id = item.id ORDER BY id LIMIT batch_size);
                changed := changed OR FOUND;
            END IF;
            DELETE FROM geo.poi_report_cases c WHERE c.id = item.id
                AND NOT geo.poi_report_retention_held(c.id, NULL, cutoff)
                AND NOT EXISTS (SELECT FROM geo.poi_reports r WHERE r.case_id = c.id)
                AND NOT EXISTS (SELECT FROM geo.poi_report_decisions d WHERE d.case_id = c.id)
                AND NOT EXISTS (SELECT FROM geo.poi_report_photo_views v WHERE v.case_id = c.id)
                AND NOT EXISTS (SELECT FROM geo.poi_report_commands k WHERE k.operation = 'decision' AND k.resource_id = c.id);
            changed := changed OR FOUND;
        END IF;
    END LOOP;

    FOR item IN
        SELECT h.poi_id,h.media_id FROM geo.poi_report_hidden_media h JOIN geo.pois p ON p.id = h.poi_id
        JOIN geo.poi_media m ON (m.poi_id, m.id) = (h.poi_id, h.media_id)
        WHERE h.purged_at IS NULL AND h.purge_after <= cutoff
            AND (m.deleted_at IS NULL OR m.object_key = 'poi-publication/' || m.id)
            AND NOT EXISTS (SELECT FROM geo.poi_report_case_retention_holds hld
                WHERE hld.media_id = h.media_id AND hld.hold_until > cutoff)
        ORDER BY h.purge_after,h.poi_id,h.media_id LIMIT batch_size FOR UPDATE OF p SKIP LOCKED
    LOOP
        IF EXISTS (SELECT FROM geo.poi_report_case_retention_holds hld
            WHERE hld.media_id = item.media_id AND hld.hold_until > cutoff) THEN
            CONTINUE;
        END IF;

        SELECT m.object_key = 'poi-publication/' || m.id INTO STRICT stored_in_geo
        FROM geo.poi_media m WHERE (m.poi_id, m.id) = (item.poi_id, item.media_id) FOR UPDATE;
        UPDATE geo.poi_media SET deleted_at = coalesce(deleted_at, cutoff), moderation_status = 'rejected'
        WHERE (poi_id,id) = (item.poi_id,item.media_id) AND (deleted_at IS NULL OR moderation_status <> 'rejected');
        changed := changed OR FOUND;
        IF stored_in_geo THEN
            DELETE FROM geo.poi_publication_media_blobs WHERE (poi_id,media_id) = (item.poi_id,item.media_id);
            UPDATE geo.poi_report_hidden_media SET purged_at = cutoff WHERE (poi_id,media_id) = (item.poi_id,item.media_id);
            changed := true;
        END IF;
    END LOOP;

    RETURN changed;
END;
$$;

REVOKE ALL ON geo.poi_report_hidden_media, geo.poi_report_photo_views, geo.poi_report_photo_view_materials,
    geo.poi_report_case_retention_holds FROM PUBLIC, tropio_geo_runtime;
GRANT SELECT, INSERT ON geo.poi_report_hidden_media, geo.poi_report_photo_views,
    geo.poi_report_photo_view_materials TO tropio_geo_runtime;
REVOKE EXECUTE ON FUNCTION geo.lock_poi_report_retention_hold_target(),
    geo.poi_report_retention_held(uuid,text,timestamptz), geo.poi_report_short_retention(uuid),
    geo.prune_poi_report_retention() FROM PUBLIC, tropio_geo_runtime;
GRANT EXECUTE ON FUNCTION geo.prune_poi_report_retention() TO tropio_geo_runtime;
