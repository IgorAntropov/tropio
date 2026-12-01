ALTER TABLE trip_completion_revocations
    ADD COLUMN command_key uuid,
    ADD UNIQUE (actor_user_id, command_key);

ALTER TABLE completion_outbox_events
    DROP CONSTRAINT completion_outbox_events_aggregate_version_check,
    DROP CONSTRAINT completion_outbox_events_event_type_check,
    ADD CONSTRAINT completion_outbox_events_transition_check CHECK (
        (event_type = 'trip.completion.confirmed' AND aggregate_version = 1)
        OR (event_type = 'trip.completion.revoked' AND aggregate_version = 2)
    );
