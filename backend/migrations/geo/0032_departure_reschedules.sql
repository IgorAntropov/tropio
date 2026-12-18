CREATE TABLE departure_reschedule_preparations (
    operation_id uuid PRIMARY KEY REFERENCES route_hold_batches (travel_operation_id),
    source_operation_id uuid NOT NULL REFERENCES route_hold_batches (travel_operation_id),
    source_manifest_hash text NOT NULL,
    request_hash text NOT NULL,
    CHECK (operation_id <> source_operation_id)
);

REVOKE UPDATE, DELETE ON departure_reschedule_preparations FROM tropio_geo_runtime;

CREATE FUNCTION unique_calendar_clock(calendar_day date, local_time time, zone_name text)
RETURNS boolean
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog
AS $clock$
DECLARE
    wall_clock timestamp := calendar_day + local_time;
    instant timestamptz;
BEGIN
    IF wall_clock IS NULL THEN
        RETURN true;
    END IF;
    instant := wall_clock AT TIME ZONE zone_name;
    RETURN (
        SELECT count(DISTINCT candidate.at) = 1
        FROM unnest(ARRAY[instant - interval '24 hours', instant, instant + interval '24 hours']) samples(at)
        CROSS JOIN LATERAL (
            SELECT (wall_clock - ((samples.at AT TIME ZONE zone_name) - (samples.at AT TIME ZONE 'UTC'))) AT TIME ZONE 'UTC' AS at
        ) candidate
        WHERE candidate.at AT TIME ZONE zone_name = wall_clock
    );
EXCEPTION WHEN invalid_parameter_value THEN
    RETURN false;
END;
$clock$;
