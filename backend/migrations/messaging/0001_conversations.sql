CREATE TABLE conversations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL,
    trip_id uuid UNIQUE,
    direct_user_low_id uuid,
    direct_user_high_id uuid,
    created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
    last_message_position bigint NOT NULL DEFAULT 0 CHECK (last_message_position >= 0),
    UNIQUE (direct_user_low_id, direct_user_high_id),
    CHECK (
        (kind = 'trip' AND trip_id IS NOT NULL AND direct_user_low_id IS NULL AND direct_user_high_id IS NULL)
        OR (kind = 'direct' AND trip_id IS NULL AND direct_user_low_id IS NOT NULL AND direct_user_high_id IS NOT NULL
            AND direct_user_low_id < direct_user_high_id)
    )
);

CREATE INDEX conversations_trip_order_idx ON conversations (created_at DESC, id DESC) WHERE kind = 'trip';
CREATE INDEX conversations_direct_low_order_idx
    ON conversations (direct_user_low_id, created_at DESC, id DESC) WHERE kind = 'direct';
CREATE INDEX conversations_direct_high_order_idx
    ON conversations (direct_user_high_id, created_at DESC, id DESC) WHERE kind = 'direct';

CREATE TABLE messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL REFERENCES conversations (id),
    position bigint NOT NULL CHECK (position > 0),
    sender_id uuid NOT NULL,
    client_message_id uuid NOT NULL,
    text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 2000),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (conversation_id, position),
    UNIQUE (conversation_id, sender_id, client_message_id)
);

CREATE TABLE read_positions (
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    message_position bigint NOT NULL,
    PRIMARY KEY (conversation_id, user_id),
    FOREIGN KEY (conversation_id, message_position) REFERENCES messages (conversation_id, position)
);

GRANT SELECT, INSERT ON conversations, messages, read_positions TO tropio_messaging_runtime;
GRANT UPDATE (last_message_position) ON conversations TO tropio_messaging_runtime;
GRANT UPDATE (message_position) ON read_positions TO tropio_messaging_runtime;
