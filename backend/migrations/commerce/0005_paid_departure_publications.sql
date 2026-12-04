ALTER TABLE departure_inventory
    ADD COLUMN publication_id uuid UNIQUE,
    ADD COLUMN sales_closed_at timestamptz,
    ADD CHECK (sales_closed_at IS NULL OR (publication_id IS NOT NULL AND NOT active AND isfinite(sales_closed_at)));

GRANT UPDATE (sales_closed_at) ON departure_inventory TO tropio_commerce_runtime;
