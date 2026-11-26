CREATE TABLE route_media (
    route_id uuid NOT NULL REFERENCES route_geometries (route_id),
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
    bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 2097152),
    PRIMARY KEY (route_id, id),
    UNIQUE (id)
);

CREATE TABLE route_revision_media (
    route_id uuid NOT NULL,
    route_version bigint NOT NULL,
    media_id uuid NOT NULL,
    point_id uuid,
    track_id uuid,
    position integer NOT NULL CHECK (position >= 0),
    PRIMARY KEY (route_id, route_version, media_id),
    FOREIGN KEY (route_id, route_version) REFERENCES route_geometry_versions (route_id, version),
    FOREIGN KEY (route_id, media_id) REFERENCES route_media (route_id, id),
    FOREIGN KEY (route_id, route_version, point_id) REFERENCES route_points (route_id, route_version, point_id),
    FOREIGN KEY (route_id, route_version, track_id) REFERENCES tracks (route_id, route_version, track_id),
    CHECK (num_nonnulls(point_id, track_id) = 1)
);

CREATE UNIQUE INDEX route_revision_point_media_position_idx
    ON route_revision_media (route_id, route_version, point_id, position) WHERE point_id IS NOT NULL;
CREATE UNIQUE INDEX route_revision_track_media_position_idx
    ON route_revision_media (route_id, route_version, track_id, position) WHERE track_id IS NOT NULL;

CREATE TRIGGER route_revision_media_insert_guard
    BEFORE INSERT ON route_revision_media
    FOR EACH ROW EXECUTE FUNCTION guard_route_revision_child_insert();

GRANT SELECT, INSERT ON route_media, route_revision_media TO tropio_geo_runtime;
REVOKE UPDATE, DELETE ON route_media, route_revision_media FROM tropio_geo_runtime;
