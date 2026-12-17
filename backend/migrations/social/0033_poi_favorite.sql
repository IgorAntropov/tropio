CREATE TABLE social.poi_favorite_sources (
    author_id uuid PRIMARY KEY,
    reaction_version bigint NOT NULL CHECK (reaction_version >= 0),
    pending_since timestamptz
);

CREATE INDEX poi_favorite_pending_idx ON social.poi_favorite_sources (author_id)
    WHERE pending_since IS NOT NULL;

CREATE TABLE social.poi_favorite_progress (
    author_id uuid PRIMARY KEY,
    progress integer NOT NULL CHECK (progress >= 0),
    grade smallint CHECK (grade BETWEEN 1 AND 3),
    geo_version bigint NOT NULL CHECK (geo_version >= 0),
    reaction_version bigint NOT NULL CHECK (reaction_version >= 0),
    calculated_at timestamptz NOT NULL
);

CREATE TABLE social.poi_favorite_grants (
    author_id uuid NOT NULL REFERENCES social.poi_favorite_progress (author_id),
    achievement_code text NOT NULL CHECK (achievement_code = 'poi_favorite'),
    grade smallint NOT NULL CHECK (grade BETWEEN 1 AND 3),
    geo_version bigint NOT NULL CHECK (geo_version >= 0),
    reaction_version bigint NOT NULL CHECK (reaction_version >= 0),
    issued_at timestamptz NOT NULL,
    PRIMARY KEY (author_id, achievement_code, grade)
);

CREATE TABLE social.poi_favorite_corrections (
    author_id uuid NOT NULL REFERENCES social.poi_favorite_progress (author_id),
    previous_geo_version bigint NOT NULL CHECK (previous_geo_version >= 0),
    geo_version bigint NOT NULL CHECK (geo_version >= previous_geo_version),
    previous_reaction_version bigint NOT NULL CHECK (previous_reaction_version >= 0),
    reaction_version bigint NOT NULL CHECK (reaction_version >= previous_reaction_version),
    previous_progress integer NOT NULL CHECK (previous_progress >= 0),
    progress integer NOT NULL CHECK (progress >= 0 AND progress <> previous_progress),
    previous_grade smallint CHECK (previous_grade BETWEEN 1 AND 3),
    grade smallint CHECK (grade BETWEEN 1 AND 3),
    calculated_at timestamptz NOT NULL,
    CHECK (geo_version > previous_geo_version OR reaction_version > previous_reaction_version),
    PRIMARY KEY (author_id, geo_version, reaction_version)
);

REVOKE ALL ON social.poi_favorite_sources, social.poi_favorite_progress, social.poi_favorite_grants,
    social.poi_favorite_corrections FROM PUBLIC, tropio_social_runtime;
GRANT SELECT, INSERT ON social.poi_favorite_sources, social.poi_favorite_progress TO tropio_social_runtime;
GRANT UPDATE (reaction_version, pending_since) ON social.poi_favorite_sources TO tropio_social_runtime;
GRANT UPDATE (progress, grade, geo_version, reaction_version, calculated_at)
    ON social.poi_favorite_progress TO tropio_social_runtime;
GRANT INSERT ON social.poi_favorite_grants, social.poi_favorite_corrections TO tropio_social_runtime;
