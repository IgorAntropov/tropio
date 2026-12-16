CREATE TABLE geo.poi_author_withdrawals (
    author_user_id uuid PRIMARY KEY,
    operation_id uuid NOT NULL UNIQUE,
    revoked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE geo.poi_author_withdrawal_generation (
    singleton boolean PRIMARY KEY CHECK (singleton),
    generation bigint NOT NULL CHECK (generation >= 0)
);

INSERT INTO geo.poi_author_withdrawal_generation (singleton, generation) VALUES (true, 0);

REVOKE ALL ON geo.poi_author_withdrawals, geo.poi_author_withdrawal_generation FROM PUBLIC, tropio_geo_runtime;
GRANT SELECT ON geo.poi_author_withdrawals, geo.poi_author_withdrawal_generation TO tropio_geo_runtime;
GRANT INSERT (author_user_id, operation_id) ON geo.poi_author_withdrawals TO tropio_geo_runtime;
GRANT UPDATE (generation) ON geo.poi_author_withdrawal_generation TO tropio_geo_runtime;

CREATE FUNCTION geo.poi_author_publicly_available(author uuid) RETURNS boolean
    LANGUAGE sql STABLE STRICT SET search_path = pg_catalog AS $$
    SELECT NOT EXISTS (SELECT FROM geo.poi_author_withdrawals w WHERE w.author_user_id = author);
$$;

REVOKE EXECUTE ON FUNCTION geo.poi_author_publicly_available(uuid) FROM PUBLIC;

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
      AND geo.poi_author_publicly_available(p.author_user_id)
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

CREATE OR REPLACE FUNCTION geo.lock_poi_digest_publication(
    target_poi uuid, recipient uuid, epoch uuid, target_position uuid
) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM id FROM geo.pois WHERE id = target_poi FOR SHARE;
    RETURN EXISTS (
        SELECT FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
        WHERE p.id = target_poi AND p.author_user_id = recipient
          AND geo.poi_author_publicly_available(p.author_user_id)
          AND r.deleted_at IS NULL AND r.visibility = 'global' AND r.moderation_status = 'approved'
          AND r.approved_position_revision_id = r.position_revision_id
          AND (target_position IS NULL OR r.position_revision_id = target_position)
          AND geo.poi_publication_epoch(p.id, r.version) = epoch
    );
END;
$$;

CREATE OR REPLACE FUNCTION geo.lock_poi_rating_context(target_poi uuid, target_trip uuid, actor uuid)
    RETURNS TABLE (author_id uuid, position_revision_id uuid, public_epoch uuid)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF target_trip IS NOT NULL THEN
        IF actor IS NULL THEN
            RETURN;
        END IF;
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('geo.trip_pois:' || target_trip, 0));
    END IF;

    PERFORM p.id FROM geo.pois p WHERE p.id = target_poi FOR SHARE;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF target_trip IS NULL THEN
        RETURN QUERY
        SELECT p.author_user_id, r.position_revision_id, geo.poi_publication_epoch(p.id, r.version)
        FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
        WHERE p.id = target_poi AND r.deleted_at IS NULL
            AND r.visibility = 'global' AND r.moderation_status = 'approved'
            AND geo.poi_author_publicly_available(p.author_user_id)
            AND r.approved_position_revision_id = r.position_revision_id;
        RETURN;
    END IF;

    IF NOT travel.lock_poi_rating_trip_access(target_trip, actor) THEN
        RETURN;
    END IF;
    RETURN QUERY
    SELECT p.author_user_id, r.position_revision_id, NULL::uuid
    FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
    WHERE p.id = target_poi AND r.deleted_at IS NULL
        AND (r.visibility <> 'global' OR geo.poi_author_publicly_available(p.author_user_id))
        AND (
            (r.visibility = 'trip' AND r.scope_trip_id = target_trip)
            OR (r.visibility <> 'trip' AND (p.author_user_id = actor OR
                (r.visibility = 'global' AND r.moderation_status = 'approved'
                    AND r.approved_position_revision_id = r.position_revision_id)))
        )
        AND (r.scope_trip_id = target_trip OR EXISTS (
            SELECT FROM geo.trip_pois link WHERE (link.trip_id, link.poi_id) = (target_trip, p.id)
        ))
        AND NOT EXISTS (
            SELECT FROM geo.trip_poi_hides h WHERE (h.trip_id, h.poi_id) = (target_trip, p.id)
        );
END;
$$;

CREATE OR REPLACE FUNCTION geo.record_first_poi_author_publication() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    target_poi uuid;
    publication_author uuid;
    epoch uuid;
    first_position bigint;
BEGIN
    IF TG_OP = 'DELETE' THEN
        target_poi := OLD.duplicate_poi_id;
    ELSE
        target_poi := NEW.id;
    END IF;

    IF EXISTS (SELECT FROM geo.poi_author_publication_facts f WHERE f.poi_id = target_poi) THEN
        RETURN NULL;
    END IF;

    PERFORM p.id FROM geo.pois p WHERE p.id = target_poi FOR UPDATE;
    SELECT p.author_user_id, geo.poi_publication_epoch(p.id, r.version) INTO publication_author, epoch
    FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
    WHERE p.id = target_poi AND r.deleted_at IS NULL
        AND geo.poi_author_publicly_available(p.author_user_id) AND r.visibility = 'global' AND r.moderation_status = 'approved'
        AND r.approved_position_revision_id = r.position_revision_id
        AND NOT EXISTS (SELECT FROM geo.poi_duplicate_links d WHERE d.duplicate_poi_id = p.id)
        AND NOT EXISTS (SELECT FROM geo.poi_author_publication_facts f WHERE f.poi_id = p.id);
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    first_position := platform.next_poi_author_subscription_position();
    INSERT INTO geo.poi_author_publication_facts
        (poi_id, author_id, fact_id, public_epoch, first_published_at, publication_position)
    VALUES (target_poi, publication_author, gen_random_uuid(), epoch, clock_timestamp(), first_position);
    RETURN NULL;
END;
$$;
