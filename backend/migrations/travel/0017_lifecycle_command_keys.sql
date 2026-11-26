ALTER TABLE travel.trip_audit_events ADD COLUMN command_key uuid;

CREATE UNIQUE INDEX trip_lifecycle_command_uidx
    ON travel.trip_audit_events (trip_id, actor_user_id, action, command_key)
    WHERE command_key IS NOT NULL;
