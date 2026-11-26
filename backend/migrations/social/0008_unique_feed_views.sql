ALTER TABLE social.feed_entry_views RENAME TO feed_entry_views_daily_legacy;
REVOKE INSERT ON social.feed_entry_views_daily_legacy FROM tropio_social_runtime;

CREATE TABLE social.feed_entry_unique_views (
    entry_kind text NOT NULL CHECK (entry_kind IN ('trip', 'post', 'progress')),
    entry_id uuid NOT NULL,
    viewer_key text NOT NULL CHECK (viewer_key ~ '^[0-9a-f]{64}$'),
    first_viewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (entry_kind, entry_id, viewer_key)
);

GRANT SELECT, INSERT ON social.feed_entry_unique_views TO tropio_social_runtime;
