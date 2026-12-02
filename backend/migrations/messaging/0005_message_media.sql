CREATE TABLE conversation_media (
    id uuid PRIMARY KEY,
    conversation_id uuid NOT NULL REFERENCES conversations (id),
    owner_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('voice', 'video')),
    input_digest bytea NOT NULL CHECK (octet_length(input_digest) = 32),
    object_generation uuid NOT NULL DEFAULT gen_random_uuid(),
    object_write_attempted boolean NOT NULL DEFAULT false,
    lease_token uuid,
    lease_until timestamptz,
    duration_ms integer,
    byte_length integer CHECK (byte_length BETWEEN 1 AND CASE kind WHEN 'voice' THEN 16777216 ELSE 50331648 END),
    waveform jsonb,
    expires_at timestamptz,
    UNIQUE (conversation_id, owner_id, id),
    CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
    CHECK ((duration_ms IS NULL) = (byte_length IS NULL)),
    CHECK (expires_at IS NOT NULL OR duration_ms IS NOT NULL),
    CHECK (NOT object_write_attempted OR duration_ms IS NULL),
    CHECK (duration_ms IS NULL OR (lease_token IS NULL AND duration_ms BETWEEN 1 AND
        CASE kind WHEN 'voice' THEN 180000 ELSE 60000 END)),
    CHECK (waveform IS NULL OR (kind = 'voice' AND duration_ms IS NOT NULL AND jsonb_typeof(waveform) = 'array'))
);

CREATE INDEX conversation_media_expires_idx ON conversation_media (expires_at, id) WHERE expires_at IS NOT NULL;

CREATE TABLE conversation_media_retired_objects (
    object_generation uuid PRIMARY KEY,
    conversation_id uuid NOT NULL,
    media_id uuid NOT NULL,
    delete_after timestamptz NOT NULL
);

CREATE INDEX conversation_media_retired_objects_due_idx ON conversation_media_retired_objects (delete_after, object_generation);

ALTER TABLE messages
    ADD COLUMN media_id uuid,
    DROP CONSTRAINT messages_text_check,
    ADD CHECK (char_length(text) <= 2000 AND (char_length(text) > 0 OR media_id IS NOT NULL)),
    ADD FOREIGN KEY (conversation_id, sender_id, media_id) REFERENCES conversation_media (conversation_id, owner_id, id);

CREATE UNIQUE INDEX messages_media_idx ON messages (media_id) WHERE media_id IS NOT NULL;

CREATE TABLE message_media_listens (
    conversation_id uuid NOT NULL,
    message_id uuid NOT NULL,
    user_id uuid NOT NULL,
    PRIMARY KEY (message_id, user_id),
    FOREIGN KEY (conversation_id, message_id) REFERENCES messages (conversation_id, id) ON DELETE CASCADE
);

GRANT SELECT, INSERT, DELETE ON conversation_media TO tropio_messaging_runtime;
GRANT UPDATE (object_generation, object_write_attempted, lease_token, lease_until, duration_ms, byte_length, waveform, expires_at)
    ON conversation_media TO tropio_messaging_runtime;
GRANT SELECT, INSERT, DELETE ON conversation_media_retired_objects TO tropio_messaging_runtime;
GRANT UPDATE (delete_after) ON conversation_media_retired_objects TO tropio_messaging_runtime;
GRANT SELECT, INSERT ON message_media_listens TO tropio_messaging_runtime;
