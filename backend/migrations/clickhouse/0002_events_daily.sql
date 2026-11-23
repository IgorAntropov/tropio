CREATE VIEW IF NOT EXISTS events_daily AS
SELECT
    toDate(occurred_at) AS day,
    event_type,
    uniqExact(event_id) AS metric
FROM events_raw
WHERE toDate(occurred_at) BETWEEN toDate(now('UTC')) - 29 AND toDate(now('UTC'))
GROUP BY day, event_type;
