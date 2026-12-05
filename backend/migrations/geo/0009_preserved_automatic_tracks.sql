ALTER TABLE tracks
    DROP CONSTRAINT tracks_check2,
    ADD CONSTRAINT tracks_ready_automatic_source_check
        CHECK (build_mode <> 'automatic' OR status <> 'ready' OR geometry_preserved
            OR (routing_provider IS NOT NULL AND route_source_version IS NOT NULL)),
    ADD CONSTRAINT tracks_preserved_geometry_ready_check
        CHECK (NOT geometry_preserved OR status = 'ready');
