CREATE TABLE geo.poi_author_withdrawal_jobs (
    operation_id uuid PRIMARY KEY REFERENCES geo.poi_author_withdrawal_receipts (operation_id),
    after_poi_id uuid,
    completed_at timestamptz
);

INSERT INTO geo.poi_author_withdrawal_jobs (operation_id)
SELECT operation_id FROM geo.poi_author_withdrawal_receipts WHERE outcome = 'committed';

REVOKE ALL ON geo.poi_author_withdrawal_jobs FROM PUBLIC, tropio_geo_runtime;
GRANT SELECT ON geo.poi_author_withdrawal_jobs TO tropio_geo_runtime;
GRANT INSERT (operation_id) ON geo.poi_author_withdrawal_jobs TO tropio_geo_runtime;
GRANT UPDATE (after_poi_id, completed_at) ON geo.poi_author_withdrawal_jobs TO tropio_geo_runtime;
