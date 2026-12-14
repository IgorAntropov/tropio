CREATE TABLE poi_saves (
    user_id uuid NOT NULL,
    poi_id uuid NOT NULL,
    saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (user_id, poi_id)
);

CREATE INDEX poi_saves_page_idx ON poi_saves (user_id, saved_at DESC, poi_id DESC);

GRANT SELECT, INSERT, DELETE ON poi_saves TO tropio_social_runtime;
