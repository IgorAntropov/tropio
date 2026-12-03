CREATE TABLE trip_review_replies (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id uuid NOT NULL REFERENCES trip_reviews (id),
    author_id uuid NOT NULL,
    role text NOT NULL CHECK (role IN ('organizer', 'author')),
    reply_text text NOT NULL CHECK (char_length(btrim(reply_text)) BETWEEN 1 AND 500 AND char_length(reply_text) <= 500),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    hidden_at timestamptz CHECK (hidden_at >= created_at),
    client_request_id uuid NOT NULL,
    UNIQUE (id, review_id),
    UNIQUE (review_id, author_id, client_request_id)
);

CREATE INDEX trip_review_replies_visible_idx
    ON trip_review_replies (review_id, created_at, id) WHERE hidden_at IS NULL;

CREATE INDEX trip_review_replies_organizer_idx
    ON trip_review_replies (review_id) WHERE role = 'organizer';

CREATE TABLE trip_review_useful (
    review_id uuid NOT NULL REFERENCES trip_reviews (id),
    viewer_id uuid NOT NULL,
    PRIMARY KEY (review_id, viewer_id)
);

ALTER TABLE trip_review_reports
    DROP CONSTRAINT trip_review_reports_review_id_reporter_id_key,
    ADD COLUMN reply_id uuid,
    ADD FOREIGN KEY (reply_id, review_id) REFERENCES trip_review_replies (id, review_id);

CREATE UNIQUE INDEX trip_review_reports_review_reporter_idx
    ON trip_review_reports (review_id, reporter_id) WHERE reply_id IS NULL;

CREATE UNIQUE INDEX trip_review_reports_reply_reporter_idx
    ON trip_review_reports (reply_id, reporter_id) WHERE reply_id IS NOT NULL;

GRANT SELECT, INSERT ON trip_review_replies TO tropio_social_runtime;
GRANT UPDATE (hidden_at) ON trip_review_replies TO tropio_social_runtime;
GRANT SELECT, INSERT, DELETE ON trip_review_useful TO tropio_social_runtime;
