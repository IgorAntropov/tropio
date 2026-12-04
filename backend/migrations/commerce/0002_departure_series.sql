CREATE TABLE departure_series (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations (id),
    actor_user_id uuid NOT NULL,
    template_id uuid NOT NULL,
    source_departure_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
    template_revision_id uuid NOT NULL,
    capacity integer NOT NULL CHECK (capacity > 0),
    price_minor bigint NOT NULL CHECK (price_minor BETWEEN 0 AND 9007199254740991),
    currency text NOT NULL CHECK (currency IN ('RUB', 'EUR', 'USD')),
    timezone text,
    UNIQUE (organization_id, actor_user_id, template_id, source_departure_id, idempotency_key)
);

CREATE TABLE departure_series_dates (
    series_id uuid NOT NULL REFERENCES departure_series (id),
    offset_days integer NOT NULL CHECK (offset_days BETWEEN 7 AND 168 AND offset_days % 7 = 0),
    creation_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    start_date date NOT NULL,
    end_date date NOT NULL CHECK (start_date <= end_date),
    sales_start_date date,
    sales_end_date date,
    state text NOT NULL CHECK (state IN ('pending', 'skipped', 'recorded', 'created')),
    departure jsonb,
    PRIMARY KEY (series_id, offset_days),
    CHECK ((sales_start_date IS NULL AND sales_end_date IS NULL)
        OR (sales_start_date IS NOT NULL AND sales_end_date IS NOT NULL
            AND sales_start_date <= sales_end_date AND sales_end_date <= start_date)),
    CHECK (CASE WHEN state IN ('recorded', 'created') THEN
        departure IS NOT NULL AND jsonb_typeof(departure) = 'object'
        ELSE departure IS NULL END)
);

CREATE INDEX departure_series_dates_recorded_idx ON departure_series_dates (creation_key) WHERE state = 'recorded';

GRANT SELECT, INSERT ON departure_series, departure_series_dates TO tropio_commerce_runtime;
GRANT UPDATE (state, departure) ON departure_series_dates TO tropio_commerce_runtime;
