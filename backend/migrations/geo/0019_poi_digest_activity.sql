ALTER TABLE geo.poi_trip_activity_facts
    ADD COLUMN version smallint NOT NULL DEFAULT 1,
    ADD COLUMN visibility_interval_id uuid,
    ADD COLUMN actor_keys text[],
    ADD CHECK (
        (version = 1 AND actor_keys IS NULL AND visibility_interval_id IS NULL)
        OR (version = 2 AND actor_keys IS NOT NULL AND cardinality(actor_keys) > 0 AND visibility_interval_id IS NOT NULL)
    );

ALTER TABLE geo.trip_pois ALTER COLUMN created_at SET DEFAULT clock_timestamp();

CREATE UNIQUE INDEX poi_trip_activity_visibility_idx
    ON geo.poi_trip_activity_facts (visibility_interval_id) WHERE visibility_interval_id IS NOT NULL;

CREATE TABLE geo.poi_activity_actor_keys (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    secret bytea NOT NULL DEFAULT platform.gen_random_bytes(32) CHECK (octet_length(secret) = 32),
    retired_at timestamptz
);
CREATE UNIQUE INDEX poi_activity_one_active_actor_key_idx ON geo.poi_activity_actor_keys ((true)) WHERE retired_at IS NULL;
INSERT INTO geo.poi_activity_actor_keys DEFAULT VALUES;
REVOKE ALL ON geo.poi_activity_actor_keys FROM tropio_geo_runtime;

CREATE OR REPLACE FUNCTION geo.record_poi_trip_activity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    recipient uuid;
    epoch uuid;
    visibility_id uuid;
    activity_at timestamptz;
    pseudonyms text[];
BEGIN
    PERFORM id FROM geo.pois WHERE id = NEW.poi_id FOR SHARE;
    SELECT p.author_user_id, geo.poi_publication_epoch(p.id, r.version) INTO recipient, epoch
    FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
    WHERE p.id = NEW.poi_id AND p.author_user_id <> NEW.added_by_user_id
      AND r.deleted_at IS NULL AND r.visibility = 'global' AND r.moderation_status = 'approved'
      AND r.approved_position_revision_id = r.position_revision_id;

    IF epoch IS NULL THEN
        RETURN NEW;
    END IF;

    activity_at := NEW.created_at;
    IF activity_at < geo.poi_integrity_cutover_at() THEN
        INSERT INTO geo.poi_trip_activity_facts (poi_id, public_epoch, recipient_id, trip_id, link_created_at, occurred_at)
        VALUES (NEW.poi_id, epoch, recipient, NEW.trip_id, NEW.created_at, activity_at);
        RETURN NEW;
    END IF;

    SELECT evidence.id INTO visibility_id
    FROM geo.poi_trip_visibility_intervals evidence
    JOIN geo.trip_pois link USING (trip_id, poi_id)
    WHERE (link.trip_id, link.poi_id, link.created_at) = (NEW.trip_id, NEW.poi_id, NEW.created_at)
        AND evidence.added_by_user_id = NEW.added_by_user_id
        AND evidence.visible_until IS NULL AND evidence.opened_xid = pg_current_xact_id();
    IF visibility_id IS NULL THEN
        RETURN NEW;
    END IF;

    LOCK TABLE geo.poi_activity_actor_keys IN SHARE MODE;
    SELECT array_agg(encode(platform.hmac(
        convert_to(concat_ws(':', NEW.poi_id, 'poi_trip_additions', NEW.added_by_user_id), 'UTF8'),
        secret, 'sha256'), 'hex') ORDER BY id)
    INTO pseudonyms FROM geo.poi_activity_actor_keys
    WHERE retired_at IS NULL OR retired_at + interval '192 hours' > activity_at;

    INSERT INTO geo.poi_trip_activity_facts (
        poi_id, public_epoch, recipient_id, trip_id, link_created_at, occurred_at, version, visibility_interval_id, actor_keys
    ) VALUES (NEW.poi_id, epoch, recipient, NEW.trip_id, NEW.created_at, activity_at, 2, visibility_id, pseudonyms)
      ON CONFLICT (visibility_interval_id) WHERE visibility_interval_id IS NOT NULL DO NOTHING;
    RETURN NEW;
END;
$$;

DROP TRIGGER trip_pois_record_activity ON geo.trip_pois;
CREATE CONSTRAINT TRIGGER trip_pois_record_activity AFTER INSERT ON geo.trip_pois
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION geo.record_poi_trip_activity();
REVOKE EXECUTE ON FUNCTION geo.record_poi_trip_activity() FROM PUBLIC, tropio_geo_runtime;

CREATE FUNCTION geo.lock_poi_digest_publication(
    target_poi uuid, recipient uuid, epoch uuid, target_position uuid
) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM id FROM geo.pois WHERE id = target_poi FOR SHARE;
    RETURN EXISTS (
        SELECT FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
        WHERE p.id = target_poi AND p.author_user_id = recipient
          AND r.deleted_at IS NULL AND r.visibility = 'global' AND r.moderation_status = 'approved'
          AND r.approved_position_revision_id = r.position_revision_id
          AND (target_position IS NULL OR r.position_revision_id = target_position)
          AND geo.poi_publication_epoch(p.id, r.version) = epoch
    );
END;
$$;

CREATE FUNCTION geo.lock_poi_digest_trip_fact(
    target_fact uuid, target_poi uuid, recipient uuid, epoch uuid, activity_at timestamptz, pseudonyms text[]
) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    target_trip uuid;
BEGIN
    SELECT f.trip_id INTO target_trip FROM geo.poi_trip_activity_facts f WHERE f.id = target_fact AND f.version = 2;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    PERFORM pg_advisory_xact_lock_shared(hashtextextended('geo.trip_pois:' || target_trip, 0));
    IF NOT geo.lock_poi_digest_publication(target_poi, recipient, epoch, NULL) THEN
        RETURN false;
    END IF;

    PERFORM f.id FROM geo.poi_trip_activity_facts f
    JOIN geo.trip_pois link ON (link.trip_id, link.poi_id, link.created_at) = (f.trip_id, f.poi_id, f.link_created_at)
    JOIN geo.poi_trip_visibility_intervals evidence ON evidence.id = f.visibility_interval_id
    WHERE f.id = target_fact AND f.version = 2
      AND (f.trip_id, f.poi_id, f.recipient_id, f.public_epoch, f.occurred_at, f.actor_keys)
          = (target_trip, target_poi, recipient, epoch, activity_at, pseudonyms)
      AND (evidence.trip_id, evidence.poi_id, evidence.added_by_user_id) = (link.trip_id, link.poi_id, link.added_by_user_id)
      AND evidence.visible_until IS NULL AND link.added_by_user_id <> recipient
      AND NOT EXISTS (SELECT FROM geo.trip_poi_hides h WHERE (h.trip_id, h.poi_id) = (link.trip_id, link.poi_id))
    FOR SHARE OF f;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    IF NOT travel.lock_poi_digest_trip_readiness(target_trip) THEN
        RETURN NULL;
    END IF;
    RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION geo.lock_poi_digest_publication(uuid, uuid, uuid, uuid),
    geo.lock_poi_digest_trip_fact(uuid, uuid, uuid, uuid, timestamptz, text[]) FROM PUBLIC, tropio_geo_runtime;
GRANT USAGE ON SCHEMA geo TO tropio_notification_owner;
GRANT EXECUTE ON FUNCTION geo.lock_poi_digest_publication(uuid, uuid, uuid, uuid),
    geo.lock_poi_digest_trip_fact(uuid, uuid, uuid, uuid, timestamptz, text[]) TO tropio_notification_owner;
