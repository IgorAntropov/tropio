CREATE TABLE identity.account_deletion_operations (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES identity.users (id),
    session_id uuid NOT NULL REFERENCES identity.sessions (id),
    expected_preview jsonb CHECK (jsonb_typeof(expected_preview) = 'array'),
    status_token_hash text CHECK (status_token_hash ~ '^[0-9a-f]{64}$'),
    state text NOT NULL DEFAULT 'awaiting_confirmation' CHECK (state IN ('awaiting_confirmation', 'processing', 'confirmation_required', 'completed')),
    created_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL CHECK (expires_at = created_at + interval '15 minutes'),
    idempotency_key uuid,
    decided_at timestamptz,
    lease_id uuid,
    lease_until timestamptz,
    UNIQUE (user_id, idempotency_key),
    CHECK ((state = 'awaiting_confirmation') = (idempotency_key IS NULL)),
    CHECK ((state IN ('confirmation_required', 'completed')) = (decided_at IS NOT NULL)),
    CHECK ((expected_preview IS NOT NULL) = (state = 'processing' OR (state = 'awaiting_confirmation' AND status_token_hash IS NOT NULL))),
    CHECK (state <> 'processing' OR status_token_hash IS NOT NULL),
    CHECK ((lease_id IS NULL) = (lease_until IS NULL)),
    CHECK (state = 'processing' OR lease_id IS NULL)
);

CREATE UNIQUE INDEX account_deletion_one_pending_per_account_idx ON identity.account_deletion_operations (user_id)
    WHERE state = 'processing';
CREATE INDEX account_deletion_pending_work_idx ON identity.account_deletion_operations (created_at, id)
    WHERE state = 'processing';
CREATE INDEX account_deletion_unused_receipts_idx ON identity.account_deletion_operations (expires_at, id)
    WHERE state = 'awaiting_confirmation' AND status_token_hash IS NOT NULL;
CREATE INDEX account_deletion_finished_receipts_idx ON identity.account_deletion_operations (decided_at, id)
    WHERE decided_at IS NOT NULL AND status_token_hash IS NOT NULL;

CREATE TABLE identity.account_deletion_outbox (
    event_id uuid PRIMARY KEY,
    operation_id uuid NOT NULL UNIQUE REFERENCES identity.account_deletion_operations (id),
    author_user_id uuid NOT NULL UNIQUE REFERENCES identity.users (id),
    event_type text NOT NULL DEFAULT 'identity.account.deleted' CHECK (event_type = 'identity.account.deleted'),
    event_version integer NOT NULL DEFAULT 1 CHECK (event_version = 1),
    aggregate_version integer NOT NULL DEFAULT 1 CHECK (aggregate_version = 1),
    occurred_at timestamptz NOT NULL,
    acknowledged_at timestamptz,
    lease_id uuid,
    lease_until timestamptz,
    CHECK ((lease_id IS NULL) = (lease_until IS NULL)),
    CHECK (acknowledged_at IS NULL OR lease_id IS NULL)
);

CREATE INDEX account_deletion_outbox_pending_idx ON identity.account_deletion_outbox (occurred_at, event_id)
    WHERE acknowledged_at IS NULL;

REVOKE ALL ON identity.account_deletion_operations, identity.account_deletion_outbox FROM PUBLIC, tropio_identity_runtime;
GRANT SELECT ON identity.account_deletion_operations, identity.account_deletion_outbox TO tropio_identity_runtime;
GRANT INSERT (id, user_id, session_id, expected_preview, status_token_hash, created_at, expires_at),
      UPDATE (expected_preview, status_token_hash, state, idempotency_key, decided_at, lease_id, lease_until)
    ON identity.account_deletion_operations TO tropio_identity_runtime;
GRANT INSERT (event_id, operation_id, author_user_id, occurred_at), UPDATE (lease_id, lease_until, acknowledged_at)
    ON identity.account_deletion_outbox TO tropio_identity_runtime;
