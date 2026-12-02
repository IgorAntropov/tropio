ALTER TABLE messages
    ADD COLUMN reply_to_message_id uuid,
    ADD FOREIGN KEY (conversation_id, reply_to_message_id) REFERENCES messages (conversation_id, id);

CREATE INDEX messages_reply_target_idx
    ON messages (conversation_id, reply_to_message_id) WHERE reply_to_message_id IS NOT NULL;

CREATE TABLE message_reactions (
    conversation_id uuid NOT NULL,
    message_id uuid NOT NULL,
    user_id uuid NOT NULL,
    emoji text NOT NULL CHECK (char_length(emoji) BETWEEN 1 AND 32),
    PRIMARY KEY (message_id, user_id),
    FOREIGN KEY (conversation_id, message_id) REFERENCES messages (conversation_id, id) ON DELETE CASCADE
);

CREATE INDEX message_reactions_emoji_idx ON message_reactions (message_id, emoji, user_id);

GRANT SELECT, INSERT, DELETE ON message_reactions TO tropio_messaging_runtime;
GRANT UPDATE (emoji) ON message_reactions TO tropio_messaging_runtime;
