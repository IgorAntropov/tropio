CREATE TABLE route_draft_copies (
    operation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_user_id uuid NOT NULL,
    source_route_id uuid NOT NULL REFERENCES routes (id),
    idempotency_key uuid NOT NULL,
    request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
    source_trip_revision_id uuid NOT NULL,
    source_route_revision_id uuid NOT NULL,
    include_photos boolean NOT NULL,
    trip_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    day_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    route_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    result jsonb CHECK (jsonb_typeof(result) = 'object'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (source_route_id, actor_user_id, idempotency_key)
);

REVOKE ALL ON route_draft_copies FROM tropio_travel_runtime;
GRANT SELECT, INSERT ON route_draft_copies TO tropio_travel_runtime;
GRANT UPDATE (result) ON route_draft_copies TO tropio_travel_runtime;
