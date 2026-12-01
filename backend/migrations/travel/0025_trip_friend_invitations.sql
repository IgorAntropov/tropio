CREATE TABLE trip_friend_invitations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id uuid NOT NULL REFERENCES trips (id),
    organizer_user_id uuid NOT NULL,
    recipient_user_id uuid NOT NULL,
    friendship_id uuid NOT NULL,
    candidate_version text NOT NULL CHECK (candidate_version ~ '^[0-9a-f]{64}$'),
    position bigint GENERATED ALWAYS AS IDENTITY,
    status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'accepted', 'declined', 'revoked', 'closed')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    resolved_at timestamptz,
    resolved_action text,
    result_status text,
    result_entry_id uuid,
    CHECK (organizer_user_id <> recipient_user_id),
    CHECK ((status = 'sent') = (resolved_at IS NULL)),
    CHECK (resolved_at >= created_at),
    CHECK ((CASE status
        WHEN 'accepted' THEN resolved_action IN ('apply', 'accept') AND result_status IN ('pending', 'joined')
            AND result_entry_id IS NOT NULL
        WHEN 'declined' THEN resolved_action = 'decline' AND result_status IS NULL AND result_entry_id IS NULL
        ELSE resolved_action IS NULL AND result_status IS NULL AND result_entry_id IS NULL
    END) IS TRUE)
);

CREATE UNIQUE INDEX trip_friend_invitations_active_idx
    ON trip_friend_invitations (trip_id, recipient_user_id) WHERE status = 'sent';

CREATE INDEX trip_friend_invitations_history_idx
    ON trip_friend_invitations (trip_id, recipient_user_id, position DESC);

CREATE TABLE trip_friend_invitation_commands (
    actor_user_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    action text NOT NULL CHECK (action IN ('send', 'respond')),
    trip_id uuid NOT NULL REFERENCES trips (id),
    target_id uuid NOT NULL,
    input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object'),
    invitation_id uuid NOT NULL REFERENCES trip_friend_invitations (id),
    PRIMARY KEY (actor_user_id, idempotency_key),
    CHECK (action <> 'respond' OR target_id = invitation_id)
);

CREATE TABLE trip_friend_invitation_facts (
    event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    invitation_id uuid NOT NULL UNIQUE REFERENCES trip_friend_invitations (id),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX trip_friend_invitation_facts_work_idx
    ON trip_friend_invitation_facts (occurred_at, event_id);

REVOKE UPDATE, DELETE ON trip_friend_invitations, trip_friend_invitation_commands FROM tropio_travel_runtime;
REVOKE UPDATE ON trip_friend_invitation_facts FROM tropio_travel_runtime;
REVOKE USAGE, SELECT ON SEQUENCE trip_friend_invitations_position_seq FROM tropio_travel_runtime;

GRANT SELECT, INSERT ON trip_friend_invitations, trip_friend_invitation_commands TO tropio_travel_runtime;
GRANT UPDATE (status, resolved_at, resolved_action, result_status, result_entry_id)
    ON trip_friend_invitations TO tropio_travel_runtime;
GRANT SELECT, INSERT, DELETE ON trip_friend_invitation_facts TO tropio_travel_runtime;
