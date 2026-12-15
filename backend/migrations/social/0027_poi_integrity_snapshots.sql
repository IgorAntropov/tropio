ALTER TABLE poi_save_count_refresh
    ADD COLUMN rule_version smallint NOT NULL DEFAULT 1 CHECK (rule_version IN (1, 2)),
    ADD COLUMN as_of timestamptz,
    ADD CONSTRAINT poi_save_count_refresh_v2_time CHECK (rule_version = 1 OR as_of IS NOT NULL);

ALTER TABLE poi_trip_use_count_refresh
    ADD COLUMN rule_version smallint NOT NULL DEFAULT 1 CHECK (rule_version IN (1, 2)),
    ADD COLUMN as_of timestamptz,
    ADD CONSTRAINT poi_trip_use_count_refresh_v2_time CHECK (rule_version = 1 OR as_of IS NOT NULL);

CREATE FUNCTION require_poi_integrity_snapshot() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF NEW.rule_version <> 2 THEN
        RAISE EXCEPTION 'Place counter refresh requires the current rule version' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER poi_save_count_refresh_rule BEFORE INSERT OR UPDATE ON poi_save_count_refresh
    FOR EACH ROW EXECUTE FUNCTION require_poi_integrity_snapshot();
CREATE TRIGGER poi_trip_use_count_refresh_rule BEFORE INSERT OR UPDATE ON poi_trip_use_count_refresh
    FOR EACH ROW EXECUTE FUNCTION require_poi_integrity_snapshot();

CREATE FUNCTION lock_poi_save_snapshot() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('social.poi_save_snapshot', 0));
    RETURN NULL;
END;
$$;

CREATE TRIGGER poi_save_snapshot_lock BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON poi_saves
    FOR EACH STATEMENT EXECUTE FUNCTION lock_poi_save_snapshot();

REVOKE EXECUTE ON FUNCTION require_poi_integrity_snapshot(), lock_poi_save_snapshot()
    FROM PUBLIC, tropio_social_runtime;
