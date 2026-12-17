CREATE TABLE social.poi_expert_progress (
    author_id uuid PRIMARY KEY,
    progress integer NOT NULL CHECK (progress >= 0),
    grade smallint CHECK (grade BETWEEN 1 AND 3),
    source_version bigint NOT NULL CHECK (source_version >= 0),
    calculated_at timestamptz NOT NULL
);

CREATE TABLE social.poi_expert_grants (
    author_id uuid NOT NULL REFERENCES social.poi_expert_progress (author_id),
    achievement_code text NOT NULL CHECK (achievement_code = 'poi_expert'),
    grade smallint NOT NULL CHECK (grade BETWEEN 1 AND 3),
    source_version bigint NOT NULL CHECK (source_version >= 0),
    issued_at timestamptz NOT NULL,
    PRIMARY KEY (author_id, achievement_code, grade)
);

CREATE TABLE social.poi_expert_corrections (
    author_id uuid NOT NULL REFERENCES social.poi_expert_progress (author_id),
    previous_source_version bigint NOT NULL CHECK (previous_source_version >= 0),
    source_version bigint NOT NULL CHECK (source_version > previous_source_version),
    previous_progress integer NOT NULL CHECK (previous_progress >= 0),
    progress integer NOT NULL CHECK (progress >= 0 AND progress <> previous_progress),
    previous_grade smallint CHECK (previous_grade BETWEEN 1 AND 3),
    grade smallint CHECK (grade BETWEEN 1 AND 3),
    reason text NOT NULL CHECK (reason = 'geo_eligibility_changed'),
    calculated_at timestamptz NOT NULL,
    PRIMARY KEY (author_id, source_version)
);

REVOKE ALL ON social.poi_expert_progress, social.poi_expert_grants, social.poi_expert_corrections
    FROM PUBLIC, tropio_social_runtime;
GRANT SELECT, INSERT ON social.poi_expert_progress TO tropio_social_runtime;
GRANT UPDATE (progress, grade, source_version, calculated_at) ON social.poi_expert_progress TO tropio_social_runtime;
GRANT INSERT ON social.poi_expert_grants, social.poi_expert_corrections TO tropio_social_runtime;
