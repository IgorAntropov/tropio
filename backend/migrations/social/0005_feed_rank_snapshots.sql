CREATE TABLE feed_rank_snapshots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    viewer_id uuid NOT NULL,
    as_of timestamptz NOT NULL,
    expires_at timestamptz NOT NULL DEFAULT (statement_timestamp() + interval '45 minutes'),
    refs jsonb NOT NULL CHECK (jsonb_typeof(refs) = 'array')
);

CREATE INDEX feed_rank_snapshots_expiry_idx ON feed_rank_snapshots (expires_at);

GRANT SELECT, INSERT, DELETE ON feed_rank_snapshots TO tropio_social_runtime;
