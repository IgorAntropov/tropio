CREATE TABLE application_email_preferences (
    recipient_user_id uuid PRIMARY KEY,
    generation uuid NOT NULL DEFAULT gen_random_uuid(),
    enabled_at timestamptz
);

CREATE TABLE application_email_deliveries (
    application_id uuid NOT NULL,
    recipient_user_id uuid NOT NULL REFERENCES application_email_preferences (recipient_user_id),
    trip_id uuid NOT NULL,
    generation uuid NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'unknown', 'cancelled')),
    next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 4),
    PRIMARY KEY (application_id, recipient_user_id)
);

CREATE INDEX application_email_deliveries_work_idx ON application_email_deliveries (next_attempt_at, application_id, recipient_user_id)
    WHERE status IN ('pending', 'sending');

CREATE INDEX application_email_deliveries_pending_recipient_idx ON application_email_deliveries (recipient_user_id)
    WHERE status = 'pending';

GRANT SELECT, INSERT ON application_email_preferences TO tropio_notification_runtime;
GRANT UPDATE (generation, enabled_at) ON application_email_preferences TO tropio_notification_runtime;
GRANT SELECT, INSERT ON application_email_deliveries TO tropio_notification_runtime;
GRANT UPDATE (status, next_attempt_at, attempts) ON application_email_deliveries TO tropio_notification_runtime;
