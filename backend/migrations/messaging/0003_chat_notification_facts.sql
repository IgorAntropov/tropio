ALTER TABLE messages ADD UNIQUE (conversation_id, id);

CREATE TABLE chat_notification_facts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL,
    message_id uuid NOT NULL,
    recipient_user_id uuid NOT NULL,
    participant_id uuid,
    occurred_at timestamptz NOT NULL,
    acknowledged_at timestamptz,
    FOREIGN KEY (conversation_id, message_id) REFERENCES messages (conversation_id, id),
    UNIQUE (message_id, recipient_user_id)
);

CREATE INDEX chat_notification_facts_pending_idx ON chat_notification_facts (occurred_at, id) WHERE acknowledged_at IS NULL;

GRANT SELECT, INSERT ON chat_notification_facts TO tropio_messaging_runtime;
GRANT UPDATE (acknowledged_at) ON chat_notification_facts TO tropio_messaging_runtime;
