CREATE TABLE trip_reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id uuid NOT NULL,
    author_id uuid NOT NULL,
    stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
    review_text text NOT NULL CHECK (char_length(review_text) <= 2000),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (trip_id, author_id),
    CHECK (updated_at >= created_at)
);

CREATE INDEX trip_reviews_created_idx ON trip_reviews (trip_id, created_at DESC, id DESC);

CREATE TABLE trip_review_rating_changes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id uuid NOT NULL REFERENCES trip_reviews (id),
    previous_stars smallint NOT NULL CHECK (previous_stars BETWEEN 1 AND 5),
    stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (stars <> previous_stars)
);

CREATE INDEX trip_review_rating_changes_review_idx ON trip_review_rating_changes (review_id, changed_at);

GRANT SELECT, INSERT ON trip_reviews, trip_review_rating_changes TO tropio_social_runtime;
GRANT UPDATE (stars, review_text, updated_at) ON trip_reviews TO tropio_social_runtime;
