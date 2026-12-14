CREATE TABLE poi_save_total_snapshots (
    poi_id uuid PRIMARY KEY,
    public_epoch uuid NOT NULL,
    saved_count bigint NOT NULL CHECK (saved_count BETWEEN 0 AND 9007199254740991)
);

GRANT SELECT, INSERT, DELETE ON poi_save_total_snapshots TO tropio_social_runtime;
