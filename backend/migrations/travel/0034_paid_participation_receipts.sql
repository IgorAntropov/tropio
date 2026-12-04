CREATE TABLE paid_participation_receipts (
    reservation_id uuid PRIMARY KEY,
    event_id uuid NOT NULL UNIQUE,
    order_id uuid NOT NULL,
    trip_id uuid NOT NULL,
    organization_id uuid NOT NULL,
    buyer_user_id uuid NOT NULL,
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    status text NOT NULL CHECK (status IN ('confirmed', 'needs_reconciliation')),
    participant_id uuid UNIQUE,
    reason text CHECK (reason IN ('TRIP_UNAVAILABLE', 'PARTICIPATION_EXISTS', 'EVENT_CONFLICT')),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (participant_id, trip_id, buyer_user_id) REFERENCES trip_participants (id, trip_id, user_id),
    CHECK ((status = 'confirmed') = (participant_id IS NOT NULL)),
    CHECK ((status = 'needs_reconciliation') = (reason IS NOT NULL))
);

REVOKE ALL ON paid_participation_receipts FROM tropio_travel_runtime;
GRANT SELECT, INSERT ON paid_participation_receipts TO tropio_travel_runtime;
