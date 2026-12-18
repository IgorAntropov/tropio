ALTER TABLE notifications
    ADD COLUMN departure_new_start_date date,
    ADD COLUMN departure_new_end_date date,
    DROP CONSTRAINT notifications_kind_shape,
    ADD CONSTRAINT notifications_kind_shape CHECK (
        (kind = 'trip_meeting_reminder' AND application_id IS NULL AND invitation_id IS NULL AND organizer_user_id IS NULL
            AND participant_entry_id IS NOT NULL AND meeting_at IS NOT NULL AND lead_hours IS NOT NULL)
        OR (kind IN ('trip_application_created', 'trip_application_declined') AND application_id IS NOT NULL
            AND invitation_id IS NULL AND organizer_user_id IS NULL AND participant_entry_id IS NULL AND meeting_at IS NULL AND lead_hours IS NULL)
        OR (kind IN ('trip_participant_confirmed', 'trip_participant_removed') AND application_id IS NULL
            AND invitation_id IS NULL AND organizer_user_id IS NULL AND participant_entry_id IS NOT NULL AND meeting_at IS NULL AND lead_hours IS NULL)
        OR (kind = 'trip_friend_invitation' AND invitation_id IS NOT NULL AND organizer_user_id IS NOT NULL
            AND application_id IS NULL AND participant_entry_id IS NULL AND meeting_at IS NULL AND lead_hours IS NULL)
        OR (kind IN ('trip_departure_cancelled', 'trip_departure_rescheduled') AND application_id IS NULL AND invitation_id IS NULL
            AND organizer_user_id IS NULL AND participant_entry_id IS NULL AND meeting_at IS NULL AND lead_hours IS NULL)
    ),
    DROP CONSTRAINT notifications_departure_change_shape,
    ADD CONSTRAINT notifications_departure_change_shape CHECK (
        (kind IN ('trip_departure_cancelled', 'trip_departure_rescheduled') AND departure_change_id IS NOT NULL AND departure_title IS NOT NULL
            AND departure_start_date IS NOT NULL AND departure_end_date IS NOT NULL AND departure_start_date <= departure_end_date)
        OR (kind NOT IN ('trip_departure_cancelled', 'trip_departure_rescheduled') AND departure_change_id IS NULL
            AND departure_title IS NULL AND departure_start_date IS NULL AND departure_end_date IS NULL AND departure_explanation IS NULL)
    ),
    ADD CONSTRAINT notifications_departure_new_dates_shape CHECK (
        (kind = 'trip_departure_rescheduled' AND departure_new_start_date IS NOT NULL AND departure_new_end_date IS NOT NULL
            AND departure_new_start_date <> departure_start_date
            AND departure_new_end_date - departure_new_start_date = departure_end_date - departure_start_date)
        OR (kind <> 'trip_departure_rescheduled' AND departure_new_start_date IS NULL AND departure_new_end_date IS NULL)
    );

CREATE UNIQUE INDEX notifications_departure_reschedule_unique
    ON notifications (recipient_user_id, departure_change_id) WHERE kind = 'trip_departure_rescheduled';
