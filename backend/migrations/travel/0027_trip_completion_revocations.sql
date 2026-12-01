CREATE TABLE trip_completion_revocations (
    completion_id uuid PRIMARY KEY REFERENCES trip_completions (id),
    actor_user_id uuid NOT NULL,
    reason_code text NOT NULL CHECK (reason_code IN ('incorrect_confirmation', 'invalid_eligibility')),
    revoked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    audit_event_id uuid NOT NULL UNIQUE REFERENCES trip_audit_events (id)
);

REVOKE UPDATE, DELETE ON trip_completion_revocations FROM tropio_travel_runtime;

CREATE VIEW active_trip_completions WITH (security_invoker = true) AS
SELECT completion.id, completion.trip_id, completion.participant_id, completion.participant_entry_id,
       completion.organizer_id, completion.confirmed_at, completion.source_scope, completion.source_publication_id
FROM trip_completions completion
WHERE NOT EXISTS (
    SELECT FROM trip_completion_revocations revocation WHERE revocation.completion_id = completion.id
);

REVOKE INSERT, UPDATE, DELETE ON active_trip_completions FROM tropio_travel_runtime;
