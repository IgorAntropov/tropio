ALTER TABLE travel.trip_applications
    DROP CONSTRAINT trip_applications_status_check,
    ADD CONSTRAINT trip_applications_status_check CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled'));

CREATE TABLE travel.trip_departure_cancel_previews (
    trip_id uuid NOT NULL REFERENCES travel.trips (id) ON DELETE CASCADE,
    actor_user_id uuid NOT NULL,
    session_hash text NOT NULL,
    token_hash text NOT NULL,
    snapshot_hash text NOT NULL,
    explanation text,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (trip_id, actor_user_id, session_hash, token_hash)
);

CREATE TABLE travel.trip_departure_cancellations (
    id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
    trip_id uuid NOT NULL UNIQUE REFERENCES travel.trips (id),
    actor_user_id uuid NOT NULL,
    command_key uuid NOT NULL,
    fingerprint text NOT NULL,
    departure_title text NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    explanation text,
    notifications_queued integer NOT NULL CHECK (notifications_queued >= 0),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE travel.trip_departure_cancellation_facts (
    event_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
    operation_id uuid NOT NULL REFERENCES travel.trip_departure_cancellations (id),
    recipient_user_id uuid NOT NULL,
    UNIQUE (operation_id, recipient_user_id)
);

CREATE INDEX trip_applications_cancelled_applicant_idx
    ON travel.trip_applications (applicant_user_id, trip_id) WHERE status = 'cancelled';
