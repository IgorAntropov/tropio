CREATE TABLE conversation_attachments (
    id uuid PRIMARY KEY,
    conversation_id uuid NOT NULL REFERENCES conversations (id),
    owner_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('photo', 'pdf', 'video')),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
    input_size integer NOT NULL CHECK (input_size BETWEEN 1 AND CASE kind
        WHEN 'photo' THEN 10000000 WHEN 'pdf' THEN 20000000 ELSE 50000000 END),
    input_digest bytea NOT NULL CHECK (octet_length(input_digest) = 32),
    object_generation uuid NOT NULL DEFAULT gen_random_uuid(),
    object_write_attempted boolean NOT NULL DEFAULT false,
    lease_token uuid,
    lease_until timestamptz,
    content_type text,
    byte_length integer CHECK (byte_length BETWEEN 1 AND CASE kind
        WHEN 'photo' THEN 10000000 WHEN 'pdf' THEN 20000000 ELSE 50000000 END),
    duration_ms integer,
    expires_at timestamptz,
    UNIQUE (conversation_id, owner_id, id),
    CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
    CHECK ((content_type IS NULL) = (byte_length IS NULL)),
    CHECK (expires_at IS NOT NULL OR content_type IS NOT NULL),
    CHECK (NOT object_write_attempted OR content_type IS NULL),
    CHECK (content_type IS NULL OR (lease_token IS NULL AND CASE kind
        WHEN 'photo' THEN content_type IN ('image/jpeg', 'image/png', 'image/webp')
        WHEN 'pdf' THEN content_type = 'application/pdf'
        ELSE content_type = 'video/mp4' END)),
    CHECK (CASE WHEN kind = 'video' AND content_type IS NOT NULL
        THEN duration_ms IS NOT NULL AND duration_ms BETWEEN 1 AND 120000 ELSE duration_ms IS NULL END)
);

CREATE INDEX conversation_attachments_expires_idx ON conversation_attachments (expires_at, id) WHERE expires_at IS NOT NULL;

CREATE TABLE conversation_attachment_retired_objects (
    object_generation uuid PRIMARY KEY,
    conversation_id uuid NOT NULL,
    attachment_id uuid NOT NULL,
    delete_after timestamptz NOT NULL
);

CREATE INDEX conversation_attachment_retired_objects_due_idx
    ON conversation_attachment_retired_objects (delete_after, object_generation);

ALTER TABLE messages
    ADD COLUMN attachment_count smallint NOT NULL DEFAULT 0,
    ADD COLUMN location jsonb,
    ADD UNIQUE (conversation_id, sender_id, id),
    DROP CONSTRAINT messages_check,
    ADD CHECK (char_length(text) <= 2000 AND
        (text <> '' OR media_id IS NOT NULL OR attachment_count > 0 OR location IS NOT NULL)),
    ADD CHECK (attachment_count BETWEEN 0 AND 5 AND (location IS NULL OR attachment_count < 5)),
    ADD CHECK (media_id IS NULL OR (attachment_count = 0 AND location IS NULL)),
    ADD CHECK (location IS NULL OR (
        jsonb_typeof(location) = 'object'
        AND location ?& ARRAY['latitude', 'longitude']
        AND (location - 'latitude' - 'longitude') = '{}'::jsonb
        AND jsonb_typeof(location -> 'latitude') = 'number'
        AND jsonb_typeof(location -> 'longitude') = 'number'
        AND (location ->> 'latitude')::numeric BETWEEN -90 AND 90
        AND (location ->> 'longitude')::numeric BETWEEN -180 AND 180
    ));

CREATE TABLE message_attachments (
    conversation_id uuid NOT NULL,
    message_id uuid NOT NULL,
    sender_id uuid NOT NULL,
    attachment_id uuid NOT NULL UNIQUE,
    ordinal smallint NOT NULL CHECK (ordinal BETWEEN 1 AND 5),
    PRIMARY KEY (message_id, ordinal),
    FOREIGN KEY (conversation_id, sender_id, message_id) REFERENCES messages (conversation_id, sender_id, id) ON DELETE CASCADE,
    FOREIGN KEY (conversation_id, sender_id, attachment_id) REFERENCES conversation_attachments (conversation_id, owner_id, id)
);

GRANT SELECT, INSERT, DELETE ON conversation_attachments TO tropio_messaging_runtime;
GRANT UPDATE (object_generation, object_write_attempted, lease_token, lease_until, content_type, byte_length, duration_ms, expires_at)
    ON conversation_attachments TO tropio_messaging_runtime;
GRANT SELECT, INSERT, DELETE ON conversation_attachment_retired_objects TO tropio_messaging_runtime;
GRANT UPDATE (delete_after) ON conversation_attachment_retired_objects TO tropio_messaging_runtime;
GRANT SELECT, INSERT ON message_attachments TO tropio_messaging_runtime;
