CREATE TABLE social.poi_ratings (
    actor_user_id uuid NOT NULL,
    poi_id uuid NOT NULL,
    position_revision_id uuid NOT NULL,
    score smallint NOT NULL CHECK (score BETWEEN 1 AND 5),
    visibility text NOT NULL CHECK (visibility IN ('public', 'private')),
    revision_id uuid NOT NULL DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (actor_user_id, poi_id, position_revision_id)
);

CREATE INDEX poi_ratings_public_idx ON social.poi_ratings (poi_id, position_revision_id)
    INCLUDE (score) WHERE visibility = 'public';

CREATE TABLE social.poi_rating_commands (
    actor_user_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    fingerprint text NOT NULL CHECK (length(fingerprint) = 64),
    PRIMARY KEY (actor_user_id, idempotency_key)
);

REVOKE ALL ON social.poi_ratings, social.poi_rating_commands FROM tropio_social_runtime;
GRANT SELECT, INSERT, UPDATE ON social.poi_ratings TO tropio_social_runtime;
GRANT SELECT, INSERT ON social.poi_rating_commands TO tropio_social_runtime;
