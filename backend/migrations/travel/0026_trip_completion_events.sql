ALTER TABLE trip_completions
    ADD COLUMN source_scope text NOT NULL DEFAULT 'unknown'
        CHECK (source_scope IN ('unknown', 'closed', 'published')),
    ADD COLUMN source_publication_id uuid,
    ADD CHECK ((source_scope = 'published') = (source_publication_id IS NOT NULL)),
    ADD FOREIGN KEY (trip_id, source_publication_id) REFERENCES trip_versions (trip_id, publication_id);

CREATE TABLE completion_outbox_events (
    event_id uuid PRIMARY KEY,
    aggregate_id uuid NOT NULL REFERENCES trip_completions (id),
    aggregate_version bigint NOT NULL CHECK (aggregate_version = 1),
    event_type text NOT NULL CHECK (event_type = 'trip.completion.confirmed'),
    event_version integer NOT NULL DEFAULT 1 CHECK (event_version = 1),
    correlation_id uuid NOT NULL,
    occurred_at timestamptz(3) NOT NULL,
    envelope bytea NOT NULL CHECK (octet_length(envelope) BETWEEN 1 AND 65536),
    published_at timestamptz,
    attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    expired_at timestamptz,
    delivery_error text CHECK (delivery_error = 'retention_expired'),
    CHECK ((expired_at IS NULL) = (delivery_error IS NULL)),
    CHECK (expired_at IS NULL OR published_at IS NULL),
    UNIQUE (aggregate_id, aggregate_version)
);

CREATE INDEX completion_outbox_delivery_due_idx ON completion_outbox_events (next_attempt_at, aggregate_id, aggregate_version)
    WHERE published_at IS NULL AND expired_at IS NULL;

REVOKE UPDATE, DELETE ON completion_outbox_events FROM tropio_travel_runtime;
GRANT UPDATE (published_at, attempt_count, next_attempt_at) ON completion_outbox_events TO tropio_travel_runtime;

CREATE FUNCTION prune_completion_outbox(OUT expired integer, OUT removed integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, travel, pg_temp
AS $$
BEGIN
    UPDATE travel.completion_outbox_events
    SET expired_at = now(), delivery_error = 'retention_expired'
    WHERE published_at IS NULL AND expired_at IS NULL AND occurred_at <= now() - interval '37 days';
    GET DIAGNOSTICS expired = ROW_COUNT;

    DELETE FROM travel.completion_outbox_events
    WHERE (published_at IS NOT NULL AND occurred_at <= now() - interval '37 days')
        OR expired_at <= now() - interval '37 days';
    GET DIAGNOSTICS removed = ROW_COUNT;
END;
$$;
