CREATE TABLE trip_invitations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id uuid NOT NULL REFERENCES trips (id),
    inviter_user_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    revoked_at timestamptz CHECK (revoked_at >= created_at)
);

CREATE UNIQUE INDEX trip_invitations_active_trip_idx
    ON trip_invitations (trip_id) WHERE revoked_at IS NULL;
