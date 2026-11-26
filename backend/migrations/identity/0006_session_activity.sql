ALTER TABLE identity.sessions ADD COLUMN last_active_at timestamptz;

GRANT UPDATE (last_active_at) ON identity.sessions TO tropio_identity_runtime;
