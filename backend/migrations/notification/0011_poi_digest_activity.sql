CREATE TABLE notification.poi_activity_outcomes (
    fact_id uuid PRIMARY KEY,
    outcome text NOT NULL CHECK (outcome IN ('counted', 'suppressed', 'expired')),
    notification_id uuid REFERENCES notification.poi_notifications (id),
    expires_at timestamptz NOT NULL,
    CHECK ((outcome = 'counted') = (notification_id IS NOT NULL))
);
CREATE INDEX poi_activity_outcomes_expiry_idx ON notification.poi_activity_outcomes (expires_at);

CREATE TABLE notification.poi_activity_contributions (
    fact_id uuid PRIMARY KEY,
    notification_id uuid NOT NULL REFERENCES notification.poi_notifications (id),
    poi_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('poi_likes', 'poi_trip_additions')),
    position_revision_id uuid,
    actor_keys text[] NOT NULL CHECK (cardinality(actor_keys) > 0),
    occurred_at timestamptz NOT NULL,
    CHECK ((kind = 'poi_likes') = (position_revision_id IS NOT NULL))
);
CREATE INDEX poi_activity_contributions_window_idx ON notification.poi_activity_contributions (
    poi_id, kind, position_revision_id, occurred_at
);
CREATE INDEX poi_activity_contributions_expiry_idx ON notification.poi_activity_contributions (occurred_at);
GRANT SELECT ON notification.poi_activity_outcomes, notification.poi_activity_contributions TO tropio_notification_runtime;

CREATE FUNCTION notification.expire_poi_digest_facts() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    now_at timestamptz;
BEGIN
    PERFORM pg_advisory_xact_lock(1746837265, 21);
    now_at := clock_timestamp();
    DELETE FROM notification.poi_activity_outcomes WHERE fact_id IN (
        SELECT fact_id FROM notification.poi_activity_outcomes WHERE expires_at <= now_at
        ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED
    );
    DELETE FROM notification.poi_activity_contributions WHERE fact_id IN (
        SELECT fact_id FROM notification.poi_activity_contributions WHERE occurred_at <= now_at - interval '192 hours'
        ORDER BY occurred_at LIMIT 1000 FOR UPDATE SKIP LOCKED
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION notification.expire_poi_digest_facts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notification.expire_poi_digest_facts() TO tropio_notification_runtime;

CREATE FUNCTION notification.process_poi_digest_facts(batch jsonb)
    RETURNS TABLE (fact_id uuid, outcome text)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    fact record;
    now_at timestamptz;
    activity_date date;
    digest_id uuid;
    source_active boolean;
BEGIN
    INSERT INTO notification.poi_activity_preferences (recipient_user_id)
    SELECT DISTINCT f."recipientId" FROM jsonb_to_recordset(batch) AS f("recipientId" uuid)
    ORDER BY f."recipientId" ON CONFLICT DO NOTHING;
    PERFORM p.recipient_user_id FROM notification.poi_activity_preferences p
    WHERE p.recipient_user_id IN (SELECT f."recipientId" FROM jsonb_to_recordset(batch) AS f("recipientId" uuid))
    ORDER BY p.recipient_user_id FOR UPDATE;
    PERFORM pg_advisory_xact_lock_shared(1746837265, 21);
    FOR fact IN
        SELECT f.* FROM jsonb_to_recordset(batch) AS f (
            "factId" uuid, kind text, "recipientId" uuid, "poiId" uuid, "publicEpoch" uuid, "occurredAt" timestamptz,
            "positionRevisionId" uuid, "actorKeys" text[]
        ) ORDER BY f."occurredAt", f."factId"
    LOOP
        fact_id := fact."factId";
        now_at := clock_timestamp();
        activity_date := (fact."occurredAt" AT TIME ZONE 'UTC')::date;
        IF activity_date >= (now_at AT TIME ZONE 'UTC')::date THEN
            CONTINUE;
        END IF;
        IF fact."occurredAt" + interval '168 hours' <= now_at THEN
            outcome := 'expired';
            RETURN NEXT;
            CONTINUE;
        END IF;
        SELECT o.outcome INTO outcome FROM notification.poi_activity_outcomes o WHERE o.fact_id = fact."factId";
        IF FOUND THEN
            RETURN NEXT;
            CONTINUE;
        END IF;

        source_active := false;
        IF EXISTS (
            SELECT FROM notification.poi_activity_preferences p
            WHERE p.recipient_user_id = fact."recipientId" AND p.enabled AND p.enabled_since < fact."occurredAt"
        ) THEN
            CASE fact.kind
                WHEN 'poi_likes' THEN
                    source_active := fact."positionRevisionId" IS NOT NULL
                        AND geo.lock_poi_digest_publication(fact."poiId", fact."recipientId", fact."publicEpoch", fact."positionRevisionId");
                    IF source_active THEN
                        source_active := social.lock_poi_digest_like_fact(fact."factId", fact."poiId", fact."recipientId",
                            fact."publicEpoch", fact."positionRevisionId", fact."occurredAt", fact."actorKeys");
                    END IF;
                WHEN 'poi_trip_additions' THEN
                    source_active := geo.lock_poi_digest_trip_fact(fact."factId", fact."poiId", fact."recipientId",
                        fact."publicEpoch", fact."occurredAt", fact."actorKeys");
                ELSE
                    RAISE EXCEPTION 'Unsupported POI digest fact kind';
            END CASE;
        END IF;

        now_at := clock_timestamp();
        IF fact."occurredAt" + interval '168 hours' <= now_at THEN
            outcome := 'expired';
            RETURN NEXT;
            CONTINUE;
        END IF;
        IF source_active IS NULL THEN
            CONTINUE;
        END IF;

        digest_id := NULL;
        IF source_active AND NOT EXISTS (
            SELECT FROM notification.poi_activity_contributions c
            WHERE c.poi_id = fact."poiId" AND c.kind = fact.kind
              AND ((fact."positionRevisionId" IS NULL AND c.position_revision_id IS NULL)
                   OR c.position_revision_id = fact."positionRevisionId")
              AND c.occurred_at > fact."occurredAt" - interval '24 hours'
              AND c.occurred_at < fact."occurredAt" + interval '24 hours'
              AND c.actor_keys && fact."actorKeys"
        ) THEN
            INSERT INTO notification.poi_notifications (recipient_user_id, poi_id, public_epoch, kind, activity_day)
            VALUES (fact."recipientId", fact."poiId", fact."publicEpoch", fact.kind, activity_date)
            ON CONFLICT DO NOTHING;
            SELECT n.id INTO digest_id FROM notification.poi_notifications n
            WHERE n.recipient_user_id = fact."recipientId" AND n.poi_id = fact."poiId" AND n.kind = fact.kind
              AND n.activity_day = activity_date AND n.public_epoch = fact."publicEpoch";
        END IF;

        IF digest_id IS NOT NULL THEN
            INSERT INTO notification.poi_activity_contributions (
                fact_id, notification_id, poi_id, kind, position_revision_id, actor_keys, occurred_at
            ) VALUES (fact."factId", digest_id, fact."poiId", fact.kind, fact."positionRevisionId", fact."actorKeys", fact."occurredAt");
            outcome := 'counted';
        ELSE
            outcome := 'suppressed';
        END IF;
        INSERT INTO notification.poi_activity_outcomes (fact_id, outcome, notification_id, expires_at)
        VALUES (fact."factId", outcome, digest_id, fact."occurredAt" + interval '168 hours');
        RETURN NEXT;
    END LOOP;
END;
$$;
REVOKE EXECUTE ON FUNCTION notification.process_poi_digest_facts(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notification.process_poi_digest_facts(jsonb) TO tropio_notification_runtime;

SELECT platform.activate_poi_integrity();
