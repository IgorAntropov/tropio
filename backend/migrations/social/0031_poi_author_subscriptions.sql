CREATE TABLE social.poi_author_subscriptions (
    subscription_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    subscriber_user_id uuid NOT NULL,
    author_id uuid NOT NULL,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    started_position bigint NOT NULL CHECK (started_position > 0),
    ended_at timestamptz CHECK (ended_at >= started_at),
    CHECK (subscriber_user_id <> author_id)
);

CREATE UNIQUE INDEX poi_author_subscriptions_active_pair_idx
    ON social.poi_author_subscriptions (subscriber_user_id, author_id)
    WHERE ended_at IS NULL;

CREATE INDEX poi_author_subscriptions_account_page_idx
    ON social.poi_author_subscriptions (subscriber_user_id, started_at DESC, author_id DESC)
    WHERE ended_at IS NULL;

CREATE INDEX poi_author_subscriptions_author_page_idx
    ON social.poi_author_subscriptions (author_id, subscriber_user_id)
    INCLUDE (subscription_id, started_position) WHERE ended_at IS NULL;

REVOKE ALL ON social.poi_author_subscriptions FROM PUBLIC, tropio_social_runtime;
GRANT SELECT, INSERT, UPDATE (ended_at) ON social.poi_author_subscriptions TO tropio_social_runtime;

CREATE TABLE social.local_demo_poi_author_subscription_seeds (
    subscriber_user_id uuid NOT NULL,
    seed_id uuid NOT NULL,
    PRIMARY KEY (subscriber_user_id, seed_id)
);

REVOKE ALL ON social.local_demo_poi_author_subscription_seeds FROM PUBLIC, tropio_social_runtime;
GRANT INSERT ON social.local_demo_poi_author_subscription_seeds TO tropio_social_runtime;

CREATE FUNCTION social.poi_author_subscription_pair_key(subscriber_id uuid, target_author_id uuid) RETURNS bigint
    LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
    SELECT hashtextextended(concat_ws(':', 'social.poi_author_subscription', subscriber_id, target_author_id), 0);
$$;

CREATE FUNCTION social.poi_author_subscription_candidates(
    author_id uuid, publication_position bigint, after_subscriber_id uuid, maximum integer
) RETURNS TABLE (subscriber_user_id uuid, subscription_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT s.subscriber_user_id, s.subscription_id
    FROM social.poi_author_subscriptions s
    WHERE s.author_id = $1 AND s.ended_at IS NULL AND s.started_position < $2
      AND ($3 IS NULL OR s.subscriber_user_id > $3)
    ORDER BY s.subscriber_user_id
    LIMIT least(greatest(coalesce($4, 0), 0), 100);
$$;

CREATE FUNCTION social.lock_poi_author_subscription_if_active(
    subscriber_user_id uuid, author_id uuid, subscription_id uuid, publication_position bigint
) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM pg_advisory_xact_lock_shared(social.poi_author_subscription_pair_key($1, $2));
    RETURN EXISTS (
        SELECT FROM social.poi_author_subscriptions s
        WHERE (s.subscriber_user_id, s.author_id, s.subscription_id) = ($1, $2, $3)
          AND s.ended_at IS NULL AND s.started_position < $4
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION social.poi_author_subscription_candidates(uuid, bigint, uuid, integer),
    social.lock_poi_author_subscription_if_active(uuid, uuid, uuid, bigint) FROM PUBLIC, tropio_social_runtime;
REVOKE EXECUTE ON FUNCTION social.poi_author_subscription_pair_key(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION social.poi_author_subscription_pair_key(uuid, uuid) TO tropio_social_runtime;
GRANT USAGE ON SCHEMA social TO tropio_notification_owner;
GRANT EXECUTE ON FUNCTION social.poi_author_subscription_candidates(uuid, bigint, uuid, integer),
    social.lock_poi_author_subscription_if_active(uuid, uuid, uuid, bigint) TO tropio_notification_owner;
