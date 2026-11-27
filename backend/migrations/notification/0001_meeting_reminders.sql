CREATE TABLE notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_user_id uuid NOT NULL,
    kind text NOT NULL DEFAULT 'trip_meeting_reminder' CHECK (kind = 'trip_meeting_reminder'),
    trip_id uuid NOT NULL,
    participant_entry_id uuid NOT NULL,
    meeting_at timestamptz NOT NULL,
    lead_hours smallint NOT NULL CHECK (lead_hours IN (24, 5, 1)),
    created_at timestamptz NOT NULL,
    read_at timestamptz,
    UNIQUE (recipient_user_id, trip_id, meeting_at, lead_hours),
    CHECK (read_at >= created_at)
);

CREATE INDEX notifications_recipient_order_idx ON notifications (recipient_user_id, created_at DESC, id DESC);

GRANT SELECT, INSERT ON notifications TO tropio_notification_runtime;
GRANT UPDATE (read_at) ON notifications TO tropio_notification_runtime;
