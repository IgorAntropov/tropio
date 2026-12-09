CREATE TABLE geo.trip_poi_hides (
    trip_id uuid NOT NULL,
    poi_id uuid NOT NULL REFERENCES geo.pois (id),
    PRIMARY KEY (trip_id, poi_id)
);

CREATE TABLE geo.poi_replacement_commands (
    id uuid PRIMARY KEY,
    trip_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    source_poi_id uuid NOT NULL REFERENCES geo.pois (id),
    target_poi_id uuid NOT NULL REFERENCES geo.pois (id),
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    undo_of uuid UNIQUE REFERENCES geo.poi_replacement_commands (id),
    history jsonb CHECK (jsonb_typeof(history) = 'object'),
    result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (trip_id, actor_id, idempotency_key),
    CHECK (source_poi_id <> target_poi_id),
    CHECK ((undo_of IS NULL) = (history IS NOT NULL))
);

REVOKE UPDATE ON geo.trip_poi_hides FROM tropio_geo_runtime;
REVOKE UPDATE, DELETE ON geo.poi_replacement_commands FROM tropio_geo_runtime;
