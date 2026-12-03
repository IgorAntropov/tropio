CREATE TABLE trip_templates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    current_revision_id uuid NOT NULL,
    UNIQUE (organization_id, id)
);

CREATE TABLE trip_template_revisions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    template_id uuid NOT NULL REFERENCES trip_templates (id),
    title text NOT NULL CHECK (btrim(title) <> ''),
    description text,
    days jsonb NOT NULL CHECK (jsonb_typeof(days) = 'array'),
    actor_user_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (template_id, id),
    CHECK (jsonb_array_length(days) BETWEEN 1 AND 31)
);

ALTER TABLE trip_templates
    ADD CONSTRAINT trip_templates_current_revision_fk
        FOREIGN KEY (id, current_revision_id) REFERENCES trip_template_revisions (template_id, id)
        DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE organization_travel_commands (
    organization_id uuid NOT NULL,
    actor_user_id uuid NOT NULL,
    action text NOT NULL CHECK (action IN ('template.create', 'template.update', 'departure.create')),
    target_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
    response jsonb NOT NULL CHECK (jsonb_typeof(response) = 'object'),
    PRIMARY KEY (organization_id, actor_user_id, action, target_id, idempotency_key)
);

ALTER TABLE trips
    ALTER COLUMN owner_user_id DROP NOT NULL,
    ADD COLUMN organization_id uuid,
    ADD COLUMN template_id uuid,
    ADD COLUMN template_revision_id uuid,
    ADD COLUMN departure_price_minor bigint,
    ADD COLUMN departure_currency text,
    ADD COLUMN sales_start_date date,
    ADD COLUMN sales_end_date date,
    ADD CONSTRAINT trips_organization_template_fk
        FOREIGN KEY (organization_id, template_id) REFERENCES trip_templates (organization_id, id),
    ADD CONSTRAINT trips_template_revision_fk
        FOREIGN KEY (template_id, template_revision_id) REFERENCES trip_template_revisions (template_id, id),
    ADD CONSTRAINT trips_owner_context CHECK (
        (owner_user_id IS NOT NULL AND organization_id IS NULL AND template_id IS NULL AND template_revision_id IS NULL
            AND departure_price_minor IS NULL AND departure_currency IS NULL AND sales_start_date IS NULL AND sales_end_date IS NULL)
        OR
        (owner_user_id IS NULL AND organization_id IS NOT NULL AND template_id IS NOT NULL AND template_revision_id IS NOT NULL
            AND visibility = 'private' AND publication_id IS NULL AND lifecycle = 'planned'
            AND start_date IS NOT NULL AND end_date IS NOT NULL AND free_capacity IS NOT NULL
            AND departure_price_minor IS NOT NULL AND departure_price_minor BETWEEN 0 AND 9007199254740991
            AND departure_currency IS NOT NULL AND departure_currency IN ('RUB', 'EUR', 'USD')
            AND ((sales_start_date IS NULL AND sales_end_date IS NULL)
                OR (sales_start_date IS NOT NULL AND sales_end_date IS NOT NULL
                    AND isfinite(sales_start_date) AND sales_start_date <= sales_end_date AND sales_end_date <= start_date)))
    );

CREATE UNIQUE INDEX trips_departure_dates_idx ON trips (template_id, start_date, end_date) WHERE template_id IS NOT NULL;

REVOKE UPDATE, DELETE ON trip_template_revisions, organization_travel_commands FROM tropio_travel_runtime;
