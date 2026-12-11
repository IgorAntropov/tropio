ALTER TABLE trip_covers ADD COLUMN uploaded_by_user_id uuid;

CREATE TABLE trip_draft_copies (
    operation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_user_id uuid NOT NULL,
    source_trip_id uuid NOT NULL REFERENCES trips (id),
    idempotency_key uuid NOT NULL,
    source_trip_revision_id uuid NOT NULL,
    include_photos boolean NOT NULL,
    trip_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    result jsonb CHECK (jsonb_typeof(result) = 'object'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (source_trip_id, actor_user_id, idempotency_key),
    UNIQUE (operation_id, source_trip_id)
);

CREATE TABLE trip_draft_copy_days (
    operation_id uuid NOT NULL,
    source_trip_id uuid NOT NULL,
    source_day_id uuid NOT NULL,
    source_route_id uuid,
    position integer NOT NULL CHECK (position > 0),
    day_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    route_id uuid UNIQUE,
    PRIMARY KEY (operation_id, position),
    UNIQUE (operation_id, source_day_id),
    FOREIGN KEY (operation_id, source_trip_id) REFERENCES trip_draft_copies (operation_id, source_trip_id),
    FOREIGN KEY (source_trip_id, source_day_id) REFERENCES trip_days (trip_id, id),
    FOREIGN KEY (source_trip_id, source_day_id, source_route_id) REFERENCES routes (trip_id, trip_day_id, id),
    CHECK ((source_route_id IS NULL) = (route_id IS NULL))
);

REVOKE ALL ON trip_draft_copies, trip_draft_copy_days FROM tropio_travel_runtime;
GRANT SELECT, INSERT ON trip_draft_copies, trip_draft_copy_days TO tropio_travel_runtime;
GRANT UPDATE (result) ON trip_draft_copies TO tropio_travel_runtime;
