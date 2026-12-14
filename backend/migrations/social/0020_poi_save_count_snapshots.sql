CREATE TABLE poi_save_count_refresh (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    snapshot_day date NOT NULL
);

CREATE TABLE poi_save_count_snapshots (
    poi_id uuid PRIMARY KEY,
    public_epoch bigint NOT NULL CHECK (public_epoch > 0),
    saved_count_floor smallint NOT NULL CHECK (saved_count_floor IN (10, 25, 50, 100, 250, 500, 1000))
);

CREATE INDEX poi_saves_poi_idx ON poi_saves (poi_id);

GRANT SELECT, INSERT, UPDATE ON poi_save_count_refresh TO tropio_social_runtime;
GRANT SELECT, INSERT, DELETE ON poi_save_count_snapshots TO tropio_social_runtime;
