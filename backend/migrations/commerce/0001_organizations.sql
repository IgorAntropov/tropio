CREATE TABLE organizations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120 AND btrim(name) = name),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE organization_members (
    organization_id uuid NOT NULL REFERENCES organizations (id),
    user_id uuid NOT NULL,
    role text NOT NULL CHECK (role IN ('owner', 'departure_editor')),
    enabled boolean NOT NULL DEFAULT true,
    PRIMARY KEY (organization_id, user_id),
    CHECK (role <> 'owner' OR enabled)
);

CREATE UNIQUE INDEX organization_members_one_owner ON organization_members (organization_id) WHERE role = 'owner';
CREATE INDEX organization_members_active_by_user ON organization_members (user_id, organization_id) WHERE enabled;

CREATE TABLE organization_commands (
    actor_user_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    organization_id uuid NOT NULL REFERENCES organizations (id),
    owner_user_id uuid NOT NULL,
    PRIMARY KEY (actor_user_id, idempotency_key),
    FOREIGN KEY (organization_id, owner_user_id) REFERENCES organization_members (organization_id, user_id)
);

CREATE TABLE organization_audit_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations (id),
    actor_user_id uuid NOT NULL,
    subject_user_id uuid NOT NULL,
    action text NOT NULL CHECK (action IN ('organization.created', 'member.enabled', 'member.revoked')),
    occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX organization_audit_events_by_organization ON organization_audit_events (organization_id, occurred_at, id);

GRANT SELECT, INSERT ON organizations, organization_members, organization_commands, organization_audit_events
TO tropio_commerce_runtime;
GRANT UPDATE (enabled) ON organization_members TO tropio_commerce_runtime;
