ALTER TABLE geo.poi_report_decisions
    ADD COLUMN photo_number integer,
    ADD CHECK (photo_number IS NULL OR (action = 'hide_photo' AND photo_number > 0));
