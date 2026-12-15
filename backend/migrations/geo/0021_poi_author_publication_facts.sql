LOCK TABLE geo.pois IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE poi_author_publication_facts (
    poi_id uuid PRIMARY KEY REFERENCES geo.pois (id),
    author_id uuid NOT NULL,
    fact_id uuid UNIQUE,
    public_epoch uuid,
    first_published_at timestamptz,
    publication_position bigint UNIQUE CHECK (publication_position > 0),
    acknowledged_at timestamptz,
    FOREIGN KEY (poi_id, public_epoch) REFERENCES geo.poi_revisions (poi_id, id),
    CHECK ((fact_id IS NULL AND public_epoch IS NULL AND first_published_at IS NULL
                AND publication_position IS NULL AND acknowledged_at IS NULL)
        OR (fact_id IS NOT NULL AND public_epoch IS NOT NULL
                AND first_published_at IS NOT NULL AND publication_position IS NOT NULL))
);

CREATE INDEX poi_author_publication_facts_pending_idx ON geo.poi_author_publication_facts (publication_position)
    WHERE fact_id IS NOT NULL AND acknowledged_at IS NULL;

INSERT INTO geo.poi_author_publication_facts (poi_id, author_id)
SELECT p.id, p.author_user_id FROM geo.pois p
WHERE EXISTS (SELECT FROM geo.poi_revisions r WHERE r.poi_id = p.id AND r.deleted_at IS NULL
    AND r.visibility = 'global' AND r.moderation_status = 'approved'
    AND r.approved_position_revision_id = r.position_revision_id);

CREATE FUNCTION geo.record_first_poi_author_publication() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    target_poi uuid;
    publication_author uuid;
    epoch uuid;
    first_position bigint;
BEGIN
    IF TG_OP = 'DELETE' THEN
        target_poi := OLD.duplicate_poi_id;
    ELSE
        target_poi := NEW.id;
    END IF;

    IF EXISTS (SELECT FROM geo.poi_author_publication_facts f WHERE f.poi_id = target_poi) THEN
        RETURN NULL;
    END IF;

    PERFORM p.id FROM geo.pois p WHERE p.id = target_poi FOR UPDATE;
    SELECT p.author_user_id, geo.poi_publication_epoch(p.id, r.version) INTO publication_author, epoch
    FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
    WHERE p.id = target_poi AND r.deleted_at IS NULL AND r.visibility = 'global' AND r.moderation_status = 'approved'
        AND r.approved_position_revision_id = r.position_revision_id
        AND NOT EXISTS (SELECT FROM geo.poi_duplicate_links d WHERE d.duplicate_poi_id = p.id)
        AND NOT EXISTS (SELECT FROM geo.poi_author_publication_facts f WHERE f.poi_id = p.id);
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    first_position := platform.next_poi_author_subscription_position();
    INSERT INTO geo.poi_author_publication_facts
        (poi_id, author_id, fact_id, public_epoch, first_published_at, publication_position)
    VALUES (target_poi, publication_author, gen_random_uuid(), epoch, clock_timestamp(), first_position);
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER pois_record_first_author_publication AFTER INSERT OR UPDATE OF head_revision_id ON geo.pois
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION geo.record_first_poi_author_publication();
CREATE CONSTRAINT TRIGGER poi_duplicate_links_record_first_author_publication AFTER DELETE ON geo.poi_duplicate_links
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION geo.record_first_poi_author_publication();

CREATE FUNCTION geo.pending_poi_author_publication_facts(maximum integer)
    RETURNS TABLE (fact_id uuid, poi_id uuid, author_id uuid, public_epoch uuid,
        first_published_at timestamptz, publication_position bigint)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT f.fact_id, f.poi_id, f.author_id, f.public_epoch, f.first_published_at, f.publication_position
    FROM geo.poi_author_publication_facts f
    WHERE f.fact_id IS NOT NULL AND f.acknowledged_at IS NULL
    ORDER BY f.publication_position
    LIMIT greatest(0, least(coalesce(maximum, 0), 100));
$$;

CREATE FUNCTION geo.acknowledge_poi_author_publication_facts(fact_ids uuid[]) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    UPDATE geo.poi_author_publication_facts f SET acknowledged_at = statement_timestamp()
    WHERE f.fact_id = ANY(fact_ids) AND f.acknowledged_at IS NULL;
$$;

CREATE FUNCTION geo.lock_poi_author_notification_target(target_poi uuid, target_author uuid, epoch uuid) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT geo.lock_poi_digest_publication(target_poi, target_author, epoch, NULL::uuid);
$$;

CREATE FUNCTION geo.lock_poi_author_publication(target_poi uuid, target_author uuid, epoch uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF NOT geo.lock_poi_author_notification_target(target_poi, target_author, epoch) THEN
        RETURN false;
    END IF;
    RETURN NOT EXISTS (SELECT FROM geo.poi_duplicate_links d WHERE d.duplicate_poi_id = target_poi);
END;
$$;

REVOKE ALL ON geo.poi_author_publication_facts FROM PUBLIC, tropio_geo_runtime;
REVOKE EXECUTE ON FUNCTION geo.record_first_poi_author_publication(),
    geo.pending_poi_author_publication_facts(integer), geo.acknowledge_poi_author_publication_facts(uuid[]),
    geo.lock_poi_author_publication(uuid, uuid, uuid), geo.lock_poi_author_notification_target(uuid, uuid, uuid)
    FROM PUBLIC, tropio_geo_runtime;
GRANT USAGE ON SCHEMA geo TO tropio_notification_owner;
GRANT EXECUTE ON FUNCTION geo.pending_poi_author_publication_facts(integer),
    geo.acknowledge_poi_author_publication_facts(uuid[]), geo.lock_poi_author_publication(uuid, uuid, uuid),
    geo.lock_poi_author_notification_target(uuid, uuid, uuid) TO tropio_notification_owner;
