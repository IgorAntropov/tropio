ALTER TABLE trips
    ADD COLUMN organization_representative_user_id uuid,
    DROP CONSTRAINT trips_owner_context,
    ADD CONSTRAINT trips_owner_context CHECK (
        (owner_user_id IS NOT NULL AND organization_id IS NULL AND template_id IS NULL AND template_revision_id IS NULL
            AND organization_representative_user_id IS NULL AND departure_price_minor IS NULL
            AND departure_currency IS NULL AND sales_start_date IS NULL AND sales_end_date IS NULL)
        OR
        (owner_user_id IS NULL AND organization_id IS NOT NULL AND template_id IS NOT NULL AND template_revision_id IS NOT NULL
            AND (visibility = 'private' OR (departure_series_ready AND departure_price_minor = 0))
            AND (publication_id IS NULL OR organization_representative_user_id IS NOT NULL)
            AND start_date IS NOT NULL AND end_date IS NOT NULL AND free_capacity IS NOT NULL
            AND departure_price_minor IS NOT NULL AND departure_price_minor BETWEEN 0 AND 9007199254740991
            AND departure_currency IS NOT NULL AND departure_currency IN ('RUB', 'EUR', 'USD')
            AND ((sales_start_date IS NULL AND sales_end_date IS NULL)
                OR (sales_start_date IS NOT NULL AND sales_end_date IS NOT NULL
                    AND isfinite(sales_start_date) AND sales_start_date <= sales_end_date AND sales_end_date <= start_date)))
    );
