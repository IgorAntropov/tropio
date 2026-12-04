ALTER TABLE trips
    ADD COLUMN departure_series_ready boolean NOT NULL DEFAULT true,
    ADD COLUMN departure_series_creation_key uuid,
    ADD CONSTRAINT trips_departure_series_context
        CHECK ((departure_series_ready OR departure_series_creation_key IS NOT NULL)
            AND (departure_series_creation_key IS NULL OR organization_id IS NOT NULL));

CREATE INDEX trips_departure_series_unreleased_idx ON trips (id) WHERE NOT departure_series_ready;

ALTER TABLE organization_travel_commands
    DROP CONSTRAINT organization_travel_commands_action_check,
    ADD CONSTRAINT organization_travel_commands_action_check
        CHECK (action IN ('template.create', 'template.update', 'departure.create', 'departure.series', 'departure.price'));

UPDATE organization_travel_commands
SET response = response || '{"status":"draft","occupied_slots":0,"price_editable":true}'::jsonb
WHERE action = 'departure.create';
