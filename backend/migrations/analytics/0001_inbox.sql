CREATE TABLE inbox (
    event_id uuid PRIMARY KEY,
    event_type text NOT NULL,
    event_version smallint NOT NULL CHECK (event_version = 1),
    occurred_at timestamptz(3) NOT NULL,
    received_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
    source text NOT NULL,
    fingerprint bytea NOT NULL CHECK (octet_length(fingerprint) = 32),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'exported', 'expired')),
    CHECK ((source = 'travel' AND event_type IN ('trip.published', 'trip.unpublished'))
        OR (source = 'geo' AND event_type = 'route.track.split'))
);

CREATE INDEX inbox_pending_idx ON inbox (received_at, event_id) WHERE status = 'pending';
CREATE INDEX inbox_history_idx ON inbox (received_at) WHERE status <> 'pending';

CREATE TABLE quarantine (
    consumer_group text NOT NULL,
    topic text NOT NULL,
    partition integer NOT NULL CHECK (partition >= 0),
    message_offset bigint NOT NULL CHECK (message_offset >= 0),
    reason text NOT NULL,
    fingerprint bytea NOT NULL CHECK (octet_length(fingerprint) = 32),
    received_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (consumer_group, topic, partition, message_offset)
);

CREATE INDEX quarantine_history_idx ON quarantine (received_at);
GRANT SELECT, INSERT, DELETE ON inbox, quarantine TO tropio_analytics_runtime;
GRANT UPDATE (status) ON inbox TO tropio_analytics_runtime;
