CREATE TABLE poi_likes (
    poi_id uuid NOT NULL,
    position_revision_id uuid NOT NULL,
    user_id uuid NOT NULL,
    PRIMARY KEY (poi_id, position_revision_id, user_id)
);

CREATE TABLE poi_comments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    poi_id uuid NOT NULL,
    position_revision_id uuid NOT NULL,
    author_id uuid NOT NULL,
    text text NOT NULL CHECK (char_length(btrim(text)) BETWEEN 1 AND 500 AND char_length(text) <= 500),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    edited_at timestamptz,
    deleted_at timestamptz,
    hidden_at timestamptz,
    idempotency_key uuid NOT NULL,
    request_fingerprint text NOT NULL,
    UNIQUE (author_id, idempotency_key)
);

CREATE INDEX poi_comments_visible_idx ON poi_comments (poi_id, position_revision_id, created_at, id)
    INCLUDE (author_id) WHERE deleted_at IS NULL AND hidden_at IS NULL;

CREATE TABLE poi_comment_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    comment_id uuid NOT NULL REFERENCES poi_comments (id),
    reporter_id uuid NOT NULL,
    comment_text text NOT NULL CHECK (char_length(comment_text) BETWEEN 1 AND 500),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
    reported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (comment_id, reporter_id)
);

CREATE INDEX poi_comment_reports_time_idx ON poi_comment_reports (reported_at DESC, id DESC);

CREATE TABLE poi_comment_report_commands (
    reporter_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    report_id uuid NOT NULL REFERENCES poi_comment_reports (id),
    request_fingerprint text NOT NULL,
    PRIMARY KEY (reporter_id, idempotency_key)
);

CREATE TABLE poi_comment_report_decisions (
    report_id uuid PRIMARY KEY REFERENCES poi_comment_reports (id),
    action text NOT NULL CHECK (action IN ('hide', 'reject', 'close')),
    basis text NOT NULL CHECK (char_length(basis) BETWEEN 1 AND 500),
    decided_by uuid NOT NULL,
    decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

GRANT SELECT, INSERT, DELETE ON poi_likes TO tropio_social_runtime;
GRANT SELECT, INSERT ON poi_comments, poi_comment_reports, poi_comment_report_commands, poi_comment_report_decisions TO tropio_social_runtime;
GRANT UPDATE (text, edited_at, deleted_at, hidden_at) ON poi_comments TO tropio_social_runtime;
