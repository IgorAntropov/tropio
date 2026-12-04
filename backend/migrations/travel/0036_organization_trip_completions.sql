ALTER TABLE trip_completions
    ALTER COLUMN organizer_id DROP NOT NULL,
    ADD COLUMN organization_id uuid,
    ADD CONSTRAINT trip_completions_owner_check CHECK (num_nonnulls(organizer_id, organization_id) = 1);

CREATE OR REPLACE VIEW active_trip_completions WITH (security_invoker = true) AS
SELECT completion.id, completion.trip_id, completion.participant_id, completion.participant_entry_id,
       completion.organizer_id, completion.confirmed_at, completion.source_scope, completion.source_publication_id,
       completion.organization_id
FROM trip_completions completion
WHERE NOT EXISTS (
    SELECT FROM trip_completion_revocations revocation WHERE revocation.completion_id = completion.id
);

ALTER TABLE completion_outbox_events
    DROP CONSTRAINT completion_outbox_events_event_version_check,
    ADD CONSTRAINT completion_outbox_events_event_version_check CHECK (event_version IN (1, 2));
