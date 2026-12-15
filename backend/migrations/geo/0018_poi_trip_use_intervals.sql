LOCK TABLE geo.pois, geo.poi_revisions, geo.trip_pois, geo.trip_poi_hides IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE poi_integrity_watermark (
    singleton boolean PRIMARY KEY CHECK (singleton),
    confirmed_through timestamptz NOT NULL,
    retained_from timestamptz NOT NULL DEFAULT '-infinity'
);

INSERT INTO poi_integrity_watermark (singleton, confirmed_through) VALUES (true, '-infinity');

CREATE TABLE poi_trip_visibility_intervals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id uuid NOT NULL,
    poi_id uuid NOT NULL REFERENCES pois (id),
    added_by_user_id uuid NOT NULL,
    visible_from timestamptz NOT NULL,
    visible_until timestamptz,
    opened_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
    CHECK (visible_until > visible_from)
);

CREATE UNIQUE INDEX poi_trip_visibility_open_idx
    ON poi_trip_visibility_intervals (trip_id, poi_id) WHERE visible_until IS NULL;
CREATE INDEX poi_trip_visibility_scan_idx
    ON poi_trip_visibility_intervals (poi_id, added_by_user_id, id)
    INCLUDE (trip_id, visible_from, visible_until);
CREATE INDEX poi_trip_visibility_trip_idx
    ON poi_trip_visibility_intervals (trip_id, poi_id, visible_until) WHERE visible_until IS NOT NULL;

CREATE TABLE poi_public_periods (
    poi_id uuid NOT NULL,
    public_epoch uuid NOT NULL,
    public_from timestamptz NOT NULL,
    public_until timestamptz,
    PRIMARY KEY (poi_id, public_epoch),
    FOREIGN KEY (poi_id, public_epoch) REFERENCES poi_revisions (poi_id, id),
    CHECK (public_until > public_from)
);

CREATE UNIQUE INDEX poi_public_periods_open_idx ON poi_public_periods (poi_id) WHERE public_until IS NULL;

CREATE INDEX poi_trip_visibility_intervals_expiry_idx
    ON poi_trip_visibility_intervals (visible_until, id) WHERE visible_until IS NOT NULL;

INSERT INTO poi_trip_visibility_intervals (trip_id, poi_id, added_by_user_id, visible_from)
SELECT link.trip_id, link.poi_id, link.added_by_user_id, '-infinity'
FROM geo.trip_pois link
WHERE NOT EXISTS (SELECT FROM geo.trip_poi_hides hide WHERE (hide.trip_id, hide.poi_id) = (link.trip_id, link.poi_id));

INSERT INTO poi_public_periods (poi_id, public_epoch, public_from)
SELECT p.id, geo.poi_publication_epoch(p.id, r.version), '-infinity'
FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
WHERE r.deleted_at IS NULL AND r.visibility = 'global' AND r.moderation_status = 'approved'
  AND r.approved_position_revision_id = r.position_revision_id;

CREATE FUNCTION poi_integrity_cutover_at() RETURNS timestamptz
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT cutover_at FROM platform.poi_integrity_settings WHERE singleton;
$$;

CREATE FUNCTION poi_integrity_transition_at() RETURNS timestamptz
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    confirmed timestamptz;
    transition timestamptz;
BEGIN
    PERFORM pg_advisory_xact_lock_shared(1746837265, 19);
    SELECT confirmed_through INTO STRICT confirmed FROM geo.poi_integrity_watermark WHERE singleton;
    transition := NULLIF(current_setting('geo.poi_integrity_transition', true), '')::timestamptz;
    IF transition IS NULL OR transition <= confirmed THEN
        transition := greatest(clock_timestamp(), confirmed + interval '1 microsecond');
        PERFORM set_config('geo.poi_integrity_transition', transition::text, true);
    END IF;
    RETURN transition;
END;
$$;

CREATE FUNCTION prune_closed_poi_trip_visibility() RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH expired AS (
        SELECT id FROM geo.poi_trip_visibility_intervals
        WHERE visible_until <= statement_timestamp() - interval '48 hours'
        ORDER BY visible_until, id LIMIT 2000 FOR UPDATE SKIP LOCKED
    ),
    removed AS (
        DELETE FROM geo.poi_trip_visibility_intervals USING expired
        WHERE poi_trip_visibility_intervals.id = expired.id
        RETURNING poi_trip_visibility_intervals.visible_until
    ),
    boundary AS (
        SELECT max(visible_until) AS retained_from FROM removed
    )
    UPDATE geo.poi_integrity_watermark watermark SET retained_from = greatest(watermark.retained_from, boundary.retained_from)
    FROM boundary WHERE watermark.singleton AND boundary.retained_from IS NOT NULL;
$$;

CREATE FUNCTION confirm_poi_integrity_snapshot(target timestamptz) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    cutover timestamptz;
BEGIN
    cutover := geo.poi_integrity_cutover_at();
    IF cutover IS NULL OR target IS NULL OR NOT isfinite(target) OR target < cutover OR target > clock_timestamp() THEN
        RAISE EXCEPTION 'Cannot confirm Geo POI snapshot';
    END IF;
    IF EXISTS (SELECT FROM geo.poi_integrity_watermark WHERE singleton AND confirmed_through >= target) THEN
        RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(1746837265, 19);
    UPDATE geo.poi_integrity_watermark SET confirmed_through = greatest(confirmed_through, target) WHERE singleton;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Geo POI watermark unavailable';
    END IF;
END;
$$;

CREATE FUNCTION lock_poi_trip_visibility_layer() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('geo.trip_pois:' || COALESCE(NEW.trip_id, OLD.trip_id)::text, 0));
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION capture_poi_trip_visibility() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    trip uuid := COALESCE(NEW.trip_id, OLD.trip_id);
    poi uuid := COALESCE(NEW.poi_id, OLD.poi_id);
    actor uuid;
    active geo.poi_trip_visibility_intervals%ROWTYPE;
    transition timestamptz;
BEGIN
    SELECT link.added_by_user_id INTO actor
    FROM geo.trip_pois link
    WHERE (link.trip_id, link.poi_id) = (trip, poi)
      AND NOT EXISTS (SELECT FROM geo.trip_poi_hides hide WHERE (hide.trip_id, hide.poi_id) = (trip, poi));
    SELECT current_interval.* INTO active FROM geo.poi_trip_visibility_intervals current_interval
    WHERE (current_interval.trip_id, current_interval.poi_id) = (trip, poi) AND current_interval.visible_until IS NULL;
    IF active.added_by_user_id IS NOT DISTINCT FROM actor THEN
        RETURN NULL;
    END IF;

    SELECT greatest(geo.poi_integrity_transition_at(), max(visible_until)) INTO transition
    FROM geo.poi_trip_visibility_intervals WHERE (trip_id, poi_id) = (trip, poi);
    IF active.id IS NOT NULL THEN
        transition := greatest(transition, active.visible_from + interval '1 microsecond');
        UPDATE geo.poi_trip_visibility_intervals SET visible_until = transition WHERE id = active.id;
    END IF;
    IF actor IS NOT NULL THEN
        INSERT INTO geo.poi_trip_visibility_intervals (trip_id, poi_id, added_by_user_id, visible_from)
        VALUES (trip, poi, actor, transition);
    END IF;
    RETURN NULL;
END;
$$;

CREATE FUNCTION capture_poi_public_period() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    epoch uuid;
    current_period geo.poi_public_periods%ROWTYPE;
    transition timestamptz;
BEGIN
    SELECT geo.poi_publication_epoch(p.id, r.version) INTO epoch
    FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
    WHERE p.id = NEW.id AND r.deleted_at IS NULL AND r.visibility = 'global' AND r.moderation_status = 'approved'
      AND r.approved_position_revision_id = r.position_revision_id;
    SELECT * INTO current_period FROM geo.poi_public_periods WHERE poi_id = NEW.id AND public_until IS NULL;
    IF epoch IS NOT DISTINCT FROM current_period.public_epoch THEN
        RETURN NULL;
    END IF;

    transition := greatest(geo.poi_integrity_transition_at(), current_period.public_from + interval '1 microsecond');
    UPDATE geo.poi_public_periods SET public_until = transition
    WHERE (poi_id, public_epoch) = (NEW.id, current_period.public_epoch);
    IF epoch IS NOT NULL THEN
        INSERT INTO geo.poi_public_periods (poi_id, public_epoch, public_from) VALUES (NEW.id, epoch, transition);
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER trip_pois_lock_visibility_layer BEFORE INSERT OR DELETE ON trip_pois
    FOR EACH ROW EXECUTE FUNCTION lock_poi_trip_visibility_layer();
CREATE TRIGGER trip_poi_hides_lock_visibility_layer BEFORE INSERT OR DELETE ON trip_poi_hides
    FOR EACH ROW EXECUTE FUNCTION lock_poi_trip_visibility_layer();
CREATE CONSTRAINT TRIGGER trip_pois_capture_visibility AFTER INSERT OR DELETE ON trip_pois
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION capture_poi_trip_visibility();
CREATE CONSTRAINT TRIGGER trip_poi_hides_capture_visibility AFTER INSERT OR DELETE ON trip_poi_hides
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION capture_poi_trip_visibility();
CREATE CONSTRAINT TRIGGER pois_capture_public_period AFTER INSERT OR UPDATE OF head_revision_id ON pois
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION capture_poi_public_period();

REVOKE ALL ON poi_trip_visibility_intervals, poi_public_periods, poi_integrity_watermark FROM tropio_geo_runtime;
GRANT SELECT ON poi_trip_visibility_intervals, poi_public_periods, poi_integrity_watermark TO tropio_geo_runtime;
REVOKE UPDATE ON trip_pois FROM tropio_geo_runtime;
REVOKE EXECUTE ON FUNCTION poi_integrity_cutover_at(), poi_integrity_transition_at(), capture_poi_trip_visibility(),
    capture_poi_public_period(), lock_poi_trip_visibility_layer(), confirm_poi_integrity_snapshot(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION poi_integrity_cutover_at(), poi_integrity_transition_at(),
    confirm_poi_integrity_snapshot(timestamptz) TO tropio_geo_runtime;

REVOKE EXECUTE ON FUNCTION capture_poi_trip_visibility(), capture_poi_public_period(), lock_poi_trip_visibility_layer() FROM tropio_geo_runtime;
REVOKE EXECUTE ON FUNCTION prune_closed_poi_trip_visibility() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prune_closed_poi_trip_visibility() TO tropio_geo_runtime;
