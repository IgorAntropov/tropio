LOCK TABLE geo.pois, geo.poi_duplicate_links, geo.poi_author_withdrawals IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE geo.place_expert_sources (
    author_id uuid PRIMARY KEY,
    source_version bigint NOT NULL CHECK (source_version > 0),
    pending_since timestamptz
);

CREATE INDEX place_expert_sources_pending_idx ON geo.place_expert_sources (pending_since, author_id)
    WHERE pending_since IS NOT NULL;

INSERT INTO geo.place_expert_sources (author_id, source_version, pending_since)
SELECT author_user_id, 1, statement_timestamp()
FROM (
    SELECT author_user_id FROM geo.pois
    UNION
    SELECT author_user_id FROM geo.poi_author_withdrawals
) AS authors;

CREATE FUNCTION geo.mark_place_expert_source() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    target_author uuid;
BEGIN
    IF TG_TABLE_NAME = 'poi_duplicate_links' THEN
        SELECT author_user_id INTO target_author FROM geo.pois
        WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.duplicate_poi_id ELSE NEW.duplicate_poi_id END;
        IF NOT FOUND THEN
            RETURN NULL;
        END IF;
    ELSIF TG_OP = 'DELETE' THEN
        target_author := OLD.author_user_id;
    ELSE
        target_author := NEW.author_user_id;
    END IF;

    INSERT INTO geo.place_expert_sources AS source (author_id, source_version, pending_since)
    VALUES (target_author, 1, clock_timestamp())
    ON CONFLICT (author_id) DO UPDATE SET
        source_version = source.source_version + 1,
        pending_since = coalesce(source.pending_since, EXCLUDED.pending_since);
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER place_expert_poi_membership
    AFTER INSERT OR DELETE ON geo.pois
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION geo.mark_place_expert_source();

CREATE CONSTRAINT TRIGGER place_expert_poi_head
    AFTER UPDATE OF head_revision_id ON geo.pois
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
    WHEN (OLD.head_revision_id IS DISTINCT FROM NEW.head_revision_id) EXECUTE FUNCTION geo.mark_place_expert_source();

CREATE CONSTRAINT TRIGGER place_expert_duplicate_membership
    AFTER INSERT OR DELETE ON geo.poi_duplicate_links
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION geo.mark_place_expert_source();

CREATE CONSTRAINT TRIGGER place_expert_author_withdrawal
    AFTER INSERT ON geo.poi_author_withdrawals
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION geo.mark_place_expert_source();

CREATE FUNCTION geo.acknowledge_place_expert_source(target_author uuid, observed_version bigint) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    UPDATE geo.place_expert_sources SET pending_since = NULL
    WHERE author_id = target_author AND source_version = observed_version AND pending_since IS NOT NULL;
$$;

REVOKE ALL ON geo.place_expert_sources FROM PUBLIC, tropio_geo_runtime;
GRANT SELECT ON geo.place_expert_sources TO tropio_geo_runtime;
REVOKE EXECUTE ON FUNCTION geo.mark_place_expert_source(),
    geo.acknowledge_place_expert_source(uuid, bigint) FROM PUBLIC, tropio_geo_runtime;
GRANT EXECUTE ON FUNCTION geo.acknowledge_place_expert_source(uuid, bigint) TO tropio_geo_runtime;
