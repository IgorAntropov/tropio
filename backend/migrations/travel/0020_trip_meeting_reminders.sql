CREATE INDEX trip_versions_meeting_idx ON trip_versions (meeting_at, trip_id) WHERE meeting_at IS NOT NULL;

CREATE INDEX trip_audit_events_unpublished_idx ON trip_audit_events (trip_id, occurred_at DESC) WHERE action = 'trip.unpublished';
