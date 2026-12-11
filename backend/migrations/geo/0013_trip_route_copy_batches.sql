CREATE TABLE trip_route_copy_batches (
    operation_id uuid PRIMARY KEY,
    actor_user_id uuid NOT NULL,
    source_trip_id uuid NOT NULL,
    target_trip_id uuid NOT NULL UNIQUE,
    request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    source_heads jsonb NOT NULL CHECK (jsonb_typeof(source_heads) = 'array'),
    result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (source_trip_id <> target_trip_id)
);

GRANT SELECT, INSERT ON trip_route_copy_batches TO tropio_geo_runtime;
REVOKE UPDATE, DELETE ON trip_route_copy_batches FROM tropio_geo_runtime;
