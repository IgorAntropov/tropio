ALTER TABLE feed_reports ADD COLUMN snapshot jsonb;

ALTER TABLE feed_reports ADD CONSTRAINT feed_report_snapshot CHECK (snapshot IS NULL OR (
    jsonb_typeof(snapshot) = 'object'
    AND snapshot ?& ARRAY['text', 'caption']
    AND (snapshot - 'text' - 'caption') = '{}'::jsonb
    AND jsonb_typeof(snapshot->'text') IN ('string', 'null')
    AND jsonb_typeof(snapshot->'caption') IN ('string', 'null')
));

CREATE INDEX feed_reports_time_idx ON feed_reports (reported_at DESC, id DESC);

CREATE TABLE feed_entry_report_decisions (
    report_id uuid PRIMARY KEY REFERENCES feed_reports (id),
    action text NOT NULL CHECK (action IN ('hide', 'reject', 'close')),
    basis text NOT NULL CHECK (char_length(btrim(basis)) BETWEEN 1 AND 500),
    decided_by uuid NOT NULL,
    decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE hidden_feed_entries (
    entry_kind text NOT NULL CHECK (entry_kind IN ('post', 'trip', 'progress')),
    entry_id uuid NOT NULL,
    hidden_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (entry_kind, entry_id)
);

GRANT SELECT, INSERT ON feed_entry_report_decisions, hidden_feed_entries TO tropio_social_runtime;
