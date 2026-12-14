CREATE TABLE poi_activity_preferences (
    recipient_user_id uuid PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT true,
    enabled_since timestamptz NOT NULL DEFAULT '-infinity'
);

CREATE TABLE poi_notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_user_id uuid NOT NULL,
    poi_id uuid NOT NULL,
    public_epoch uuid NOT NULL,
    kind text NOT NULL,
    comment_id uuid,
    position_revision_id uuid,
    activity_day date,
    created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', clock_timestamp()),
    read_at timestamptz,
    CHECK (
        (kind = 'poi_comment' AND comment_id IS NOT NULL AND position_revision_id IS NOT NULL AND activity_day IS NULL)
        OR (kind IN ('poi_likes', 'poi_trip_additions') AND activity_day IS NOT NULL AND comment_id IS NULL AND position_revision_id IS NULL)
    ),
    CHECK (read_at IS NULL OR read_at >= created_at)
);

CREATE UNIQUE INDEX poi_notifications_comment_idx ON poi_notifications (recipient_user_id, comment_id) WHERE comment_id IS NOT NULL;
CREATE UNIQUE INDEX poi_notifications_digest_idx ON poi_notifications (recipient_user_id, poi_id, kind, activity_day) WHERE activity_day IS NOT NULL;
CREATE INDEX poi_notifications_recipient_idx ON poi_notifications (recipient_user_id, created_at DESC, id DESC);

GRANT SELECT, INSERT ON poi_activity_preferences TO tropio_notification_runtime;
GRANT UPDATE (enabled, enabled_since) ON poi_activity_preferences TO tropio_notification_runtime;
GRANT SELECT, INSERT ON poi_notifications TO tropio_notification_runtime;
GRANT UPDATE (read_at) ON poi_notifications TO tropio_notification_runtime;
