CREATE TABLE social.poi_guide_runs (
    run_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    as_of timestamptz NOT NULL,
    snapshot_day date GENERATED ALWAYS AS ((as_of AT TIME ZONE 'UTC')::date) STORED,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    next_cursor text,
    complete boolean NOT NULL DEFAULT false,
    published_at timestamptz,
    CHECK (published_at IS NULL OR complete),
    CHECK (NOT complete OR next_cursor IS NULL)
);

CREATE UNIQUE INDEX poi_guide_published_day_idx ON social.poi_guide_runs (snapshot_day)
    WHERE published_at IS NOT NULL;
CREATE INDEX poi_guide_abandoned_idx ON social.poi_guide_runs (started_at)
    WHERE published_at IS NULL;

CREATE TABLE social.poi_guide_pages (
    run_id uuid NOT NULL REFERENCES social.poi_guide_runs (run_id) ON DELETE CASCADE,
    input_cursor text NOT NULL,
    next_cursor text,
    items jsonb NOT NULL,
    PRIMARY KEY (run_id, input_cursor)
);

CREATE TABLE social.poi_guide_progress (
    run_id uuid NOT NULL REFERENCES social.poi_guide_runs (run_id) ON DELETE CASCADE,
    author_id uuid NOT NULL,
    progress integer NOT NULL CHECK (progress >= 0),
    grade smallint GENERATED ALWAYS AS (
        CASE WHEN progress >= 50 THEN 3 WHEN progress >= 20 THEN 2 WHEN progress >= 5 THEN 1 END
    ) STORED,
    PRIMARY KEY (run_id, author_id)
);

CREATE TABLE social.poi_guide_grants (
    author_id uuid NOT NULL,
    achievement_code text NOT NULL CHECK (achievement_code = 'poi_guide'),
    grade smallint NOT NULL CHECK (grade BETWEEN 1 AND 3),
    run_id uuid NOT NULL REFERENCES social.poi_guide_runs (run_id),
    issued_at timestamptz NOT NULL,
    PRIMARY KEY (author_id, achievement_code, grade)
);

CREATE TABLE social.poi_guide_corrections (
    run_id uuid NOT NULL REFERENCES social.poi_guide_runs (run_id),
    author_id uuid NOT NULL,
    previous_progress integer NOT NULL CHECK (previous_progress >= 0),
    progress integer NOT NULL CHECK (progress >= 0 AND progress <> previous_progress),
    previous_grade smallint CHECK (previous_grade BETWEEN 1 AND 3),
    grade smallint CHECK (grade BETWEEN 1 AND 3),
    calculated_at timestamptz NOT NULL,
    reason text NOT NULL CHECK (reason = 'daily_snapshot'),
    PRIMARY KEY (run_id, author_id)
);

REVOKE ALL ON social.poi_guide_runs, social.poi_guide_pages, social.poi_guide_progress,
    social.poi_guide_grants, social.poi_guide_corrections FROM PUBLIC, tropio_social_runtime;
GRANT SELECT, INSERT, DELETE ON social.poi_guide_runs, social.poi_guide_pages, social.poi_guide_progress TO tropio_social_runtime;
GRANT UPDATE (next_cursor, complete, published_at) ON social.poi_guide_runs TO tropio_social_runtime;
GRANT INSERT ON social.poi_guide_grants, social.poi_guide_corrections TO tropio_social_runtime;
