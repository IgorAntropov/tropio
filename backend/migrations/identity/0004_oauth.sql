CREATE TABLE oauth_flows (
    proof_hash text PRIMARY KEY,
    state_hash text NOT NULL UNIQUE,
    choice text NOT NULL CHECK (choice IN ('yandex', 'mail', 'vk')),
    verifier text NOT NULL,
    return_path text NOT NULL,
    from_register boolean NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE INDEX oauth_flows_expiry_idx ON oauth_flows (expires_at);

CREATE TABLE oauth_registrations (
    proof_hash text PRIMARY KEY,
    issuer text NOT NULL CHECK (issuer IN ('yandex', 'vk')),
    subject text NOT NULL CHECK (subject <> ''),
    return_path text NOT NULL,
    terms_version text NOT NULL CHECK (terms_version <> ''),
    expires_at timestamptz NOT NULL
);

CREATE INDEX oauth_registrations_expiry_idx ON oauth_registrations (expires_at);
