CREATE TABLE departure_inventory (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations (id),
    trip_id uuid NOT NULL UNIQUE,
    offer_revision_id uuid NOT NULL,
    capacity integer NOT NULL CHECK (capacity >= 0),
    price_minor bigint NOT NULL CHECK (price_minor BETWEEN 1 AND 9007199254740991),
    currency text NOT NULL CHECK (currency IN ('RUB', 'EUR', 'USD')),
    sales_from timestamptz NOT NULL,
    sales_until timestamptz NOT NULL,
    active boolean NOT NULL DEFAULT false,
    CHECK (isfinite(sales_from) AND isfinite(sales_until) AND sales_from < sales_until)
);

CREATE TABLE seat_reservations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    inventory_id uuid NOT NULL REFERENCES departure_inventory (id),
    buyer_user_id uuid NOT NULL,
    state text NOT NULL DEFAULT 'held' CHECK (state IN ('held', 'expired', 'released', 'committed')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL,
    closed_at timestamptz,
    UNIQUE (inventory_id, buyer_user_id, id),
    CHECK (isfinite(created_at) AND isfinite(expires_at) AND created_at < expires_at),
    CHECK ((state = 'held') = (closed_at IS NULL)),
    CHECK (closed_at IS NULL OR (isfinite(closed_at) AND closed_at >= created_at))
);

CREATE UNIQUE INDEX seat_reservations_current_buyer_idx ON seat_reservations (inventory_id, buyer_user_id)
WHERE state IN ('held', 'committed');

CREATE INDEX seat_reservations_expiration_idx ON seat_reservations (inventory_id, expires_at) WHERE state = 'held';

CREATE TABLE departure_orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    inventory_id uuid NOT NULL,
    buyer_user_id uuid NOT NULL,
    reservation_id uuid NOT NULL UNIQUE,
    offer_revision_id uuid NOT NULL,
    quantity smallint NOT NULL DEFAULT 1 CHECK (quantity = 1),
    amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
    currency text NOT NULL CHECK (currency IN ('RUB', 'EUR', 'USD')),
    state text NOT NULL DEFAULT 'awaiting_payment' CHECK (state IN ('awaiting_payment', 'expired', 'cancelled')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    closed_at timestamptz,
    UNIQUE (inventory_id, buyer_user_id, id),
    FOREIGN KEY (inventory_id, buyer_user_id, reservation_id) REFERENCES seat_reservations (inventory_id, buyer_user_id, id),
    CHECK (isfinite(created_at)),
    CHECK ((state = 'awaiting_payment') = (closed_at IS NULL)),
    CHECK (closed_at IS NULL OR (isfinite(closed_at) AND closed_at >= created_at))
);

CREATE TABLE departure_order_commands (
    inventory_id uuid NOT NULL,
    buyer_user_id uuid NOT NULL,
    action text NOT NULL CHECK (action IN ('create', 'cancel')),
    idempotency_key uuid NOT NULL,
    request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
    order_id uuid NOT NULL,
    PRIMARY KEY (inventory_id, buyer_user_id, action, idempotency_key),
    FOREIGN KEY (inventory_id, buyer_user_id, order_id) REFERENCES departure_orders (inventory_id, buyer_user_id, id)
);

GRANT SELECT, INSERT ON departure_inventory, seat_reservations, departure_orders, departure_order_commands TO tropio_commerce_runtime;
GRANT UPDATE (active) ON departure_inventory TO tropio_commerce_runtime;
GRANT UPDATE (state, closed_at) ON seat_reservations, departure_orders TO tropio_commerce_runtime;
