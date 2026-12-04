CREATE TABLE partner_verifier_permissions (
    user_id uuid NOT NULL,
    decision_version bigint NOT NULL CHECK (decision_version > 0),
    changed_by_user_id uuid NOT NULL,
    command_id uuid NOT NULL,
    enabled boolean NOT NULL,
    decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (user_id, decision_version),
    UNIQUE (user_id, changed_by_user_id, command_id)
);

CREATE TABLE partner_verifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations (id),
    decision_version bigint NOT NULL CHECK (decision_version > 0),
    status text NOT NULL CHECK (status IN ('approved', 'suspended', 'revoked')),
    verified_by_user_id uuid NOT NULL,
    command_id uuid NOT NULL,
    decided_at timestamptz NOT NULL,
    valid_until timestamptz,
    UNIQUE (organization_id, decision_version),
    UNIQUE (organization_id, verified_by_user_id, command_id),
    CHECK (CASE WHEN status = 'approved' THEN valid_until IS NOT NULL AND valid_until > decided_at ELSE valid_until IS NULL END)
);

GRANT SELECT, INSERT ON partner_verifier_permissions, partner_verifications TO tropio_commerce_runtime;
