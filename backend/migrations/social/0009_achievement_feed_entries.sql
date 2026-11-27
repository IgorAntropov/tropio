CREATE TABLE achievement_feed_entries (
    id uuid PRIMARY KEY,
    participant_id uuid NOT NULL,
    code text NOT NULL CHECK (btrim(code) <> ''),
    published_at timestamptz NOT NULL,
    source_ids uuid[] NOT NULL,
    UNIQUE (participant_id, code)
);

GRANT SELECT, INSERT ON achievement_feed_entries TO tropio_social_runtime;
