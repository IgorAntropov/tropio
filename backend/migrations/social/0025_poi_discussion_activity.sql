CREATE TABLE poi_discussion_activity_facts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK (kind IN ('poi_likes', 'poi_comment')),
    recipient_id uuid NOT NULL,
    poi_id uuid NOT NULL,
    position_revision_id uuid NOT NULL,
    public_epoch uuid NOT NULL,
    actor_id uuid NOT NULL CHECK (actor_id <> recipient_id),
    comment_id uuid REFERENCES poi_comments (id),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((kind = 'poi_comment') = (comment_id IS NOT NULL))
);

CREATE UNIQUE INDEX poi_discussion_activity_likes_idx
    ON poi_discussion_activity_facts (poi_id, position_revision_id, actor_id) WHERE kind = 'poi_likes';
CREATE UNIQUE INDEX poi_discussion_activity_comments_idx
    ON poi_discussion_activity_facts (comment_id) WHERE kind = 'poi_comment';
CREATE INDEX poi_discussion_activity_pending_idx
    ON poi_discussion_activity_facts (kind, occurred_at, id);

GRANT SELECT, INSERT, DELETE ON poi_discussion_activity_facts TO tropio_social_runtime;
