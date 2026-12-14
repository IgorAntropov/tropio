TRUNCATE TABLE poi_save_count_snapshots, poi_save_count_refresh;

ALTER TABLE poi_save_count_snapshots
    DROP COLUMN public_epoch,
    ADD COLUMN public_epoch uuid NOT NULL;
