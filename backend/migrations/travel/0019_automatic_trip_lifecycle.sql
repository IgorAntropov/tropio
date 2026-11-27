CREATE TABLE travel.trip_lifecycle_rollout (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    enabled_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

INSERT INTO travel.trip_lifecycle_rollout DEFAULT VALUES;

REVOKE INSERT, UPDATE, DELETE ON travel.trip_lifecycle_rollout FROM tropio_travel_runtime;

CREATE FUNCTION travel.trip_day_start(calendar_day date, zone_name text)
RETURNS timestamptz
LANGUAGE plpgsql STABLE STRICT
SET search_path = pg_catalog
AS $day_start$
DECLARE
    midnight timestamp := calendar_day::timestamp;
    resolved timestamptz := midnight AT TIME ZONE zone_name;
    previous_day timestamptz := resolved - interval '24 hours';
    previous_offset interval := (previous_day AT TIME ZONE zone_name) - (previous_day AT TIME ZONE 'UTC');
    alternative timestamptz := (midnight - previous_offset) AT TIME ZONE 'UTC';
    before_start timestamptz;
    after_start timestamptz;
    midpoint timestamptz;
BEGIN
    IF alternative < resolved AND (alternative AT TIME ZONE zone_name) = midnight THEN
        RETURN alternative;
    END IF;
    IF (resolved AT TIME ZONE zone_name) = midnight THEN
        RETURN resolved;
    END IF;

    before_start := previous_day;
    after_start := resolved + interval '24 hours';
    WHILE after_start - before_start > interval '1 microsecond' LOOP
        midpoint := before_start + (after_start - before_start) / 2;
        IF (midpoint AT TIME ZONE zone_name)::date < calendar_day THEN
            before_start := midpoint;
        ELSE
            after_start := midpoint;
        END IF;
    END LOOP;
    RETURN after_start;
END;
$day_start$;

CREATE FUNCTION travel.trip_calendar_window(first_day date, last_day date, zone_name text, meeting timestamptz)
RETURNS tstzrange
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog
AS $calendar$
DECLARE
    starts_at timestamptz;
    ends_at timestamptz;
BEGIN
    IF first_day IS NULL OR zone_name IS NULL THEN
        RETURN NULL;
    END IF;

    starts_at := COALESCE(meeting, travel.trip_day_start(first_day, zone_name));
    ends_at := travel.trip_day_start(COALESCE(last_day, first_day) + 1, zone_name);
    IF starts_at < ends_at THEN
        RETURN tstzrange(starts_at, ends_at);
    END IF;
    RETURN NULL;
EXCEPTION WHEN invalid_parameter_value THEN
    RETURN NULL;
END;
$calendar$;

CREATE VIEW travel.automatic_trip_schedule AS
SELECT v.trip_id, v.publication_id, lower(schedule.bounds) AS starts_at, upper(schedule.bounds) AS ends_at
FROM travel.trip_versions v
CROSS JOIN travel.trip_lifecycle_rollout rollout
CROSS JOIN LATERAL (
    SELECT travel.trip_calendar_window(
        (v.snapshot->>'start_date')::date, (v.snapshot->>'end_date')::date, v.snapshot->>'timezone', v.meeting_at
    ) AS bounds
) schedule
WHERE upper(schedule.bounds) > rollout.enabled_at;
