CREATE TABLE departure_payment_recipients (
    organization_id uuid NOT NULL REFERENCES organizations (id),
    provider text NOT NULL CHECK (provider <> ''),
    recipient_id text NOT NULL CHECK (btrim(recipient_id) <> ''),
    PRIMARY KEY (organization_id, provider)
);

ALTER TABLE departure_payment_attempts
    ADD COLUMN recipient_id text CHECK (btrim(recipient_id) <> ''),
    ADD COLUMN requested_expires_at timestamptz CHECK (isfinite(requested_expires_at)),
    ADD COLUMN payment_link_url text CHECK (payment_link_url LIKE 'https://%'),
    ADD COLUMN payment_link_expires_at timestamptz CHECK (isfinite(payment_link_expires_at)),
    ADD CHECK ((recipient_id IS NULL) = (requested_expires_at IS NULL)),
    ADD CHECK (requested_expires_at > created_at),
    ADD CHECK ((payment_link_url IS NULL) = (payment_link_expires_at IS NULL)),
    ADD CHECK (payment_link_expires_at IS NULL OR (
        requested_expires_at IS NOT NULL AND payment_link_expires_at > created_at
        AND payment_link_expires_at <= requested_expires_at
    ));

ALTER TABLE departure_payment_provider_events
    ADD COLUMN recipient_id text CHECK (btrim(recipient_id) <> '');

GRANT SELECT ON departure_payment_recipients TO tropio_commerce_runtime;
GRANT UPDATE (payment_link_url, payment_link_expires_at) ON departure_payment_attempts TO tropio_commerce_runtime;
