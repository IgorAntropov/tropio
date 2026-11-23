ALTER TABLE outbox_events
    ADD COLUMN expired_at timestamptz,
    ADD COLUMN delivery_error text CHECK (delivery_error = 'retention_expired'),
    ADD CHECK ((expired_at IS NULL) = (delivery_error IS NULL)),
    ADD CHECK (expired_at IS NULL OR published_at IS NULL);

CREATE INDEX outbox_delivery_due_idx ON outbox_events (next_attempt_at, aggregate_id, aggregate_version)
    WHERE published_at IS NULL AND expired_at IS NULL;

CREATE FUNCTION prune_outbox(OUT expired integer, OUT removed integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, travel, pg_temp
AS $$
BEGIN
    UPDATE travel.outbox_events
    SET expired_at = now(), delivery_error = 'retention_expired'
    WHERE published_at IS NULL AND expired_at IS NULL AND occurred_at <= now() - interval '37 days';
    GET DIAGNOSTICS expired = ROW_COUNT;

    DELETE FROM travel.outbox_events
    WHERE (published_at IS NOT NULL AND occurred_at <= now() - interval '37 days')
        OR expired_at <= now() - interval '37 days';
    GET DIAGNOSTICS removed = ROW_COUNT;
END;
$$;
