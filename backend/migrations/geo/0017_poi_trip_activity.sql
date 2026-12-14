CREATE FUNCTION poi_publication_epoch(target_poi uuid, head_version bigint) RETURNS uuid
    LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
    SELECT initial.id
    FROM geo.poi_revisions initial
    WHERE initial.poi_id = target_poi AND initial.version = COALESCE((
        SELECT previous.version + 1
        FROM geo.poi_revisions previous
        WHERE previous.poi_id = target_poi AND previous.version < head_version
          AND (previous.deleted_at IS NULL AND previous.visibility = 'global' AND previous.moderation_status = 'approved'
               AND previous.approved_position_revision_id = previous.position_revision_id) IS NOT TRUE
        ORDER BY previous.version DESC LIMIT 1
    ), 1);
$$;

CREATE TABLE poi_trip_activity_facts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    poi_id uuid NOT NULL REFERENCES pois (id),
    public_epoch uuid NOT NULL,
    recipient_id uuid NOT NULL,
    trip_id uuid NOT NULL,
    link_created_at timestamptz NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX poi_trip_activity_pending_idx ON poi_trip_activity_facts (next_attempt_at, occurred_at, id);

CREATE FUNCTION record_poi_trip_activity() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    recipient uuid;
    epoch uuid;
BEGIN
    PERFORM id FROM geo.pois WHERE id = NEW.poi_id FOR SHARE;
    SELECT p.author_user_id, geo.poi_publication_epoch(p.id, r.version) INTO recipient, epoch
    FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
    WHERE p.id = NEW.poi_id AND p.author_user_id <> NEW.added_by_user_id
      AND r.deleted_at IS NULL AND r.visibility = 'global' AND r.moderation_status = 'approved'
      AND r.approved_position_revision_id = r.position_revision_id;

    IF epoch IS NOT NULL THEN
        INSERT INTO geo.poi_trip_activity_facts (poi_id, public_epoch, recipient_id, trip_id, link_created_at)
        VALUES (NEW.poi_id, epoch, recipient, NEW.trip_id, NEW.created_at);
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trip_pois_record_activity
    AFTER INSERT ON trip_pois
    FOR EACH ROW EXECUTE FUNCTION record_poi_trip_activity();

REVOKE EXECUTE ON FUNCTION poi_publication_epoch(uuid, bigint), record_poi_trip_activity() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION poi_publication_epoch(uuid, bigint) TO tropio_geo_runtime;
REVOKE UPDATE ON poi_trip_activity_facts FROM tropio_geo_runtime;
GRANT UPDATE (next_attempt_at) ON poi_trip_activity_facts TO tropio_geo_runtime;
