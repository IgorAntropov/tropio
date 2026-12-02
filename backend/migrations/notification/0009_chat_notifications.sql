ALTER TABLE push_subscriptions ADD COLUMN reminders_enabled_at timestamptz;
ALTER TABLE push_subscriptions ADD COLUMN chat_enabled_at timestamptz;
UPDATE push_subscriptions SET reminders_enabled_at = created_at;
ALTER TABLE push_subscriptions ALTER COLUMN reminders_enabled_at SET DEFAULT clock_timestamp();
ALTER TABLE push_subscriptions ADD CHECK (reminders_enabled_at IS NOT NULL OR chat_enabled_at IS NOT NULL);
GRANT UPDATE (reminders_enabled_at, chat_enabled_at) ON push_subscriptions TO tropio_notification_runtime;

CREATE TABLE chat_message_facts (
    id uuid PRIMARY KEY,
    conversation_id uuid NOT NULL,
    message_id uuid NOT NULL,
    recipient_user_id uuid NOT NULL,
    participant_id uuid,
    occurred_at timestamptz NOT NULL
);

CREATE TABLE chat_push_deliveries (
    fact_id uuid NOT NULL REFERENCES chat_message_facts (id),
    subscription_id uuid NOT NULL REFERENCES push_subscriptions (id) ON DELETE CASCADE,
    next_attempt_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'unknown')),
    PRIMARY KEY (fact_id, subscription_id)
);

CREATE INDEX chat_push_deliveries_work_idx ON chat_push_deliveries (next_attempt_at, subscription_id, fact_id) WHERE status IN ('pending', 'sending');
CREATE INDEX chat_push_deliveries_expiry_idx ON chat_push_deliveries (expires_at) WHERE status = 'pending';
CREATE INDEX chat_push_deliveries_subscription_idx ON chat_push_deliveries (subscription_id);

CREATE TABLE chat_email_preferences (
    recipient_user_id uuid PRIMARY KEY,
    generation uuid NOT NULL DEFAULT gen_random_uuid(),
    enabled_at timestamptz,
    next_digest_at timestamptz
);

CREATE TABLE chat_email_digests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_user_id uuid NOT NULL REFERENCES chat_email_preferences (recipient_user_id),
    generation uuid NOT NULL,
    status text NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'unknown', 'cancelled')),
    next_attempt_at timestamptz NOT NULL,
    attempts smallint NOT NULL DEFAULT 1 CHECK (attempts >= 0)
);

CREATE UNIQUE INDEX chat_email_digests_open_idx ON chat_email_digests (recipient_user_id) WHERE status IN ('pending', 'sending');
CREATE INDEX chat_email_digests_lease_idx ON chat_email_digests (next_attempt_at, recipient_user_id) WHERE status = 'sending';

CREATE TABLE chat_email_candidates (
    fact_id uuid PRIMARY KEY REFERENCES chat_message_facts (id),
    generation uuid NOT NULL,
    digest_id uuid REFERENCES chat_email_digests (id)
);

CREATE INDEX chat_email_candidates_queued_idx ON chat_email_candidates (generation, fact_id) WHERE digest_id IS NULL;
CREATE INDEX chat_email_candidates_digest_idx ON chat_email_candidates (digest_id) WHERE digest_id IS NOT NULL;

GRANT SELECT, INSERT ON chat_message_facts TO tropio_notification_runtime;
GRANT SELECT, INSERT, DELETE ON chat_push_deliveries TO tropio_notification_runtime;
GRANT UPDATE (next_attempt_at, attempts, status) ON chat_push_deliveries TO tropio_notification_runtime;
GRANT SELECT, INSERT ON chat_email_preferences TO tropio_notification_runtime;
GRANT UPDATE (generation, enabled_at, next_digest_at) ON chat_email_preferences TO tropio_notification_runtime;
GRANT SELECT, INSERT ON chat_email_digests TO tropio_notification_runtime;
GRANT UPDATE (status, next_attempt_at, attempts) ON chat_email_digests TO tropio_notification_runtime;
GRANT SELECT, INSERT, DELETE ON chat_email_candidates TO tropio_notification_runtime;
GRANT UPDATE (digest_id) ON chat_email_candidates TO tropio_notification_runtime;
