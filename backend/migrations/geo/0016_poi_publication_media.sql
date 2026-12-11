CREATE TABLE geo.poi_publication_media_blobs (
    poi_id uuid NOT NULL,
    media_id uuid NOT NULL,
    bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 2097152),
    PRIMARY KEY (poi_id, media_id),
    FOREIGN KEY (poi_id, media_id) REFERENCES geo.poi_media (poi_id, id)
);

CREATE TABLE geo.poi_publication_media_commands (
    poi_id uuid NOT NULL,
    media_id uuid NOT NULL,
    operation text NOT NULL CHECK (operation IN ('upload', 'remove')),
    idempotency_key uuid NOT NULL,
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    PRIMARY KEY (poi_id, operation, idempotency_key),
    FOREIGN KEY (poi_id, media_id) REFERENCES geo.poi_media (poi_id, id)
);

REVOKE UPDATE, DELETE ON geo.poi_publication_media_blobs, geo.poi_publication_media_commands FROM tropio_geo_runtime;
