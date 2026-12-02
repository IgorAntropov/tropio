ALTER TABLE messages ADD COLUMN receipt_recipients_known boolean NOT NULL DEFAULT false;

CREATE SEQUENCE message_read_order;

CREATE TABLE message_receipts (
    conversation_id uuid NOT NULL,
    message_id uuid NOT NULL,
    recipient_user_id uuid NOT NULL,
    delivered_at timestamptz,
    read_order bigint,
    read_at timestamptz,
    PRIMARY KEY (message_id, recipient_user_id),
    FOREIGN KEY (conversation_id, message_id) REFERENCES messages (conversation_id, id),
    CHECK (read_at IS NULL OR read_order IS NOT NULL)
);

INSERT INTO message_receipts (conversation_id, message_id, recipient_user_id)
SELECT m.conversation_id, m.id, CASE WHEN m.sender_id = c.direct_user_low_id THEN c.direct_user_high_id ELSE c.direct_user_low_id END
FROM messages m JOIN conversations c ON c.id = m.conversation_id
WHERE c.kind = 'direct' AND m.sender_id IN (c.direct_user_low_id, c.direct_user_high_id)
UNION ALL
SELECT f.conversation_id, f.message_id, f.recipient_user_id
FROM chat_notification_facts f
JOIN messages m ON (m.conversation_id, m.id) = (f.conversation_id, f.message_id)
JOIN conversations c ON c.id = m.conversation_id
WHERE c.kind = 'trip' AND f.recipient_user_id <> m.sender_id;

UPDATE messages m SET receipt_recipients_known = true
WHERE EXISTS (SELECT 1 FROM message_receipts r WHERE r.message_id = m.id);

UPDATE message_receipts r SET read_order = nextval('message_read_order')
FROM messages m, read_positions p
WHERE (m.conversation_id, m.id) = (r.conversation_id, r.message_id)
  AND (p.conversation_id, p.user_id) = (r.conversation_id, r.recipient_user_id)
  AND p.message_position >= m.position;

CREATE UNIQUE INDEX message_receipts_read_order_idx ON message_receipts (message_id, read_order) WHERE read_order IS NOT NULL;
CREATE INDEX message_receipts_unread_recipient_idx
    ON message_receipts (conversation_id, recipient_user_id, message_id) WHERE read_order IS NULL;

GRANT SELECT, INSERT ON message_receipts TO tropio_messaging_runtime;
GRANT UPDATE (delivered_at, read_order, read_at) ON message_receipts TO tropio_messaging_runtime;
GRANT USAGE ON SEQUENCE message_read_order TO tropio_messaging_runtime;
