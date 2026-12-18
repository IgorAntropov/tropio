CREATE TABLE travel.trip_departure_reschedule_previews (
    trip_id uuid NOT NULL REFERENCES travel.trips (id) ON DELETE CASCADE,
    actor_user_id uuid NOT NULL,
    session_hash text NOT NULL,
    token_hash text NOT NULL,
    snapshot_hash text NOT NULL,
    new_start_date date NOT NULL,
    explanation text,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (trip_id, actor_user_id, session_hash, token_hash)
);

CREATE TABLE travel.trip_departure_reschedules (
    operation_id uuid PRIMARY KEY,
    trip_id uuid NOT NULL,
    FOREIGN KEY (trip_id, operation_id) REFERENCES travel.route_operations (trip_id, id),
    session_id uuid NOT NULL,
    snapshot_hash text NOT NULL,
    departure_title text NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    new_start_date date NOT NULL,
    new_end_date date NOT NULL,
    explanation text,
    notifications_queued integer NOT NULL CHECK (notifications_queued >= 0),
    adopted_at timestamptz,
    CHECK (start_date <= end_date AND new_start_date <> start_date
        AND new_end_date - new_start_date = end_date - start_date)
);

CREATE TABLE travel.trip_departure_reschedule_facts (
    event_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
    operation_id uuid NOT NULL REFERENCES travel.trip_departure_reschedules (operation_id),
    recipient_user_id uuid NOT NULL,
    UNIQUE (operation_id, recipient_user_id)
);

REVOKE UPDATE, DELETE ON travel.trip_departure_reschedules FROM tropio_travel_runtime;
GRANT UPDATE (adopted_at) ON travel.trip_departure_reschedules TO tropio_travel_runtime;
