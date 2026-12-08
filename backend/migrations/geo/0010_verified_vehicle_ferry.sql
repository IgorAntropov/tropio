ALTER TABLE tracks
    DROP CONSTRAINT tracks_build_mode_check,
    ADD COLUMN ferry jsonb,
    ADD CONSTRAINT tracks_build_mode_check CHECK (build_mode IN ('automatic', 'straight', 'verified')),
    ADD CONSTRAINT tracks_verified_vehicle_ferry_check CHECK (
        (build_mode = 'verified') = (transport_mode = 'ferry')
        AND (build_mode = 'verified') = (ferry IS NOT NULL)
        AND (ferry IS NULL OR (jsonb_typeof(ferry) = 'object'
          AND ferry ?& ARRAY['crossingId', 'fromTerminalId', 'toTerminalId', 'geometryVersion', 'serviceDate',
            'departureAt', 'arrivalAt', 'boardingCutoffAt', 'timezone', 'proofId', 'checkedAt', 'validUntil', 'sourceUrl']
          AND status = 'ready' AND NOT geometry_preserved
          AND routing_provider IS NOT NULL AND route_source_version IS NOT NULL
          AND COALESCE(ferry ->> 'geometryVersion' = route_source_version, false)))
    );
