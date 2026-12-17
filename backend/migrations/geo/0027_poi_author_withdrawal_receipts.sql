CREATE TABLE geo.poi_author_withdrawal_receipts (
    operation_id uuid PRIMARY KEY,
    author_user_id uuid NOT NULL,
    expected_preview jsonb NOT NULL CHECK (jsonb_typeof(expected_preview) = 'array'),
    outcome text NOT NULL CHECK (outcome IN ('committed', 'stale')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON geo.poi_author_withdrawal_receipts FROM PUBLIC, tropio_geo_runtime;
GRANT SELECT ON geo.poi_author_withdrawal_receipts TO tropio_geo_runtime;
GRANT INSERT (operation_id, author_user_id, expected_preview, outcome)
    ON geo.poi_author_withdrawal_receipts TO tropio_geo_runtime;
