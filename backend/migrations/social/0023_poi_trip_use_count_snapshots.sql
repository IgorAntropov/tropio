CREATE TABLE poi_trip_use_count_refresh (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    snapshot_day date NOT NULL
);

CREATE TABLE poi_trip_use_count_snapshots (
    poi_id uuid PRIMARY KEY,
    public_epoch uuid NOT NULL,
    trip_use_count_floor smallint NOT NULL CHECK (trip_use_count_floor IN (10, 25, 50, 100, 250, 500, 1000))
);

GRANT SELECT, INSERT, UPDATE ON poi_trip_use_count_refresh TO tropio_social_runtime;
GRANT SELECT, INSERT, DELETE ON poi_trip_use_count_snapshots TO tropio_social_runtime;
