CREATE FUNCTION commerce.lock_poi_rating_departure_access(target_organization uuid, actor uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM m.user_id
    FROM commerce.organization_members m
    JOIN commerce.organizations o ON o.id = m.organization_id
    WHERE (m.organization_id, m.user_id) = (target_organization, actor)
        AND m.enabled AND o.status = 'active'
    FOR SHARE OF m, o;
    RETURN FOUND;
END;
$$;

REVOKE EXECUTE ON FUNCTION commerce.lock_poi_rating_departure_access(uuid, uuid) FROM PUBLIC, tropio_commerce_runtime;
GRANT USAGE ON SCHEMA commerce TO tropio_travel_owner;
GRANT EXECUTE ON FUNCTION commerce.lock_poi_rating_departure_access(uuid, uuid) TO tropio_travel_owner;
