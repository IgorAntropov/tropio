LOCK TABLE geo.place_expert_sources IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE geo.poi_favorite_sources (
    author_id uuid PRIMARY KEY REFERENCES geo.place_expert_sources (author_id) ON DELETE CASCADE,
    source_version bigint NOT NULL CHECK (source_version > 0)
);

INSERT INTO geo.poi_favorite_sources (author_id, source_version)
SELECT author_id, source_version FROM geo.place_expert_sources;

CREATE FUNCTION geo.mark_poi_favorite_source() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    INSERT INTO geo.poi_favorite_sources (author_id, source_version)
    VALUES (NEW.author_id, NEW.source_version)
    ON CONFLICT (author_id) DO UPDATE SET source_version = EXCLUDED.source_version;
    RETURN NULL;
END;
$$;

CREATE TRIGGER mark_poi_favorite_source
    AFTER INSERT OR UPDATE OF source_version ON geo.place_expert_sources
    FOR EACH ROW EXECUTE FUNCTION geo.mark_poi_favorite_source();

CREATE FUNCTION geo.acknowledge_poi_favorite_source(target_author uuid, observed_version bigint) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    DELETE FROM geo.poi_favorite_sources WHERE author_id = target_author AND source_version = observed_version;
$$;

REVOKE ALL ON geo.poi_favorite_sources FROM PUBLIC, tropio_geo_runtime;
GRANT SELECT ON geo.poi_favorite_sources TO tropio_geo_runtime;
REVOKE EXECUTE ON FUNCTION geo.mark_poi_favorite_source(),
    geo.acknowledge_poi_favorite_source(uuid, bigint) FROM PUBLIC, tropio_geo_runtime;
GRANT EXECUTE ON FUNCTION geo.acknowledge_poi_favorite_source(uuid, bigint) TO tropio_geo_runtime;
