CREATE TABLE friend_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    first_user_id uuid GENERATED ALWAYS AS (least(sender_id, recipient_id)) STORED,
    second_user_id uuid GENERATED ALWAYS AS (greatest(sender_id, recipient_id)) STORED,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    resolved_action text CHECK (resolved_action IN ('accept', 'decline', 'revoke')),
    resolved_at timestamptz,
    CHECK (sender_id <> recipient_id),
    CHECK ((resolved_action IS NULL) = (resolved_at IS NULL)),
    CHECK (resolved_at IS NULL OR resolved_at >= created_at)
);

CREATE UNIQUE INDEX friend_requests_pending_pair_idx
    ON friend_requests (first_user_id, second_user_id) WHERE resolved_at IS NULL;
CREATE INDEX friend_requests_pair_idx ON friend_requests (first_user_id, second_user_id);
CREATE INDEX friend_requests_incoming_idx ON friend_requests (recipient_id, sender_id) WHERE resolved_at IS NULL;
CREATE INDEX friend_requests_sent_idx ON friend_requests (sender_id, recipient_id) WHERE resolved_at IS NULL;

GRANT SELECT, INSERT ON friend_requests TO tropio_social_runtime;
GRANT UPDATE (resolved_action, resolved_at) ON friend_requests TO tropio_social_runtime;
