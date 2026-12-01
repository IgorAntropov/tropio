CREATE TABLE completion_feed_entries (
    id uuid PRIMARY KEY,
    participant_id uuid NOT NULL,
    completed integer NOT NULL CHECK (completed > 0),
    published_at timestamptz NOT NULL,
    source_ids uuid[] NOT NULL CHECK (cardinality(source_ids) > 0),
    UNIQUE (participant_id, completed)
);

GRANT SELECT, INSERT ON completion_feed_entries TO tropio_social_runtime;
