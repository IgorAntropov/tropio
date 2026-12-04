ALTER TABLE departure_orders
    ADD UNIQUE (id, amount_minor, currency),
    ADD UNIQUE (id, reservation_id, state);

CREATE TABLE departure_payment_attempts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    provider text NOT NULL CHECK (provider <> ''),
    provider_request_key uuid NOT NULL DEFAULT gen_random_uuid(),
    provider_payment_id text CHECK (provider_payment_id <> ''),
    amount_minor bigint NOT NULL,
    currency text NOT NULL,
    provider_state text NOT NULL DEFAULT 'pending' CHECK (provider_state IN ('pending', 'succeeded', 'failed', 'cancelled')),
    credit_state text NOT NULL DEFAULT 'uncredited' CHECK (credit_state IN ('uncredited', 'credited', 'needs_reconciliation')),
    reconciliation_reason text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (order_id, amount_minor, currency) REFERENCES departure_orders (id, amount_minor, currency),
    UNIQUE (order_id, id, credit_state),
    UNIQUE (order_id, idempotency_key),
    UNIQUE (provider, provider_request_key),
    UNIQUE (provider, provider_payment_id),
    CHECK (credit_state = 'uncredited' OR (provider_state = 'succeeded' AND provider_payment_id IS NOT NULL)),
    CHECK ((credit_state = 'needs_reconciliation') = (reconciliation_reason IS NOT NULL))
);

CREATE UNIQUE INDEX departure_payment_open_order_idx ON departure_payment_attempts (order_id)
WHERE provider_state = 'pending' AND credit_state = 'uncredited';

CREATE UNIQUE INDEX departure_payment_credit_order_idx ON departure_payment_attempts (order_id)
WHERE credit_state = 'credited';

ALTER TABLE departure_orders
    DROP CONSTRAINT departure_orders_state_check,
    ADD CHECK (state IN ('awaiting_payment', 'expired', 'cancelled', 'paid', 'needs_reconciliation')),
    ADD COLUMN credited_payment_id uuid,
    ADD COLUMN credited_payment_state text GENERATED ALWAYS AS ('credited'::text) STORED,
    ADD FOREIGN KEY (id, credited_payment_id, credited_payment_state) REFERENCES departure_payment_attempts (order_id, id, credit_state),
    ADD CHECK ((state = 'paid') = (credited_payment_id IS NOT NULL));

CREATE TABLE departure_payment_provider_events (
    provider text NOT NULL CHECK (provider <> ''),
    provider_event_id text NOT NULL CHECK (provider_event_id <> ''),
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    attempt_id uuid NOT NULL,
    order_id uuid NOT NULL,
    provider_request_key uuid NOT NULL,
    provider_payment_id text NOT NULL CHECK (provider_payment_id <> ''),
    amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 0 AND 9007199254740991),
    currency text NOT NULL,
    provider_state text NOT NULL CHECK (provider_state IN ('pending', 'succeeded', 'failed', 'cancelled')),
    occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
    state text NOT NULL DEFAULT 'awaiting_verification'
        CHECK (state IN ('awaiting_verification', 'processed', 'rejected', 'needs_reconciliation')),
    reason text,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (provider, provider_event_id)
);

CREATE TABLE departure_payment_event_conflicts (
    provider text NOT NULL,
    provider_event_id text NOT NULL,
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (provider, provider_event_id, fingerprint),
    FOREIGN KEY (provider, provider_event_id) REFERENCES departure_payment_provider_events (provider, provider_event_id)
);

CREATE TABLE seat_confirmation_outbox (
    event_id uuid PRIMARY KEY,
    reservation_id uuid NOT NULL UNIQUE,
    order_id uuid NOT NULL UNIQUE,
    envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope) = 'object'),
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'delivered', 'needs_reconciliation')),
    next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(next_attempt_at)),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    participant_id uuid,
    reason text CHECK (reason IN ('TRIP_UNAVAILABLE', 'PARTICIPATION_EXISTS', 'EVENT_CONFLICT')),
    order_state text GENERATED ALWAYS AS ('paid'::text) STORED,
    FOREIGN KEY (order_id, reservation_id, order_state) REFERENCES departure_orders (id, reservation_id, state),
    CHECK ((state = 'delivered') = (participant_id IS NOT NULL)),
    CHECK ((state = 'needs_reconciliation') = (reason IS NOT NULL))
);

CREATE INDEX seat_confirmation_outbox_due_idx ON seat_confirmation_outbox (next_attempt_at, event_id)
WHERE state = 'pending';

GRANT UPDATE (credited_payment_id) ON departure_orders TO tropio_commerce_runtime;
GRANT SELECT, INSERT ON departure_payment_attempts, departure_payment_provider_events,
    departure_payment_event_conflicts, seat_confirmation_outbox TO tropio_commerce_runtime;
GRANT UPDATE (provider_payment_id, provider_state, credit_state, reconciliation_reason)
    ON departure_payment_attempts TO tropio_commerce_runtime;
GRANT UPDATE (state, reason) ON departure_payment_provider_events TO tropio_commerce_runtime;
GRANT UPDATE (state, next_attempt_at, attempts, participant_id, reason) ON seat_confirmation_outbox TO tropio_commerce_runtime;
