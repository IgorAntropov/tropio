ALTER TABLE trip_audit_events ADD UNIQUE (trip_id, id);

CREATE TABLE trip_chat_roster_snapshots (
    trip_id uuid PRIMARY KEY,
    audit_event_id uuid NOT NULL,
    organizer_user_id uuid NOT NULL,
    FOREIGN KEY (trip_id, audit_event_id) REFERENCES trip_audit_events (trip_id, id)
);

CREATE TABLE trip_chat_roster_members (
    trip_id uuid NOT NULL REFERENCES trip_chat_roster_snapshots (trip_id),
    user_id uuid NOT NULL,
    participant_entry_id uuid NOT NULL,
    PRIMARY KEY (trip_id, user_id),
    FOREIGN KEY (participant_entry_id, trip_id, user_id) REFERENCES trip_participants (id, trip_id, user_id)
);

REVOKE UPDATE, DELETE ON trip_chat_roster_snapshots, trip_chat_roster_members FROM tropio_travel_runtime;
