CREATE TABLE trip_chat_publication_facts (
    publication_id uuid PRIMARY KEY,
    trip_id uuid NOT NULL,
    next_attempt_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    acknowledged_at timestamptz,
    FOREIGN KEY (trip_id, publication_id) REFERENCES trip_versions (trip_id, publication_id)
);

CREATE INDEX trip_chat_publication_facts_due_idx ON trip_chat_publication_facts (next_attempt_at, publication_id)
    WHERE acknowledged_at IS NULL;

REVOKE UPDATE, DELETE ON trip_chat_publication_facts FROM tropio_travel_runtime;
GRANT UPDATE (next_attempt_at, acknowledged_at) ON trip_chat_publication_facts TO tropio_travel_runtime;

INSERT INTO trip_chat_publication_facts (trip_id, publication_id)
SELECT id, publication_id FROM trips
WHERE lifecycle IN ('planned', 'in_progress') AND visibility = 'public' AND publication_id IS NOT NULL AND archived_at IS NULL
UNION ALL
SELECT trips.id, latest.publication_id
FROM trips
JOIN trip_chat_roster_snapshots roster ON roster.trip_id = trips.id
CROSS JOIN LATERAL (
    SELECT publication_id FROM trip_versions
    WHERE trip_id = trips.id ORDER BY trip_version DESC LIMIT 1
) latest
WHERE trips.lifecycle IN ('completed', 'cancelled');
