ALTER TABLE ai_draft_imports
    DROP CONSTRAINT ai_draft_imports_day_count_check,
    ADD CONSTRAINT ai_draft_imports_day_count_check CHECK (day_count BETWEEN 1 AND 14);
