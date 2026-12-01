CREATE TABLE trip_participant_confirmation_facts (
    participant_entry_id uuid PRIMARY KEY REFERENCES trip_participants (id) ON DELETE CASCADE,
    recipient_user_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX trip_participant_confirmation_facts_work_idx
    ON trip_participant_confirmation_facts (occurred_at, participant_entry_id);

GRANT SELECT, INSERT, DELETE ON trip_participant_confirmation_facts TO tropio_travel_runtime;
REVOKE UPDATE ON trip_participant_confirmation_facts FROM tropio_travel_runtime;
