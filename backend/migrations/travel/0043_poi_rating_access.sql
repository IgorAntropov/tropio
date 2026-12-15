CREATE FUNCTION travel.lock_poi_rating_trip_access(target_trip uuid, actor uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    organization uuid;
BEGIN
    SELECT t.organization_id INTO organization
    FROM travel.trips t
    WHERE t.id = target_trip AND t.archived_at IS NULL AND t.departure_series_ready;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    IF organization IS NOT NULL AND NOT commerce.lock_poi_rating_departure_access(organization, actor) THEN
        RETURN false;
    END IF;

    PERFORM t.id
    FROM travel.trips t
    WHERE t.id = target_trip AND t.archived_at IS NULL AND t.departure_series_ready
        AND t.organization_id IS NOT DISTINCT FROM organization
        AND (organization IS NOT NULL OR t.owner_user_id = actor)
    FOR SHARE;
    RETURN FOUND;
END;
$$;

REVOKE EXECUTE ON FUNCTION travel.lock_poi_rating_trip_access(uuid, uuid) FROM PUBLIC, tropio_travel_runtime;
GRANT USAGE ON SCHEMA travel TO tropio_geo_owner;
GRANT EXECUTE ON FUNCTION travel.lock_poi_rating_trip_access(uuid, uuid) TO tropio_geo_owner;
