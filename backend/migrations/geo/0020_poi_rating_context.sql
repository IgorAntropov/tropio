CREATE FUNCTION geo.lock_poi_rating_context(target_poi uuid, target_trip uuid, actor uuid)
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

REVOKE EXECUTE ON FUNCTION geo.lock_poi_rating_context(uuid, uuid, uuid) FROM PUBLIC, tropio_geo_runtime;
GRANT USAGE ON SCHEMA geo TO tropio_social_runtime;
GRANT EXECUTE ON FUNCTION geo.lock_poi_rating_context(uuid, uuid, uuid) TO tropio_social_runtime;
