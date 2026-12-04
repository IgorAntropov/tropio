ALTER TABLE trips
    DROP CONSTRAINT trips_owner_context,
    ADD CONSTRAINT trips_owner_context CHECK (
        (owner_user_id IS NOT NULL AND organization_id IS NULL AND template_id IS NULL AND template_revision_id IS NULL
            AND organization_representative_user_id IS NULL AND departure_price_minor IS NULL
            AND departure_currency IS NULL AND sales_start_date IS NULL AND sales_end_date IS NULL)
        OR
        (owner_user_id IS NULL AND organization_id IS NOT NULL AND template_id IS NOT NULL AND template_revision_id IS NOT NULL
            AND (visibility = 'private' OR departure_series_ready)
            AND (publication_id IS NULL OR organization_representative_user_id IS NOT NULL)
            AND start_date IS NOT NULL AND end_date IS NOT NULL AND free_capacity IS NOT NULL
            AND departure_price_minor IS NOT NULL AND departure_price_minor BETWEEN 0 AND 9007199254740991
            AND departure_currency IS NOT NULL AND departure_currency IN ('RUB', 'EUR', 'USD')
            AND ((sales_start_date IS NULL AND sales_end_date IS NULL)
                OR (sales_start_date IS NOT NULL AND sales_end_date IS NOT NULL
                    AND isfinite(sales_start_date) AND sales_start_date <= sales_end_date AND sales_end_date <= start_date)))
    );

ALTER TABLE trip_versions ADD UNIQUE (trip_id, publication_id, operation_id);

CREATE TABLE paid_departure_publications (
    publication_id uuid PRIMARY KEY,
    trip_id uuid NOT NULL UNIQUE,
    offer_revision_id uuid NOT NULL UNIQUE,
    organization_id uuid NOT NULL,
    capacity integer NOT NULL CHECK (capacity > 0),
    price_minor bigint NOT NULL CHECK (price_minor BETWEEN 1 AND 9007199254740991),
    currency text NOT NULL CHECK (currency IN ('RUB', 'EUR', 'USD')),
    sales_from timestamptz NOT NULL,
    sales_until timestamptz NOT NULL,
    activated_at timestamptz,
    withdrawn_at timestamptz,
    next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    CHECK (isfinite(sales_from) AND isfinite(sales_until) AND sales_from < sales_until),
    FOREIGN KEY (trip_id, publication_id, offer_revision_id) REFERENCES trip_versions (trip_id, publication_id, operation_id)
);

CREATE INDEX paid_departure_publications_due_idx ON paid_departure_publications (next_attempt_at, publication_id)
WHERE activated_at IS NULL AND withdrawn_at IS NULL;

REVOKE ALL ON paid_departure_publications FROM tropio_travel_runtime;
GRANT SELECT, INSERT ON paid_departure_publications TO tropio_travel_runtime;
GRANT UPDATE (activated_at, withdrawn_at, attempts, next_attempt_at) ON paid_departure_publications TO tropio_travel_runtime;
