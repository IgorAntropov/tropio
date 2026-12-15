LOCK TABLE travel.trips IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE poi_integrity_watermark (
    singleton boolean PRIMARY KEY CHECK (singleton),
    confirmed_through timestamptz NOT NULL,
    retained_from timestamptz NOT NULL DEFAULT '-infinity'
);

INSERT INTO poi_integrity_watermark (singleton, confirmed_through) VALUES (true, '-infinity');

CREATE TABLE poi_trip_ready_intervals (
    trip_id uuid NOT NULL,
    ready_from timestamptz NOT NULL,
    ready_until timestamptz,
    PRIMARY KEY (trip_id, ready_from),
    CHECK (ready_until > ready_from)
);

CREATE UNIQUE INDEX poi_trip_ready_open_idx ON poi_trip_ready_intervals (trip_id) WHERE ready_until IS NULL;

CREATE INDEX poi_trip_ready_intervals_expiry_idx
    ON poi_trip_ready_intervals (ready_until, trip_id, ready_from) WHERE ready_until IS NOT NULL;

INSERT INTO poi_trip_ready_intervals (trip_id, ready_from)
SELECT id, CASE WHEN departure_series_creation_key IS NULL THEN created_at ELSE '-infinity'::timestamptz END
FROM travel.trips WHERE departure_series_ready;

CREATE FUNCTION poi_integrity_cutover_at() RETURNS timestamptz
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT cutover_at FROM platform.poi_integrity_settings WHERE singleton;
$$;

CREATE FUNCTION prune_closed_poi_trip_readiness() RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH expired AS (
        SELECT trip_id, ready_from FROM travel.poi_trip_ready_intervals
        WHERE ready_until <= statement_timestamp() - interval '48 hours'
        ORDER BY ready_until, trip_id, ready_from LIMIT 2000 FOR UPDATE SKIP LOCKED
    ),
    removed AS (
        DELETE FROM travel.poi_trip_ready_intervals USING expired
        WHERE (poi_trip_ready_intervals.trip_id, poi_trip_ready_intervals.ready_from) = (expired.trip_id, expired.ready_from)
        RETURNING poi_trip_ready_intervals.ready_until
    ),
    boundary AS (
        SELECT max(ready_until) AS retained_from FROM removed
    )
    UPDATE travel.poi_integrity_watermark watermark SET retained_from = greatest(watermark.retained_from, boundary.retained_from)
    FROM boundary WHERE watermark.singleton AND boundary.retained_from IS NOT NULL;
$$;

CREATE FUNCTION confirm_poi_integrity_snapshot(target timestamptz) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    cutover timestamptz;
BEGIN
    cutover := travel.poi_integrity_cutover_at();
    IF cutover IS NULL OR target IS NULL OR NOT isfinite(target) OR target < cutover OR target > clock_timestamp() THEN
        RAISE EXCEPTION 'Cannot confirm Travel POI snapshot';
    END IF;
    IF EXISTS (SELECT FROM travel.poi_integrity_watermark WHERE singleton AND confirmed_through >= target) THEN
        RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(1746837265, 20);
    UPDATE travel.poi_integrity_watermark SET confirmed_through = greatest(confirmed_through, target) WHERE singleton;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Travel POI watermark unavailable';
    END IF;
END;
$$;

CREATE FUNCTION capture_poi_trip_readiness() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    trip uuid := COALESCE(NEW.id, OLD.id);
    is_ready boolean;
    open_since timestamptz;
    confirmed timestamptz;
    transition timestamptz;
BEGIN
    SELECT EXISTS (SELECT FROM travel.trips WHERE id = trip AND departure_series_ready) INTO is_ready;
    SELECT ready_from INTO open_since FROM travel.poi_trip_ready_intervals WHERE trip_id = trip AND ready_until IS NULL;
    IF is_ready = (open_since IS NOT NULL) THEN
        RETURN NULL;
    END IF;

    PERFORM pg_advisory_xact_lock_shared(1746837265, 20);
    SELECT confirmed_through INTO STRICT confirmed FROM travel.poi_integrity_watermark WHERE singleton;
    transition := NULLIF(current_setting('travel.poi_integrity_transition', true), '')::timestamptz;
    IF transition IS NULL OR transition <= confirmed THEN
        transition := greatest(clock_timestamp(), confirmed + interval '1 microsecond');
        PERFORM set_config('travel.poi_integrity_transition', transition::text, true);
    END IF;

    IF is_ready THEN
        SELECT greatest(transition, max(ready_until)) INTO transition
        FROM travel.poi_trip_ready_intervals WHERE trip_id = trip;
        INSERT INTO travel.poi_trip_ready_intervals (trip_id, ready_from) VALUES (trip, transition);
    ELSE
        UPDATE travel.poi_trip_ready_intervals SET ready_until = greatest(transition, ready_from + interval '1 microsecond')
        WHERE (trip_id, ready_from) = (trip, open_since);
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trips_capture_poi_readiness AFTER INSERT OR UPDATE OF departure_series_ready OR DELETE ON trips
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION capture_poi_trip_readiness();

REVOKE ALL ON poi_trip_ready_intervals, poi_integrity_watermark FROM tropio_travel_runtime;
GRANT SELECT ON poi_trip_ready_intervals, poi_integrity_watermark TO tropio_travel_runtime;
REVOKE EXECUTE ON FUNCTION poi_integrity_cutover_at(), capture_poi_trip_readiness(),
    confirm_poi_integrity_snapshot(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION poi_integrity_cutover_at(), confirm_poi_integrity_snapshot(timestamptz) TO tropio_travel_runtime;

REVOKE EXECUTE ON FUNCTION capture_poi_trip_readiness() FROM tropio_travel_runtime;
REVOKE EXECUTE ON FUNCTION prune_closed_poi_trip_readiness() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prune_closed_poi_trip_readiness() TO tropio_travel_runtime;

CREATE FUNCTION travel.lock_poi_digest_trip_readiness(target_trip uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    ready boolean;
BEGIN
    SELECT departure_series_ready INTO ready FROM travel.trips WHERE id = target_trip FOR SHARE;
    RETURN coalesce(ready, false);
END;
$$;

REVOKE EXECUTE ON FUNCTION travel.lock_poi_digest_trip_readiness(uuid) FROM PUBLIC, tropio_travel_runtime;
GRANT USAGE ON SCHEMA travel TO tropio_geo_owner;
GRANT EXECUTE ON FUNCTION travel.lock_poi_digest_trip_readiness(uuid) TO tropio_geo_owner;
