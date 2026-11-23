CREATE TABLE IF NOT EXISTS events_raw
(
    event_id UUID,
    event_type LowCardinality(String),
    event_version UInt16,
    occurred_at DateTime64(3, 'UTC'),
    received_at DateTime64(3, 'UTC'),
    source LowCardinality(String)
)
ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMMDD(occurred_at)
ORDER BY (toDate(occurred_at), event_type, event_id)
TTL toDateTime(toDate(occurred_at), 'UTC') + INTERVAL 30 DAY DELETE;
