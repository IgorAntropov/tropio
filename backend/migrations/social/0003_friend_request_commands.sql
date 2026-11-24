CREATE TABLE friend_request_commands (
    sender_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    recipient_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (sender_id, idempotency_key),
    CHECK (sender_id <> recipient_id)
);

GRANT SELECT, INSERT ON friend_request_commands TO tropio_social_runtime;
