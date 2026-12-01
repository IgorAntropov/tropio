CREATE TABLE trip_participant_removal_facts (
    participant_entry_id uuid PRIMARY KEY REFERENCES trip_participants (id) ON DELETE CASCADE,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX trip_participant_removal_facts_work_idx ON trip_participant_removal_facts (occurred_at, participant_entry_id);

GRANT SELECT, INSERT, DELETE ON trip_participant_removal_facts TO tropio_travel_runtime;
REVOKE UPDATE ON trip_participant_removal_facts FROM tropio_travel_runtime;
