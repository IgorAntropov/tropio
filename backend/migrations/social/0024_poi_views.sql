CREATE TABLE poi_view_key_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    salt uuid NOT NULL DEFAULT gen_random_uuid()
);

INSERT INTO poi_view_key_settings DEFAULT VALUES;

CREATE TABLE poi_view_days (
    view_day date NOT NULL,
    poi_id uuid NOT NULL,
    viewer_key bytea NOT NULL CHECK (octet_length(viewer_key) = 32),
    PRIMARY KEY (view_day, poi_id, viewer_key)
);

CREATE TABLE poi_view_totals (
    poi_id uuid PRIMARY KEY,
    views bigint NOT NULL CHECK (views BETWEEN 1 AND 9007199254740991)
);

GRANT SELECT ON poi_view_key_settings TO tropio_social_runtime;
GRANT SELECT, INSERT, DELETE ON poi_view_days TO tropio_social_runtime;
GRANT SELECT, INSERT, UPDATE (views) ON poi_view_totals TO tropio_social_runtime;
