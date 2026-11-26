CREATE TABLE feed_posts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id uuid NOT NULL,
    audience text NOT NULL CHECK (audience IN ('friends', 'world')),
    text text NOT NULL CHECK (char_length(text) <= 2000),
    published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    deleted_at timestamptz,
    hidden_at timestamptz,
    idempotency_key uuid,
    request_fingerprint text,
    UNIQUE (author_id, idempotency_key),
    CHECK ((idempotency_key IS NULL) = (request_fingerprint IS NULL))
);

CREATE INDEX feed_posts_time_idx ON feed_posts (published_at DESC, id DESC)
    WHERE deleted_at IS NULL AND hidden_at IS NULL;

CREATE INDEX feed_posts_author_idx ON feed_posts (author_id, published_at DESC, id DESC)
    WHERE deleted_at IS NULL AND hidden_at IS NULL;

CREATE TABLE feed_story_batches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id uuid NOT NULL,
    audience text NOT NULL CHECK (audience IN ('friends', 'world')),
    caption text NOT NULL CHECK (char_length(caption) <= 180),
    published_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    idempotency_key uuid,
    request_fingerprint text,
    UNIQUE (author_id, idempotency_key),
    CHECK ((idempotency_key IS NULL) = (request_fingerprint IS NULL)),
    CHECK (expires_at = published_at + interval '24 hours')
);

CREATE INDEX feed_story_batches_expiry_idx ON feed_story_batches (expires_at);

CREATE TABLE feed_story_frames (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id uuid NOT NULL REFERENCES feed_story_batches (id) ON DELETE CASCADE,
    position smallint NOT NULL CHECK (position BETWEEN 1 AND 10),
    deleted_at timestamptz,
    UNIQUE (batch_id, position)
);

CREATE TABLE feed_story_seen (
    frame_id uuid NOT NULL REFERENCES feed_story_frames (id) ON DELETE CASCADE,
    viewer_id uuid NOT NULL,
    PRIMARY KEY (frame_id, viewer_id)
);

CREATE TABLE feed_media (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL,
    content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
    bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 8388608),
    uploaded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    upload_key uuid,
    fingerprint text NOT NULL,
    post_id uuid REFERENCES feed_posts (id),
    story_id uuid UNIQUE REFERENCES feed_story_frames (id) ON DELETE CASCADE,
    position smallint CHECK (position BETWEEN 1 AND 10),
    focus_x smallint NOT NULL DEFAULT 50 CHECK (focus_x BETWEEN 0 AND 100),
    focus_y smallint NOT NULL DEFAULT 50 CHECK (focus_y BETWEEN 0 AND 100),
    UNIQUE (owner_id, upload_key),
    UNIQUE (post_id, position) DEFERRABLE INITIALLY DEFERRED,
    CHECK ((position IS NULL) = (post_id IS NULL)),
    CHECK (post_id IS NULL OR story_id IS NULL)
);

CREATE INDEX feed_media_pending_idx ON feed_media (owner_id, uploaded_at)
    WHERE post_id IS NULL AND story_id IS NULL;

CREATE TABLE feed_entry_views (
    entry_kind text NOT NULL CHECK (entry_kind IN ('trip', 'post')),
    entry_id uuid NOT NULL,
    viewed_on date NOT NULL,
    viewer_key text NOT NULL,
    PRIMARY KEY (entry_kind, entry_id, viewed_on, viewer_key)
);

CREATE TABLE feed_entry_likes (
    entry_kind text NOT NULL CHECK (entry_kind IN ('trip', 'post')),
    entry_id uuid NOT NULL,
    viewer_id uuid NOT NULL,
    PRIMARY KEY (entry_kind, entry_id, viewer_id)
);

CREATE TABLE feed_comments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_kind text NOT NULL CHECK (entry_kind IN ('trip', 'post')),
    entry_id uuid NOT NULL,
    author_id uuid NOT NULL,
    text text NOT NULL CHECK (char_length(btrim(text)) BETWEEN 1 AND 500),
    parent_id uuid,
    reply_to_id uuid,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    deleted_at timestamptz,
    hidden_at timestamptz,
    idempotency_key uuid,
    request_fingerprint text,
    UNIQUE (entry_kind, entry_id, id),
    UNIQUE (author_id, idempotency_key),
    FOREIGN KEY (entry_kind, entry_id, parent_id) REFERENCES feed_comments (entry_kind, entry_id, id),
    FOREIGN KEY (entry_kind, entry_id, reply_to_id) REFERENCES feed_comments (entry_kind, entry_id, id),
    CHECK ((parent_id IS NULL) = (reply_to_id IS NULL)),
    CHECK ((idempotency_key IS NULL) = (request_fingerprint IS NULL))
);

CREATE INDEX feed_comments_entry_idx ON feed_comments (entry_kind, entry_id, created_at, id)
    WHERE deleted_at IS NULL AND hidden_at IS NULL;

CREATE TABLE feed_comment_likes (
    comment_id uuid NOT NULL REFERENCES feed_comments (id) ON DELETE CASCADE,
    viewer_id uuid NOT NULL,
    PRIMARY KEY (comment_id, viewer_id)
);

CREATE TABLE feed_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_kind text NOT NULL CHECK (entry_kind IN ('trip', 'post')),
    entry_id uuid NOT NULL,
    reporter_id uuid NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) <= 500),
    reported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (entry_kind, entry_id, reporter_id)
);

GRANT SELECT, INSERT ON feed_posts, feed_story_batches, feed_story_frames, feed_story_seen, feed_media,
    feed_entry_views, feed_entry_likes, feed_comments, feed_comment_likes, feed_reports TO tropio_social_runtime;
GRANT UPDATE (audience, text, deleted_at, hidden_at) ON feed_posts TO tropio_social_runtime;
GRANT UPDATE (deleted_at) ON feed_story_frames TO tropio_social_runtime;
GRANT UPDATE (post_id, story_id, position, focus_x, focus_y) ON feed_media TO tropio_social_runtime;
GRANT UPDATE (text, deleted_at, hidden_at) ON feed_comments TO tropio_social_runtime;
GRANT DELETE ON feed_media, feed_entry_likes, feed_comment_likes TO tropio_social_runtime;
