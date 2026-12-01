CREATE TABLE trip_completion_facts (
    completion_id uuid PRIMARY KEY,
    trip_id uuid NOT NULL,
    participant_id uuid NOT NULL,
    organizer_id uuid NOT NULL,
    fact_version integer NOT NULL CHECK (fact_version IN (1, 2)),
    confirmed_at timestamptz NOT NULL,
    source_scope text NOT NULL CHECK (source_scope IN ('unknown', 'closed', 'published')),
    source_publication_id uuid,
    CHECK ((source_scope = 'published') = (source_publication_id IS NOT NULL)),
    UNIQUE (trip_id, participant_id)
);

CREATE INDEX trip_completion_facts_active_participant_idx
    ON trip_completion_facts (participant_id) WHERE fact_version = 1;
CREATE INDEX trip_completion_facts_active_organizer_idx
    ON trip_completion_facts (organizer_id, trip_id) WHERE fact_version = 1 AND participant_id <> organizer_id;

CREATE TABLE trip_completion_progress (
    user_id uuid PRIMARY KEY,
    travel_count integer NOT NULL CHECK (travel_count >= 0),
    organizing_count integer NOT NULL CHECK (organizing_count >= 0)
);

CREATE TABLE trip_completion_inbox (
    event_id uuid PRIMARY KEY,
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    processed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE trip_completion_conflicts (
    partition integer NOT NULL CHECK (partition >= 0),
    message_offset bigint NOT NULL CHECK (message_offset >= 0),
    reason text NOT NULL CHECK (reason ~ '^[a-z][a-z0-9_]{0,80}$'),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (partition, message_offset)
);

GRANT SELECT, INSERT ON trip_completion_facts, trip_completion_progress, trip_completion_inbox, trip_completion_conflicts TO tropio_social_runtime;
GRANT UPDATE (fact_version) ON trip_completion_facts TO tropio_social_runtime;
GRANT UPDATE (travel_count, organizing_count) ON trip_completion_progress TO tropio_social_runtime;
