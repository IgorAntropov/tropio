ALTER TABLE social.poi_saves ADD COLUMN removal_revision_id uuid NOT NULL DEFAULT gen_random_uuid();

CREATE TABLE social.poi_collections (
    collection_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id uuid NOT NULL,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (owner_user_id, collection_id)
);

CREATE INDEX poi_collections_page_idx
    ON social.poi_collections (owner_user_id, created_at DESC, collection_id DESC);

CREATE TABLE social.poi_collection_places (
    owner_user_id uuid NOT NULL,
    collection_id uuid NOT NULL,
    poi_id uuid NOT NULL,
    added_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (owner_user_id, collection_id, poi_id),
    FOREIGN KEY (owner_user_id, collection_id)
        REFERENCES social.poi_collections (owner_user_id, collection_id) ON DELETE CASCADE,
    FOREIGN KEY (owner_user_id, poi_id)
        REFERENCES social.poi_saves (user_id, poi_id) ON DELETE CASCADE
);

CREATE INDEX poi_collection_places_bookmark_idx
    ON social.poi_collection_places (owner_user_id, poi_id);

CREATE INDEX poi_collection_places_page_idx
    ON social.poi_collection_places (owner_user_id, collection_id, added_at DESC, poi_id DESC);

CREATE TABLE social.poi_collection_commands (
    owner_user_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    fingerprint text NOT NULL CHECK (length(fingerprint) = 64),
    collection_id uuid NOT NULL,
    PRIMARY KEY (owner_user_id, idempotency_key)
);

CREATE TABLE social.local_demo_poi_collection_place_seeds (
    owner_user_id uuid NOT NULL,
    seed_id uuid NOT NULL,
    PRIMARY KEY (owner_user_id, seed_id)
);

REVOKE ALL ON social.poi_collections, social.poi_collection_places, social.poi_collection_commands,
    social.local_demo_poi_collection_place_seeds FROM tropio_social_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON social.poi_collections TO tropio_social_runtime;
GRANT SELECT, INSERT, DELETE ON social.poi_collection_places TO tropio_social_runtime;
GRANT SELECT, INSERT ON social.poi_collection_commands TO tropio_social_runtime;
GRANT INSERT ON social.local_demo_poi_collection_place_seeds TO tropio_social_runtime;
