ALTER TABLE notifications
    DROP CONSTRAINT notifications_kind_check,
    ALTER COLUMN participant_entry_id DROP NOT NULL,
    ALTER COLUMN meeting_at DROP NOT NULL,
    ALTER COLUMN lead_hours DROP NOT NULL,
    ADD COLUMN application_id uuid,
    ADD CONSTRAINT notifications_kind_shape CHECK (
        (kind = 'trip_meeting_reminder' AND application_id IS NULL
            AND participant_entry_id IS NOT NULL AND meeting_at IS NOT NULL AND lead_hours IS NOT NULL)
        OR (kind = 'trip_application_created' AND application_id IS NOT NULL
            AND participant_entry_id IS NULL AND meeting_at IS NULL AND lead_hours IS NULL)
    ),
    ADD CONSTRAINT notifications_application_unique UNIQUE (recipient_user_id, application_id);
