ALTER TABLE notifications
    DROP CONSTRAINT notifications_kind_shape,
    ADD CONSTRAINT notifications_kind_shape CHECK (
        (kind = 'trip_meeting_reminder' AND application_id IS NULL
            AND participant_entry_id IS NOT NULL AND meeting_at IS NOT NULL AND lead_hours IS NOT NULL)
        OR (kind IN ('trip_application_created', 'trip_application_declined') AND application_id IS NOT NULL
            AND participant_entry_id IS NULL AND meeting_at IS NULL AND lead_hours IS NULL)
        OR (kind = 'trip_participant_confirmed' AND application_id IS NULL
            AND participant_entry_id IS NOT NULL AND meeting_at IS NULL AND lead_hours IS NULL)
    );
