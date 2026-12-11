CREATE TABLE geo.poi_publications (
    poi_id uuid PRIMARY KEY REFERENCES geo.pois (id),
    revision_id uuid NOT NULL UNIQUE,
    state text NOT NULL CHECK (state IN ('draft', 'pending', 'rejected', 'published')),
    category_id uuid NOT NULL REFERENCES geo.poi_categories (id),
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
    description text CHECK (char_length(description) <= 4000),
    lon double precision NOT NULL CHECK (lon BETWEEN -180 AND 180),
    lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
    media_ids uuid[] NOT NULL CHECK (cardinality(media_ids) <= 20 AND array_position(media_ids, NULL) IS NULL),
    reason text CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
    duplicate_reason text CHECK (char_length(btrim(duplicate_reason)) BETWEEN 1 AND 240),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((state = 'rejected') = (reason IS NOT NULL))
);

CREATE INDEX poi_publications_pending_idx ON geo.poi_publications (poi_id) WHERE state = 'pending';

CREATE TABLE geo.poi_publication_commands (
    actor_id uuid NOT NULL,
    operation text NOT NULL CHECK (operation IN ('save', 'submit', 'decide', 'withdraw', 'cancel')),
    poi_id uuid NOT NULL REFERENCES geo.pois (id),
    idempotency_key uuid NOT NULL,
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    response jsonb NOT NULL CHECK (jsonb_typeof(response) = 'object'),
    PRIMARY KEY (actor_id, operation, poi_id, idempotency_key)
);

CREATE TABLE geo.poi_publication_decisions (
    poi_id uuid NOT NULL REFERENCES geo.pois (id),
    submitted_revision_id uuid NOT NULL,
    moderator_id uuid NOT NULL,
    decision text NOT NULL CHECK (decision IN ('approved', 'rejected')),
    reason text CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
    submitted_draft jsonb NOT NULL CHECK (jsonb_typeof(submitted_draft) = 'object'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (poi_id, submitted_revision_id),
    CHECK (decision <> 'rejected' OR reason IS NOT NULL)
);

REVOKE DELETE ON geo.poi_publications FROM tropio_geo_runtime;
REVOKE UPDATE, DELETE ON geo.poi_publication_commands, geo.poi_publication_decisions FROM tropio_geo_runtime;
