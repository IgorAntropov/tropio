ALTER TABLE feed_comments ADD COLUMN edited_at timestamptz;

CREATE TABLE feed_comment_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    comment_id uuid NOT NULL REFERENCES feed_comments (id),
    reporter_id uuid NOT NULL,
    comment_text text NOT NULL CHECK (char_length(btrim(comment_text)) BETWEEN 1 AND 500),
    reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
    reported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (comment_id, reporter_id)
);

CREATE INDEX feed_comment_reports_time_idx ON feed_comment_reports (reported_at DESC, id DESC);

CREATE TABLE feed_comment_report_decisions (
    report_id uuid PRIMARY KEY REFERENCES feed_comment_reports (id),
    action text NOT NULL CHECK (action IN ('hide', 'reject', 'close')),
    basis text NOT NULL CHECK (char_length(btrim(basis)) BETWEEN 1 AND 500),
    decided_by uuid NOT NULL,
    decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

GRANT UPDATE (edited_at) ON feed_comments TO tropio_social_runtime;
GRANT SELECT, INSERT ON feed_comment_reports, feed_comment_report_decisions TO tropio_social_runtime;
