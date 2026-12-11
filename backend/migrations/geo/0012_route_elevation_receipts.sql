ALTER TABLE geo.route_edit_operations
    DROP CONSTRAINT route_edit_operations_route_id_result_version_key,
    DROP CONSTRAINT route_edit_operations_check,
    ADD CONSTRAINT route_edit_operations_version_order
        CHECK (base_version < result_version OR (kind = 'recalculate-elevation' AND base_version = result_version));

CREATE UNIQUE INDEX route_edit_operations_changed_version_idx
    ON geo.route_edit_operations (route_id, result_version)
    WHERE base_version IS DISTINCT FROM result_version;
