CREATE TABLE poi_author_subscription_preferences (
    recipient_user_id uuid PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT true,
    enabled_position bigint NOT NULL DEFAULT 0 CHECK (enabled_position >= 0)
);

CREATE TABLE poi_author_publication_jobs (
    fact_id uuid PRIMARY KEY,
    poi_id uuid NOT NULL UNIQUE,
    author_id uuid NOT NULL,
    public_epoch uuid NOT NULL,
    first_published_at timestamptz NOT NULL,
    publication_position bigint NOT NULL CHECK (publication_position > 0),
    after_subscriber_id uuid,
    next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    outcome text CHECK (outcome IN ('completed', 'suppressed', 'expired'))
);

CREATE INDEX poi_author_publication_jobs_pending_idx
    ON poi_author_publication_jobs (next_attempt_at, fact_id)
    WHERE outcome IS NULL;

ALTER TABLE poi_notifications
    ADD COLUMN author_user_id uuid,
    DROP CONSTRAINT poi_notifications_check;

ALTER TABLE poi_notifications ADD CONSTRAINT poi_notifications_kind_check CHECK (
    (kind = 'poi_comment' AND comment_id IS NOT NULL AND position_revision_id IS NOT NULL
     AND activity_day IS NULL AND author_user_id IS NULL)
    OR (kind IN ('poi_likes', 'poi_trip_additions') AND activity_day IS NOT NULL AND comment_id IS NULL
        AND position_revision_id IS NULL AND author_user_id IS NULL)
    OR (kind = 'poi_author_first_publication' AND author_user_id IS NOT NULL AND recipient_user_id <> author_user_id
        AND comment_id IS NULL AND position_revision_id IS NULL AND activity_day IS NULL)
);

CREATE UNIQUE INDEX poi_notifications_first_author_publication_idx
    ON poi_notifications (recipient_user_id, poi_id) WHERE kind = 'poi_author_first_publication';

REVOKE ALL ON poi_author_subscription_preferences, poi_author_publication_jobs FROM tropio_notification_runtime;
GRANT SELECT, INSERT ON poi_author_subscription_preferences, poi_author_publication_jobs TO tropio_notification_runtime;
GRANT UPDATE (enabled, enabled_position) ON poi_author_subscription_preferences TO tropio_notification_runtime;
GRANT UPDATE (after_subscriber_id, next_attempt_at, attempts, outcome) ON poi_author_publication_jobs TO tropio_notification_runtime;

CREATE FUNCTION notification.pending_poi_author_publication_facts(maximum integer)
    RETURNS TABLE (fact_id uuid, poi_id uuid, author_id uuid, public_epoch uuid,
        first_published_at timestamptz, publication_position bigint)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT * FROM geo.pending_poi_author_publication_facts(maximum);
$$;

CREATE FUNCTION notification.acknowledge_poi_author_publication_facts(fact_ids uuid[]) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT geo.acknowledge_poi_author_publication_facts(fact_ids);
$$;

CREATE FUNCTION notification.lock_poi_author_publication(target_poi uuid, target_author uuid, epoch uuid)
    RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT geo.lock_poi_author_publication(target_poi, target_author, epoch);
$$;

CREATE FUNCTION notification.lock_poi_author_notification_target(target_poi uuid, target_author uuid, epoch uuid)
    RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT geo.lock_poi_author_notification_target(target_poi, target_author, epoch);
$$;

CREATE FUNCTION notification.poi_author_subscription_candidates(
    author_id uuid, publication_position bigint, after_subscriber_id uuid, maximum integer
) RETURNS TABLE (subscriber_user_id uuid, subscription_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT * FROM social.poi_author_subscription_candidates(author_id, publication_position, after_subscriber_id, maximum);
$$;

CREATE FUNCTION notification.lock_poi_author_subscription_if_active(
    subscriber_user_id uuid, author_id uuid, subscription_id uuid, publication_position bigint
) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT social.lock_poi_author_subscription_if_active(subscriber_user_id, author_id, subscription_id, publication_position);
$$;

REVOKE EXECUTE ON FUNCTION notification.pending_poi_author_publication_facts(integer),
    notification.acknowledge_poi_author_publication_facts(uuid[]), notification.lock_poi_author_publication(uuid, uuid, uuid),
    notification.lock_poi_author_notification_target(uuid, uuid, uuid),
    notification.poi_author_subscription_candidates(uuid, bigint, uuid, integer),
    notification.lock_poi_author_subscription_if_active(uuid, uuid, uuid, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notification.pending_poi_author_publication_facts(integer),
    notification.acknowledge_poi_author_publication_facts(uuid[]), notification.lock_poi_author_publication(uuid, uuid, uuid),
    notification.lock_poi_author_notification_target(uuid, uuid, uuid),
    notification.poi_author_subscription_candidates(uuid, bigint, uuid, integer),
    notification.lock_poi_author_subscription_if_active(uuid, uuid, uuid, bigint) TO tropio_notification_runtime;
