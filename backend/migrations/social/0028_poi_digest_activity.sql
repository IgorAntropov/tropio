ALTER TABLE social.poi_discussion_activity_facts
    ADD COLUMN version smallint NOT NULL DEFAULT 1,
    ADD COLUMN actor_keys text[],
    ADD CHECK (
        (version = 1 AND actor_keys IS NULL)
        OR (version = 2 AND kind = 'poi_likes' AND actor_keys IS NOT NULL AND cardinality(actor_keys) > 0)
    );

CREATE TABLE social.poi_activity_actor_keys (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    secret bytea NOT NULL DEFAULT platform.gen_random_bytes(32) CHECK (octet_length(secret) = 32),
    retired_at timestamptz
);
CREATE UNIQUE INDEX poi_activity_one_active_actor_key_idx ON social.poi_activity_actor_keys ((true)) WHERE retired_at IS NULL;
INSERT INTO social.poi_activity_actor_keys DEFAULT VALUES;
REVOKE ALL ON social.poi_activity_actor_keys FROM tropio_social_runtime;

CREATE FUNCTION social.assign_poi_activity_fact_version() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    cutover_at timestamptz;
BEGIN
    IF NEW.kind = 'poi_likes' THEN
        PERFORM pg_advisory_xact_lock_shared(1746837265, 2);
        SELECT settings.cutover_at INTO STRICT cutover_at FROM platform.poi_integrity_settings settings;
        LOCK TABLE social.poi_activity_actor_keys IN SHARE MODE;
        NEW.occurred_at := clock_timestamp();
        IF NEW.occurred_at >= cutover_at THEN
            NEW.version := 2;
            SELECT array_agg(encode(platform.hmac(
                convert_to(concat_ws(':', NEW.poi_id, NEW.kind, NEW.position_revision_id, NEW.actor_id), 'UTF8'),
                secret, 'sha256'), 'hex') ORDER BY id)
            INTO NEW.actor_keys FROM social.poi_activity_actor_keys
            WHERE retired_at IS NULL OR retired_at + interval '192 hours' > NEW.occurred_at;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER poi_discussion_activity_assign_version BEFORE INSERT ON social.poi_discussion_activity_facts
    FOR EACH ROW EXECUTE FUNCTION social.assign_poi_activity_fact_version();
REVOKE EXECUTE ON FUNCTION social.assign_poi_activity_fact_version() FROM PUBLIC, tropio_social_runtime;

CREATE FUNCTION social.lock_poi_digest_like_fact(
    target_fact uuid, target_poi uuid, recipient uuid, epoch uuid, target_position uuid, activity_at timestamptz, pseudonyms text[]
) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    target_actor uuid;
BEGIN
    SELECT f.actor_id INTO target_actor FROM social.poi_discussion_activity_facts f WHERE f.id = target_fact AND f.version = 2;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    PERFORM pg_advisory_xact_lock_shared(hashtextextended(
        concat_ws(':', 'social.poi_like', target_poi, target_position, target_actor), 0
    ));
    PERFORM f.id FROM social.poi_discussion_activity_facts f
    JOIN social.poi_likes reaction ON (reaction.poi_id, reaction.position_revision_id, reaction.user_id)
        = (f.poi_id, f.position_revision_id, f.actor_id)
    WHERE f.id = target_fact AND f.version = 2 AND f.kind = 'poi_likes'
      AND (f.poi_id, f.recipient_id, f.public_epoch, f.position_revision_id, f.occurred_at, f.actor_keys, f.actor_id)
          = (target_poi, recipient, epoch, target_position, activity_at, pseudonyms, target_actor)
    FOR SHARE OF f, reaction;
    RETURN FOUND;
END;
$$;

REVOKE EXECUTE ON FUNCTION social.lock_poi_digest_like_fact(uuid, uuid, uuid, uuid, uuid, timestamptz, text[])
    FROM PUBLIC, tropio_social_runtime;
GRANT USAGE ON SCHEMA social TO tropio_notification_owner;
GRANT EXECUTE ON FUNCTION social.lock_poi_digest_like_fact(uuid, uuid, uuid, uuid, uuid, timestamptz, text[])
    TO tropio_notification_owner;
