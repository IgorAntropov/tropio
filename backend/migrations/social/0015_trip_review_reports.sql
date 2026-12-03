ALTER TABLE trip_reviews ADD COLUMN text_hidden_at timestamptz;

CREATE TABLE trip_review_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id uuid NOT NULL REFERENCES trip_reviews (id),
    reporter_id uuid NOT NULL,
    snapshot_text text NOT NULL CHECK (char_length(btrim(snapshot_text)) BETWEEN 1 AND 2000),
    reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
    reported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (review_id, reporter_id)
);

CREATE INDEX trip_review_reports_time_idx ON trip_review_reports (reported_at DESC, id DESC);

CREATE TABLE trip_review_report_decisions (
    report_id uuid PRIMARY KEY REFERENCES trip_review_reports (id),
    action text NOT NULL CHECK (action IN ('hide', 'reject', 'close')),
    basis text NOT NULL CHECK (char_length(btrim(basis)) BETWEEN 1 AND 500),
    decided_by uuid NOT NULL,
    decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

GRANT SELECT, INSERT ON trip_review_reports, trip_review_report_decisions TO tropio_social_runtime;
GRANT UPDATE (text_hidden_at) ON trip_reviews TO tropio_social_runtime;
