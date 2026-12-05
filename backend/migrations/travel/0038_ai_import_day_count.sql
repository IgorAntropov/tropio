ALTER TABLE ai_draft_imports
    ADD COLUMN day_count integer NOT NULL DEFAULT 3 CHECK (day_count BETWEEN 3 AND 14);

ALTER TABLE ai_draft_import_days
    DROP CONSTRAINT ai_draft_import_days_day_position_check,
    ADD CONSTRAINT ai_draft_import_days_day_position_check CHECK (day_position BETWEEN 1 AND 14);
