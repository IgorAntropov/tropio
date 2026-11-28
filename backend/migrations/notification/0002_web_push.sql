CREATE TABLE push_subscriptions (
    id uuid PRIMARY KEY,
    recipient_user_id uuid NOT NULL,
    session_id uuid NOT NULL,
    endpoint text NOT NULL UNIQUE,
    p256dh text NOT NULL CHECK (length(p256dh) = 87),
    auth text NOT NULL CHECK (length(auth) = 22),
    vapid_public_key text NOT NULL CHECK (length(vapid_public_key) = 87),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX push_subscriptions_recipient_idx ON push_subscriptions (recipient_user_id, vapid_public_key);

CREATE TABLE push_deliveries (
    notification_id uuid NOT NULL REFERENCES notifications (id) ON DELETE CASCADE,
    subscription_id uuid NOT NULL REFERENCES push_subscriptions (id) ON DELETE CASCADE,
    next_attempt_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    PRIMARY KEY (notification_id, subscription_id)
);

CREATE INDEX push_deliveries_work_idx ON push_deliveries (next_attempt_at, subscription_id, notification_id);
CREATE INDEX push_deliveries_expiry_idx ON push_deliveries (expires_at);
CREATE INDEX push_deliveries_subscription_idx ON push_deliveries (subscription_id);

GRANT SELECT, INSERT, DELETE ON push_subscriptions TO tropio_notification_runtime;
GRANT UPDATE (id) ON push_subscriptions TO tropio_notification_runtime;
GRANT SELECT, INSERT, DELETE ON push_deliveries TO tropio_notification_runtime;
GRANT UPDATE (next_attempt_at, attempts) ON push_deliveries TO tropio_notification_runtime;
