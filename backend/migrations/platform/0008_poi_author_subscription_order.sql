CREATE SEQUENCE platform.poi_author_subscription_position AS bigint CACHE 1;

CREATE FUNCTION platform.next_poi_author_subscription_position() RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(1746837265, 22);
    RETURN nextval('platform.poi_author_subscription_position');
END;
$$;

REVOKE ALL ON SEQUENCE platform.poi_author_subscription_position FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION platform.next_poi_author_subscription_position() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.next_poi_author_subscription_position() TO tropio_geo_owner, tropio_geo_runtime,
    tropio_social_runtime, tropio_notification_runtime;
