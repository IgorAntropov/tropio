SELECT pg_advisory_xact_lock(1746837265, 2);

CREATE SCHEMA IF NOT EXISTS platform;
REVOKE ALL ON SCHEMA platform FROM PUBLIC;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA platform;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA platform FROM PUBLIC;

CREATE TABLE platform.poi_integrity_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    cutover_at timestamptz NOT NULL CHECK (cutover_at > '-infinity'::timestamptz)
);

INSERT INTO platform.poi_integrity_settings (cutover_at) VALUES ('infinity');

CREATE FUNCTION platform.activate_poi_integrity() RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    UPDATE platform.poi_integrity_settings SET cutover_at = clock_timestamp()
    WHERE singleton AND cutover_at = 'infinity';
$$;

REVOKE EXECUTE ON FUNCTION platform.activate_poi_integrity() FROM PUBLIC;

GRANT USAGE ON SCHEMA platform TO tropio_travel_owner, tropio_travel_runtime,
    tropio_geo_owner, tropio_geo_runtime, tropio_social_owner, tropio_social_runtime,
    tropio_notification_owner, tropio_notification_runtime;
GRANT SELECT ON platform.poi_integrity_settings TO tropio_travel_owner, tropio_travel_runtime,
    tropio_geo_owner, tropio_geo_runtime, tropio_social_owner, tropio_social_runtime,
    tropio_notification_owner, tropio_notification_runtime;
GRANT EXECUTE ON FUNCTION platform.hmac(bytea, bytea, text), platform.gen_random_bytes(integer)
    TO tropio_geo_owner, tropio_social_owner;
GRANT EXECUTE ON FUNCTION platform.activate_poi_integrity() TO tropio_notification_owner;
