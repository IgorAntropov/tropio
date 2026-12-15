DO $contract$
DECLARE
    service text;
    runtime text;
    other_service text;
    domain_table text;
BEGIN
    IF to_regtype('public.geometry') IS NULL THEN
        RAISE EXCEPTION 'PostGIS geometry is unavailable';
    END IF;

    IF NOT has_table_privilege('tropio_travel_runtime', 'travel.completion_outbox_events', 'SELECT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.completion_outbox_events', 'INSERT')
        OR NOT has_column_privilege('tropio_travel_runtime', 'travel.completion_outbox_events', 'published_at', 'UPDATE')
        OR NOT has_column_privilege('tropio_travel_runtime', 'travel.completion_outbox_events', 'attempt_count', 'UPDATE')
        OR NOT has_column_privilege('tropio_travel_runtime', 'travel.completion_outbox_events', 'next_attempt_at', 'UPDATE')
        OR has_column_privilege('tropio_travel_runtime', 'travel.completion_outbox_events', 'envelope', 'UPDATE')
        OR has_column_privilege('tropio_travel_runtime', 'travel.completion_outbox_events', 'expired_at', 'UPDATE')
        OR has_table_privilege('tropio_travel_runtime', 'travel.completion_outbox_events', 'DELETE')
        OR NOT has_function_privilege('tropio_travel_runtime', 'travel.prune_completion_outbox()', 'EXECUTE')
        OR has_function_privilege('tropio_social_runtime', 'travel.prune_completion_outbox()', 'EXECUTE')
    THEN
        RAISE EXCEPTION 'Unexpected Travel completion outbox grants';
    END IF;

    FOREACH service IN ARRAY ARRAY['identity', 'travel', 'geo', 'social', 'analytics', 'notification', 'commerce'] LOOP
        runtime := format('tropio_%s_runtime', service);
        domain_table := CASE service
            WHEN 'identity' THEN 'users'
            WHEN 'travel' THEN 'trips'
            WHEN 'geo' THEN 'route_geometries'
            WHEN 'social' THEN 'organizer_ratings'
            WHEN 'notification' THEN 'notifications'
            WHEN 'commerce' THEN 'organizations'
            ELSE 'inbox'
        END;

        IF NOT has_schema_privilege(runtime, service, 'USAGE')
            OR has_schema_privilege(runtime, service, 'CREATE')
            OR NOT has_table_privilege(runtime, format('%I.%I', service, domain_table), 'SELECT')
            OR NOT has_table_privilege(runtime, format('%I.%I', service, domain_table), 'INSERT')
            OR has_schema_privilege(runtime, 'tropio_migrations', 'USAGE')
        THEN
            RAISE EXCEPTION 'Unexpected domain or migration grants for %', runtime;
        END IF;

        FOREACH other_service IN ARRAY ARRAY['identity', 'travel', 'geo', 'social', 'analytics', 'notification', 'messaging', 'commerce'] LOOP
            IF service <> other_service AND (
                (has_schema_privilege(runtime, other_service, 'USAGE') AND NOT (
                    service = 'social' AND other_service = 'geo'
                        AND to_regprocedure('geo.lock_poi_rating_context(uuid,uuid,uuid)') IS NOT NULL
                ))
                OR (has_schema_privilege(format('tropio_%s_owner', service), other_service, 'USAGE') AND NOT (
                    (service = 'geo' AND other_service = 'travel'
                        AND (to_regprocedure('travel.lock_poi_digest_trip_readiness(uuid)') IS NOT NULL
                            OR to_regprocedure('travel.lock_poi_rating_trip_access(uuid,uuid)') IS NOT NULL))
                    OR (service = 'travel' AND other_service = 'commerce'
                        AND to_regprocedure('commerce.lock_poi_rating_departure_access(uuid,uuid)') IS NOT NULL)
                    OR (service = 'notification' AND other_service = 'geo'
                        AND to_regprocedure('geo.lock_poi_digest_trip_fact(uuid,uuid,uuid,uuid,timestamptz,text[])') IS NOT NULL)
                    OR (service = 'notification' AND other_service = 'social'
                        AND to_regprocedure('social.lock_poi_digest_like_fact(uuid,uuid,uuid,uuid,uuid,timestamptz,text[])') IS NOT NULL)
                ))
            ) THEN
                RAISE EXCEPTION 'Cross-service schema privileges for % on %', service, other_service;
            END IF;
        END LOOP;

        IF NOT EXISTS (
            SELECT 1
            FROM pg_namespace AS n
            JOIN pg_roles AS r ON r.oid = n.nspowner
            WHERE n.nspname = service AND r.rolname = format('tropio_%s_owner', service)
        ) THEN
            RAISE EXCEPTION 'Unexpected schema owner for %', service;
        END IF;
    END LOOP;

    IF EXISTS (
        WITH allowed(caller, source_schema, validator) AS (VALUES
            ('tropio_geo_owner', 'travel', 'travel.lock_poi_digest_trip_readiness(uuid)'),
            ('tropio_geo_owner', 'travel', 'travel.lock_poi_rating_trip_access(uuid,uuid)'),
            ('tropio_travel_owner', 'commerce', 'commerce.lock_poi_rating_departure_access(uuid,uuid)'),
            ('tropio_social_runtime', 'geo', 'geo.lock_poi_rating_context(uuid,uuid,uuid)'),
            ('tropio_notification_owner', 'geo', 'geo.lock_poi_digest_publication(uuid,uuid,uuid,uuid)'),
            ('tropio_notification_owner', 'geo', 'geo.lock_poi_digest_trip_fact(uuid,uuid,uuid,uuid,timestamptz,text[])'),
            ('tropio_notification_owner', 'social', 'social.lock_poi_digest_like_fact(uuid,uuid,uuid,uuid,uuid,timestamptz,text[])'),
            ('tropio_notification_owner', 'geo', 'geo.pending_poi_author_publication_facts(integer)'),
            ('tropio_notification_owner', 'geo', 'geo.acknowledge_poi_author_publication_facts(uuid[])'),
            ('tropio_notification_owner', 'geo', 'geo.lock_poi_author_publication(uuid,uuid,uuid)'),
            ('tropio_notification_owner', 'geo', 'geo.lock_poi_author_notification_target(uuid,uuid,uuid)'),
            ('tropio_notification_owner', 'social', 'social.poi_author_subscription_candidates(uuid,bigint,uuid,integer)'),
            ('tropio_notification_owner', 'social', 'social.lock_poi_author_subscription_if_active(uuid,uuid,uuid,bigint)')
        )
        SELECT FROM allowed
        JOIN pg_proc fn ON fn.oid = to_regprocedure(allowed.validator)
        WHERE NOT fn.prosecdef OR NOT has_schema_privilege(allowed.caller, allowed.source_schema, 'USAGE')
            OR NOT has_function_privilege(allowed.caller, fn.oid, 'EXECUTE')
            OR has_schema_privilege(allowed.caller, allowed.source_schema, 'CREATE')
            OR EXISTS (
                SELECT FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
                WHERE n.nspname = allowed.source_schema AND t.relkind IN ('r', 'v', 'm', 'f', 'p')
                  AND (has_table_privilege(allowed.caller, t.oid, 'SELECT,INSERT,UPDATE,DELETE')
                      OR has_any_column_privilege(allowed.caller, t.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))
            ) OR EXISTS (
                SELECT FROM pg_proc extra JOIN pg_namespace n ON n.oid = extra.pronamespace
                WHERE n.nspname = allowed.source_schema AND has_function_privilege(allowed.caller, extra.oid, 'EXECUTE')
                  AND NOT EXISTS (
                      SELECT FROM allowed permitted
                      WHERE permitted.caller = allowed.caller
                        AND permitted.source_schema = allowed.source_schema
                        AND to_regprocedure(permitted.validator) = extra.oid
                  )
            )
    ) THEN
        RAISE EXCEPTION 'Unexpected grants for POI source validation';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_constraint AS constraint_row
        JOIN pg_class AS child ON child.oid = constraint_row.conrelid
        JOIN pg_namespace AS child_schema ON child_schema.oid = child.relnamespace
        JOIN pg_class AS parent ON parent.oid = constraint_row.confrelid
        WHERE constraint_row.contype = 'f'
            AND child_schema.nspname IN ('identity', 'travel', 'geo', 'social', 'analytics', 'notification', 'commerce')
            AND child.relnamespace <> parent.relnamespace
    ) THEN
        RAISE EXCEPTION 'A domain foreign key crosses service schemas';
    END IF;

    IF to_regclass('commerce.departure_payment_attempts') IS NULL
        OR to_regclass('travel.paid_participation_receipts') IS NULL
    THEN
        RAISE EXCEPTION 'Paid participation migrations are missing';
    END IF;

    IF NOT has_table_privilege('tropio_commerce_runtime', 'commerce.departure_payment_attempts', 'INSERT')
        OR has_column_privilege('tropio_commerce_runtime', 'commerce.departure_payment_attempts', 'amount_minor', 'UPDATE')
        OR has_column_privilege('tropio_commerce_runtime', 'commerce.departure_orders', 'currency', 'UPDATE')
        OR has_column_privilege('tropio_commerce_runtime', 'commerce.departure_payment_provider_events', 'fingerprint', 'UPDATE')
        OR NOT has_column_privilege('tropio_commerce_runtime', 'commerce.seat_confirmation_outbox', 'state', 'UPDATE')
        OR has_column_privilege('tropio_commerce_runtime', 'commerce.seat_confirmation_outbox', 'envelope', 'UPDATE')
        OR has_table_privilege('tropio_travel_runtime', 'commerce.seat_confirmation_outbox', 'INSERT,UPDATE,DELETE')
        OR has_table_privilege('tropio_commerce_runtime', 'travel.paid_participation_receipts', 'INSERT,UPDATE,DELETE')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.paid_participation_receipts', 'INSERT')
        OR has_table_privilege('tropio_travel_runtime', 'travel.paid_participation_receipts', 'UPDATE,DELETE,TRUNCATE')
    THEN
        RAISE EXCEPTION 'Unexpected paid participation privileges';
    END IF;

    IF to_regclass('travel.paid_departure_publications') IS NULL OR NOT EXISTS (
        SELECT FROM information_schema.columns WHERE table_schema = 'commerce' AND table_name = 'departure_inventory'
          AND column_name = 'publication_id'
    ) THEN
        RAISE EXCEPTION 'Paid departure publication migrations are missing';
    END IF;

    IF NOT has_table_privilege('tropio_travel_runtime', 'travel.paid_departure_publications', 'INSERT')
        OR has_column_privilege('tropio_travel_runtime', 'travel.paid_departure_publications', 'price_minor', 'UPDATE')
        OR has_table_privilege('tropio_travel_runtime', 'travel.paid_departure_publications', 'DELETE,TRUNCATE')
        OR has_table_privilege('tropio_commerce_runtime', 'travel.paid_departure_publications', 'SELECT,INSERT,UPDATE')
        OR has_table_privilege('tropio_travel_runtime', 'commerce.departure_inventory', 'SELECT,INSERT,UPDATE')
        OR has_column_privilege('tropio_commerce_runtime', 'commerce.departure_inventory', 'publication_id', 'UPDATE')
    THEN
        RAISE EXCEPTION 'Unexpected paid departure publication privileges';
    END IF;

    IF NOT EXISTS (
        SELECT FROM information_schema.columns WHERE table_schema = 'commerce' AND table_name = 'departure_orders'
          AND column_name = 'publication_id'
    ) OR has_column_privilege('tropio_commerce_runtime', 'commerce.departure_orders', 'publication_id', 'UPDATE') THEN
        RAISE EXCEPTION 'Missing or mutable order publication references';
    END IF;

    IF NOT has_column_privilege('tropio_commerce_runtime', 'commerce.organization_members', 'enabled', 'UPDATE')
        OR has_column_privilege('tropio_commerce_runtime', 'commerce.organization_members', 'role', 'UPDATE')
        OR has_table_privilege('tropio_commerce_runtime', 'commerce.organization_members', 'DELETE,TRUNCATE')
        OR NOT has_table_privilege('tropio_commerce_runtime', 'commerce.organization_audit_events', 'INSERT')
        OR has_table_privilege('tropio_commerce_runtime', 'commerce.organization_audit_events', 'UPDATE,DELETE,TRUNCATE')
        OR NOT has_table_privilege('tropio_commerce_runtime', 'commerce.departure_series', 'INSERT')
        OR has_table_privilege('tropio_commerce_runtime', 'commerce.departure_series', 'UPDATE,DELETE,TRUNCATE')
        OR NOT has_column_privilege('tropio_commerce_runtime', 'commerce.departure_series_dates', 'state', 'UPDATE')
        OR NOT has_column_privilege('tropio_commerce_runtime', 'commerce.departure_series_dates', 'departure', 'UPDATE')
        OR has_column_privilege('tropio_commerce_runtime', 'commerce.departure_series_dates', 'creation_key', 'UPDATE')
        OR has_table_privilege('tropio_travel_runtime', 'commerce.departure_series', 'SELECT')
        OR NOT has_table_privilege('tropio_commerce_runtime', 'commerce.departure_orders', 'SELECT')
        OR NOT has_table_privilege('tropio_commerce_runtime', 'commerce.departure_orders', 'INSERT')
        OR NOT has_column_privilege('tropio_commerce_runtime', 'commerce.departure_inventory', 'active', 'UPDATE')
        OR has_column_privilege('tropio_commerce_runtime', 'commerce.departure_inventory', 'price_minor', 'UPDATE')
        OR has_column_privilege('tropio_commerce_runtime', 'commerce.departure_inventory', 'offer_revision_id', 'UPDATE')
        OR NOT has_column_privilege('tropio_commerce_runtime', 'commerce.departure_orders', 'state', 'UPDATE')
        OR has_column_privilege('tropio_commerce_runtime', 'commerce.departure_orders', 'amount_minor', 'UPDATE')
        OR has_table_privilege('tropio_commerce_runtime', 'commerce.departure_order_commands', 'UPDATE,DELETE,TRUNCATE')
        OR has_table_privilege('tropio_travel_runtime', 'commerce.departure_orders', 'SELECT')
        OR has_schema_privilege('tropio_messaging_runtime', 'commerce', 'USAGE')
    THEN
        RAISE EXCEPTION 'Unexpected Commerce privileges';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM geometry_columns
        WHERE f_table_schema = 'geo' AND f_table_name = 'tracks'
            AND f_geometry_column = 'geom' AND type = 'LINESTRING' AND srid = 4326
    ) THEN
        RAISE EXCEPTION 'Track geometry does not match the GIS contract';
    END IF;

    IF (SELECT count(*) FROM travel.trip_lifecycle_rollout) <> 1
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_lifecycle_rollout', 'SELECT')
        OR has_table_privilege('tropio_travel_runtime', 'travel.trip_lifecycle_rollout', 'INSERT,UPDATE,DELETE')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.automatic_trip_schedule', 'SELECT')
    THEN
        RAISE EXCEPTION 'Invalid automatic trip lifecycle rollout privileges or configuration';
    END IF;

    IF NOT has_column_privilege('tropio_notification_runtime', 'notification.notifications', 'read_at', 'UPDATE')
        OR has_column_privilege('tropio_notification_runtime', 'notification.notifications', 'meeting_at', 'UPDATE')
        OR has_column_privilege('tropio_notification_runtime', 'notification.notifications', 'application_id', 'UPDATE')
        OR has_table_privilege('tropio_notification_runtime', 'notification.notifications', 'DELETE')
    THEN
        RAISE EXCEPTION 'Unexpected notification runtime grants';
    END IF;

    FOREACH domain_table IN ARRAY ARRAY[
        'feed_comment_reports', 'feed_comment_report_decisions', 'feed_entry_report_decisions', 'hidden_feed_entries',
        'trip_review_rating_changes', 'trip_review_reports', 'trip_review_report_decisions', 'trip_review_replies'
    ] LOOP
        IF NOT has_table_privilege('tropio_social_runtime', format('social.%I', domain_table), 'SELECT')
            OR NOT has_table_privilege('tropio_social_runtime', format('social.%I', domain_table), 'INSERT')
            OR has_table_privilege('tropio_social_runtime', format('social.%I', domain_table), 'UPDATE,DELETE,TRUNCATE')
            OR has_table_privilege('tropio_identity_runtime', format('social.%I', domain_table), 'SELECT')
            OR has_table_privilege('tropio_travel_runtime', format('social.%I', domain_table), 'SELECT')
        THEN
            RAISE EXCEPTION 'Unexpected Social moderation grants for %', domain_table;
        END IF;
    END LOOP;

    IF NOT has_column_privilege('tropio_social_runtime', 'social.trip_review_replies', 'hidden_at', 'UPDATE')
        OR has_column_privilege('tropio_social_runtime', 'social.trip_review_replies', 'reply_text', 'UPDATE')
        OR NOT has_table_privilege('tropio_social_runtime', 'social.trip_review_useful', 'SELECT')
        OR NOT has_table_privilege('tropio_social_runtime', 'social.trip_review_useful', 'INSERT')
        OR NOT has_table_privilege('tropio_social_runtime', 'social.trip_review_useful', 'DELETE')
        OR has_table_privilege('tropio_social_runtime', 'social.trip_review_useful', 'UPDATE,TRUNCATE')
        OR has_table_privilege('tropio_identity_runtime', 'social.trip_review_useful', 'SELECT')
        OR has_table_privilege('tropio_travel_runtime', 'social.trip_review_useful', 'SELECT')
    THEN
        RAISE EXCEPTION 'Unexpected trip review discussion grants';
    END IF;

    IF NOT has_table_privilege('tropio_social_runtime', 'social.trip_reviews', 'SELECT')
        OR NOT has_table_privilege('tropio_social_runtime', 'social.trip_reviews', 'INSERT')
        OR has_table_privilege('tropio_social_runtime', 'social.trip_reviews', 'UPDATE,DELETE,TRUNCATE')
        OR has_column_privilege('tropio_social_runtime', 'social.trip_reviews', 'trip_id', 'UPDATE')
        OR has_column_privilege('tropio_social_runtime', 'social.trip_reviews', 'author_id', 'UPDATE')
        OR NOT has_column_privilege('tropio_social_runtime', 'social.trip_reviews', 'stars', 'UPDATE')
        OR NOT has_column_privilege('tropio_social_runtime', 'social.trip_reviews', 'review_text', 'UPDATE')
        OR NOT has_column_privilege('tropio_social_runtime', 'social.trip_reviews', 'text_hidden_at', 'UPDATE')
        OR has_table_privilege('tropio_travel_runtime', 'social.trip_reviews', 'SELECT')
        OR has_table_privilege('tropio_identity_runtime', 'social.trip_reviews', 'SELECT')
    THEN
        RAISE EXCEPTION 'Unexpected trip review runtime grants';
    END IF;

    IF NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_application_email_facts', 'SELECT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_application_email_facts', 'INSERT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_application_email_facts', 'DELETE')
        OR NOT has_column_privilege('tropio_notification_runtime', 'notification.application_email_preferences', 'enabled_at', 'UPDATE')
        OR NOT has_column_privilege('tropio_notification_runtime', 'notification.application_email_deliveries', 'status', 'UPDATE')
        OR has_column_privilege('tropio_notification_runtime', 'notification.application_email_deliveries', 'recipient_user_id', 'UPDATE')
    THEN
        RAISE EXCEPTION 'Unexpected application email runtime grants';
    END IF;

    IF NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_participant_confirmation_facts', 'SELECT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_participant_confirmation_facts', 'INSERT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_participant_confirmation_facts', 'DELETE')
        OR has_table_privilege('tropio_travel_runtime', 'travel.trip_participant_confirmation_facts', 'UPDATE')
        OR has_table_privilege('tropio_notification_runtime', 'travel.trip_participant_confirmation_facts', 'SELECT')
    THEN
        RAISE EXCEPTION 'Unexpected participation confirmation runtime grants';
    END IF;

    IF NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_application_decline_facts', 'SELECT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_application_decline_facts', 'INSERT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_application_decline_facts', 'DELETE')
        OR has_table_privilege('tropio_travel_runtime', 'travel.trip_application_decline_facts', 'UPDATE')
        OR has_table_privilege('tropio_notification_runtime', 'travel.trip_application_decline_facts', 'SELECT')
    THEN
        RAISE EXCEPTION 'Unexpected application decline runtime grants';
    END IF;

    IF NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_participant_removal_facts', 'SELECT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_participant_removal_facts', 'INSERT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_participant_removal_facts', 'DELETE')
        OR has_table_privilege('tropio_travel_runtime', 'travel.trip_participant_removal_facts', 'UPDATE')
        OR has_table_privilege('tropio_notification_runtime', 'travel.trip_participant_removal_facts', 'SELECT')
    THEN
        RAISE EXCEPTION 'Unexpected participant removal runtime grants';
    END IF;

    IF to_regclass('travel.trip_friend_invitations') IS NULL
        OR to_regclass('travel.trip_friend_invitation_commands') IS NULL
        OR to_regclass('travel.trip_friend_invitation_facts') IS NULL THEN
        RAISE EXCEPTION 'Missing addressed invitation relations';
    END IF;

    IF NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_completion_revocations', 'SELECT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_completion_revocations', 'INSERT')
        OR has_table_privilege('tropio_travel_runtime', 'travel.trip_completion_revocations', 'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.active_trip_completions', 'SELECT')
        OR has_table_privilege('tropio_travel_runtime', 'travel.active_trip_completions', 'INSERT,UPDATE,DELETE')
        OR NOT has_table_privilege('tropio_social_runtime', 'social.completion_feed_entries', 'SELECT')
        OR NOT has_table_privilege('tropio_social_runtime', 'social.completion_feed_entries', 'INSERT')
        OR has_table_privilege('tropio_social_runtime', 'social.completion_feed_entries', 'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_table_privilege('tropio_social_runtime', 'travel.trip_completion_revocations', 'SELECT')
        OR has_table_privilege('tropio_travel_runtime', 'social.completion_feed_entries', 'SELECT')
    THEN
        RAISE EXCEPTION 'Unexpected completion read-model runtime grants';
    END IF;

    IF NOT has_table_privilege('tropio_social_runtime', 'social.trip_completion_facts', 'SELECT')
        OR NOT has_table_privilege('tropio_social_runtime', 'social.trip_completion_facts', 'INSERT')
        OR NOT has_column_privilege('tropio_social_runtime', 'social.trip_completion_facts', 'fact_version', 'UPDATE')
        OR has_column_privilege('tropio_social_runtime', 'social.trip_completion_facts', 'participant_id', 'UPDATE')
        OR has_table_privilege('tropio_social_runtime', 'social.trip_completion_facts', 'DELETE,TRUNCATE')
        OR NOT has_column_privilege('tropio_social_runtime', 'social.trip_completion_progress', 'organizing_count', 'UPDATE')
        OR has_column_privilege('tropio_social_runtime', 'social.trip_completion_progress', 'user_id', 'UPDATE')
        OR has_table_privilege('tropio_social_runtime', 'social.trip_completion_inbox', 'UPDATE,DELETE,TRUNCATE')
        OR has_table_privilege('tropio_social_runtime', 'social.trip_completion_conflicts', 'UPDATE,DELETE,TRUNCATE')
        OR has_table_privilege('tropio_travel_runtime', 'social.trip_completion_facts', 'SELECT')
        OR has_table_privilege('tropio_social_runtime', 'travel.trip_completions', 'SELECT')
    THEN
        RAISE EXCEPTION 'Unexpected Social completion projection grants';
    END IF;

    IF NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_friend_invitations', 'SELECT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_friend_invitations', 'INSERT')
        OR has_table_privilege('tropio_travel_runtime', 'travel.trip_friend_invitations', 'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR EXISTS (
            SELECT FROM information_schema.columns
            WHERE table_schema = 'travel' AND table_name = 'trip_friend_invitations'
                AND has_column_privilege('tropio_travel_runtime', 'travel.trip_friend_invitations', column_name, 'UPDATE')
                    IS DISTINCT FROM (column_name IN ('status', 'resolved_at', 'resolved_action', 'result_status', 'result_entry_id'))
        )
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_friend_invitation_commands', 'SELECT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_friend_invitation_commands', 'INSERT')
        OR has_table_privilege('tropio_travel_runtime', 'travel.trip_friend_invitation_commands', 'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_friend_invitation_facts', 'SELECT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_friend_invitation_facts', 'INSERT')
        OR NOT has_table_privilege('tropio_travel_runtime', 'travel.trip_friend_invitation_facts', 'DELETE')
        OR has_table_privilege('tropio_travel_runtime', 'travel.trip_friend_invitation_facts', 'UPDATE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_table_privilege('tropio_notification_runtime', 'travel.trip_friend_invitation_facts', 'SELECT')
        OR has_table_privilege('tropio_social_runtime', 'travel.trip_friend_invitations', 'SELECT')
    THEN
        RAISE EXCEPTION 'Unexpected addressed invitation runtime grants';
    END IF;
END;
$contract$;

SET LOCAL ROLE tropio_identity_runtime;

DO $$
DECLARE
    active_avatar uuid;
BEGIN
    IF (SELECT count(*)
        FROM identity.avatar_assets assets
        JOIN identity.avatar_collections collections ON collections.id = assets.collection_id
        WHERE assets.active AND collections.status = 'active') <> 12 THEN
        RAISE EXCEPTION 'Identity assets are incomplete';
    END IF;

    SELECT id INTO STRICT active_avatar FROM identity.avatar_assets WHERE object_key = 'avatars/avatar_01.png';
    INSERT INTO identity.users (display_name, email_normalized, avatar_asset_id)
    VALUES ('Test', 'test@example.test', active_avatar);
    INSERT INTO identity.users (display_name) VALUES ('OAuth profile 1'), ('OAuth profile 2');

    BEGIN
        INSERT INTO identity.users (display_name, email_normalized) VALUES ('Duplicate', 'test@example.test');
        RAISE EXCEPTION 'Expected a duplicate email rejection';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO identity.users (display_name, avatar_asset_id, custom_avatar_object_key)
        VALUES ('Both avatars', active_avatar, 'custom/avatar.png');
        RAISE EXCEPTION 'Expected avatar reference exclusivity';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END
$$;

RESET ROLE;
SET LOCAL ROLE tropio_travel_runtime;

DO $catalog$
BEGIN
    IF EXISTS (
        SELECT FROM (VALUES
            ('RU-TOM', 82.90, 58.31),
            ('RU-NVS', 82.92, 55.03),
            ('RU-MOW', 37.62, 55.75),
            ('RU-MOS', 38.14, 55.09)
        ) AS locality(region, lon, lat)
        WHERE (SELECT array_agg(r.code ORDER BY r.code)
               FROM travel.catalog_regions r
               WHERE public.ST_Covers(r.boundary, public.ST_SetSRID(public.ST_MakePoint(locality.lon, locality.lat), 4326))
              ) IS DISTINCT FROM ARRAY[locality.region]
    ) THEN
        RAISE EXCEPTION 'A published starting point does not resolve to its administrative region';
    END IF;

    IF EXISTS (
        SELECT FROM (VALUES ('catalog_regions'), ('catalog_difficulties'), ('catalog_difficulty_aliases')) AS reference(name)
        WHERE has_table_privilege(current_user, 'travel.' || reference.name, 'INSERT,UPDATE,DELETE')
    ) THEN
        RAISE EXCEPTION 'A system catalog dictionary permits runtime writes';
    END IF;
END;
$catalog$;

DO $friend_invitations$
DECLARE
    organizer uuid := gen_random_uuid();
    recipient uuid := gen_random_uuid();
    friendship uuid := gen_random_uuid();
    invited_trip uuid := gen_random_uuid();
    other_trip uuid := gen_random_uuid();
    first_invitation uuid;
    next_invitation uuid;
    first_position bigint;
    next_position bigint;
    command_key uuid := gen_random_uuid();
    fact_id uuid;
BEGIN
    INSERT INTO travel.trips (id, owner_user_id, created_by_user_id, title)
    VALUES (invited_trip, organizer, organizer, 'Addressed invitation'), (other_trip, organizer, organizer, 'Other addressed invitation');

    INSERT INTO travel.trip_friend_invitations (trip_id, organizer_user_id, recipient_user_id, friendship_id, candidate_version)
    VALUES (invited_trip, organizer, recipient, friendship, repeat('a', 64))
    RETURNING id, position INTO first_invitation, first_position;

    BEGIN
        INSERT INTO travel.trip_friend_invitations (trip_id, organizer_user_id, recipient_user_id, friendship_id, candidate_version)
        VALUES (invited_trip, organizer, recipient, gen_random_uuid(), repeat('a', 64));
        RAISE EXCEPTION 'Expected one active addressed invitation per trip and recipient';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO travel.trip_friend_invitations (trip_id, organizer_user_id, recipient_user_id, friendship_id, candidate_version)
        VALUES (other_trip, organizer, recipient, friendship, repeat('A', 64));
        RAISE EXCEPTION 'Expected invalid candidate version to be rejected';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        UPDATE travel.trip_friend_invitations SET status = 'accepted', resolved_at = clock_timestamp()
        WHERE id = first_invitation;
        RAISE EXCEPTION 'Expected accepted invitation without a result to be rejected';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    INSERT INTO travel.trip_friend_invitation_commands (actor_user_id, idempotency_key, action, trip_id, target_id, input, invitation_id)
    VALUES (organizer, command_key, 'send', invited_trip, recipient, jsonb_build_object('candidate_version', repeat('a', 64)), first_invitation);

    INSERT INTO travel.trip_friend_invitation_facts (invitation_id) VALUES (first_invitation) RETURNING event_id INTO fact_id;

    BEGIN
        INSERT INTO travel.trip_friend_invitation_facts (invitation_id) VALUES (first_invitation);
        RAISE EXCEPTION 'Expected one creation fact per invitation';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    UPDATE travel.trip_friend_invitations SET status = 'declined', resolved_at = clock_timestamp(), resolved_action = 'decline'
    WHERE id = first_invitation;
    INSERT INTO travel.trip_friend_invitations (trip_id, organizer_user_id, recipient_user_id, friendship_id, candidate_version)
    VALUES (invited_trip, organizer, recipient, friendship, repeat('b', 64))
    RETURNING id, position INTO next_invitation, next_position;

    IF next_invitation = first_invitation OR next_position <= first_position THEN
        RAISE EXCEPTION 'The next invitation must have a distinct UUID and follow the first';
    END IF;

    INSERT INTO travel.trip_friend_invitations (trip_id, organizer_user_id, recipient_user_id, friendship_id, candidate_version)
    VALUES (other_trip, organizer, recipient, friendship, repeat('a', 64)) RETURNING id INTO next_invitation;
    BEGIN
        INSERT INTO travel.trip_friend_invitation_commands (actor_user_id, idempotency_key, action, trip_id, target_id, input, invitation_id)
        VALUES (organizer, command_key, 'send', other_trip, recipient, jsonb_build_object('candidate_version', repeat('a', 64)), next_invitation);
        RAISE EXCEPTION 'Expected idempotency key to be unique for the actor across trips';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    DELETE FROM travel.trip_friend_invitation_facts WHERE event_id = fact_id;
    IF NOT EXISTS (SELECT FROM travel.trip_friend_invitation_commands WHERE invitation_id = first_invitation)
        OR NOT EXISTS (SELECT FROM travel.trip_friend_invitations WHERE id = first_invitation AND status = 'declined') THEN
        RAISE EXCEPTION 'Acknowledging a fact must preserve command and invitation history';
    END IF;
END;
$friend_invitations$;

DO $$
DECLARE
    owner_id uuid := gen_random_uuid();
    trip uuid := gen_random_uuid();
    other_trip uuid := gen_random_uuid();
    day uuid := gen_random_uuid();
    other_day uuid := gen_random_uuid();
    route uuid := gen_random_uuid();
    revision uuid := gen_random_uuid();
    previous_draft uuid := gen_random_uuid();
    next_draft uuid := gen_random_uuid();
    operation uuid := gen_random_uuid();
    idem_key uuid := gen_random_uuid();
    publication uuid := gen_random_uuid();
    previous_publication uuid := gen_random_uuid();
    event_bytes bytea := convert_to('{"test": true}', 'UTF8');
BEGIN
    INSERT INTO travel.trips (id, owner_user_id, created_by_user_id, title, start_date, end_date, visibility, trip_revision_id)
    VALUES
        (trip, owner_id, owner_id, 'Test Trip', '2026-12-31', '2027-01-01', 'public', previous_draft),
        (other_trip, owner_id, owner_id, 'Other Trip', NULL, NULL, 'private', gen_random_uuid());
    INSERT INTO travel.trip_days (id, trip_id, position) VALUES (day, trip, 1), (other_day, other_trip, 1);
    INSERT INTO travel.routes (id, trip_id, trip_day_id) VALUES (route, trip, day);

    BEGIN
        INSERT INTO travel.routes (trip_id, trip_day_id) VALUES (trip, other_day);
        RAISE EXCEPTION 'Expected a cross-trip route rejection';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    INSERT INTO travel.route_operations (
        id, trip_id, initiator_user_id, kind, expected_trip_revision_id, idempotency_key, request_fingerprint, deadline_at)
    VALUES (operation, trip, owner_id, 'publish', previous_draft, idem_key, 'test', now() + interval '1 minute');

    BEGIN
        INSERT INTO travel.route_operations (
            trip_id, initiator_user_id, kind, expected_trip_revision_id, idempotency_key, request_fingerprint, deadline_at)
        VALUES (trip, owner_id, 'publish', previous_draft, idem_key, 'retry', now() + interval '1 minute');
        RAISE EXCEPTION 'Expected an idempotency uniqueness rejection';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    INSERT INTO travel.route_operations (
        trip_id, initiator_user_id, kind, expected_trip_revision_id, idempotency_key, request_fingerprint)
    VALUES (trip, owner_id, 'unpublish', previous_draft, idem_key, 'separate scope');

    INSERT INTO travel.route_operation_routes (trip_id, operation_id, day_id, route_id, route_revision_id, day_position)
    VALUES (trip, operation, day, route, revision, 1);
    INSERT INTO travel.route_operation_pois (trip_id, operation_id, poi_id) VALUES (trip, operation, gen_random_uuid());

    UPDATE travel.route_operations SET manifest_sealed_at = now() WHERE id = operation;
    BEGIN
        INSERT INTO travel.route_operation_pois (trip_id, operation_id, poi_id)
        VALUES (trip, operation, gen_random_uuid());
        RAISE EXCEPTION 'Expected sealed manifest to reject a late POI';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    UPDATE travel.route_operations
    SET status = 'succeeded', result_trip_revision_id = next_draft, finished_at = now()
    WHERE id = operation;

    INSERT INTO travel.trip_versions (publication_id, trip_id, trip_version, operation_id, snapshot, meeting_at, meeting_timezone)
    VALUES (publication, trip, 2, operation, '{"days":[]}', '2026-12-31T02:00:00Z', 'Asia/Tomsk');

    UPDATE travel.trips SET publication_id = publication, trip_revision_id = next_draft, version = 2, access_generation = 1
    WHERE id = trip;

    IF NOT EXISTS (
        SELECT 1 FROM travel.trip_version_routes WHERE publication_id = publication AND route_id = route AND route_revision_id = revision
    ) THEN
        RAISE EXCEPTION 'Published snapshot lost its exact Geo revision';
    END IF;

    IF (SELECT count(*) FROM travel.trip_version_pois WHERE publication_id = publication) <> 1 THEN
        RAISE EXCEPTION 'Published snapshot lost its selected POI';
    END IF;

    BEGIN
        UPDATE travel.route_operation_routes SET route_revision_id = gen_random_uuid() WHERE operation_id = operation;
        RAISE EXCEPTION 'Expected the published manifest to reject revision replacement';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    INSERT INTO travel.trip_catalog_entries (trip_id, publication_id, search_text)
    VALUES (trip, publication, 'Test Trip');

    BEGIN
        UPDATE travel.trip_catalog_entries SET publication_id = previous_publication WHERE trip_id = trip;
        SET CONSTRAINTS ALL IMMEDIATE;
        RAISE EXCEPTION 'Expected a stale catalog pointer rejection';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    INSERT INTO travel.outbox_events (event_id, aggregate_id, aggregate_version, event_type, correlation_id, envelope)
    VALUES (gen_random_uuid(), trip, 2, 'trip.published', operation, event_bytes);

    IF NOT EXISTS (
        SELECT 1 FROM travel.outbox_events WHERE aggregate_id = trip AND aggregate_version = 2 AND envelope = event_bytes
    ) THEN
        RAISE EXCEPTION 'Outbox failed to retain the serialized bytes';
    END IF;

    UPDATE travel.outbox_events SET attempt_count = 1 WHERE aggregate_id = trip;
    BEGIN
        UPDATE travel.outbox_events SET envelope = convert_to('{}', 'UTF8') WHERE aggregate_id = trip;
        RAISE EXCEPTION 'Allowed the delivery attempt to change the event envelope';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    UPDATE travel.trips SET publication_id = NULL, visibility = 'private' WHERE id = trip;
    DELETE FROM travel.trip_catalog_entries WHERE trip_id = trip;
    SET CONSTRAINTS ALL IMMEDIATE;
END
$$;

RESET ROLE;

SET LOCAL ROLE tropio_geo_runtime;
SET LOCAL search_path TO geo, public;
SET CONSTRAINTS poi_head_revision_fk DEFERRED;
DO $$
DECLARE
    owner uuid := gen_random_uuid();
    category uuid := (SELECT id FROM poi_categories WHERE code = 'viewpoint');
    place uuid := gen_random_uuid();
    place_revision uuid := gen_random_uuid();
    place_position uuid := gen_random_uuid();
    old_position uuid := gen_random_uuid();
    route uuid := gen_random_uuid();
    first_point uuid := gen_random_uuid();
    last_point uuid := gen_random_uuid();
    next_point uuid := gen_random_uuid();
    operation uuid := gen_random_uuid();
    late_operation uuid := gen_random_uuid();
    trip uuid := gen_random_uuid();
BEGIN
    BEGIN
        UPDATE poi_categories SET label = 'POI Test' WHERE id = category;
        RAISE EXCEPTION 'Allowed runtime edits to a system POI category';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
    INSERT INTO pois (id, author_user_id, head_revision_id) VALUES (place, owner, place_revision);
    INSERT INTO poi_position_revisions (poi_id, id, geom)
    VALUES
        (place, place_position, ST_SetSRID(ST_MakePoint(84, 56), 4326)),
        (place, old_position, ST_SetSRID(ST_MakePoint(85, 57), 4326));
    BEGIN
        INSERT INTO poi_revisions (
            poi_id, id, category_id, version, position_revision_id, approved_position_revision_id, name, source, visibility, moderation_status
        ) VALUES (place, place_revision, category, 1, place_position, old_position, 'Test', 'manual', 'global', 'approved');
        RAISE EXCEPTION 'Accepted approval from a different position revision';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    INSERT INTO poi_revisions (
        poi_id, id, category_id, version, position_revision_id, approved_position_revision_id, name, source, visibility, moderation_status
    ) VALUES (place, place_revision, category, 1, place_position, place_position, 'Test', 'manual', 'global', 'approved');
    SET CONSTRAINTS ALL IMMEDIATE;

    BEGIN
        UPDATE poi_position_revisions SET geom = ST_SetSRID(ST_MakePoint(86, 58), 4326)
        WHERE poi_id = place AND id = place_position;
        RAISE EXCEPTION 'Allowed coordinates to change behind an approved position UUID';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    INSERT INTO route_geometries (route_id) VALUES (route);
    INSERT INTO route_geometry_versions (route_id, version, status) VALUES (route, 1, 'ready');
    BEGIN
        UPDATE route_geometries SET head_version = 1 WHERE route_id = route;
        RAISE EXCEPTION 'Allowed an unsealed revision to become the route head';
    EXCEPTION WHEN check_violation OR foreign_key_violation THEN
        NULL;
    END;
    INSERT INTO route_points (route_id, route_version, point_id, position, geom, point_type)
    VALUES
        (route, 1, first_point, 0, ST_SetSRID(ST_MakePoint(84, 56), 4326), 'start'),
        (route, 1, last_point, 1, ST_SetSRID(ST_MakePoint(85, 57), 4326), 'end');

    INSERT INTO tracks (route_id, route_version, position, start_point_id, end_point_id, geom, build_mode, transport_mode, status, distance_m)
    VALUES (route, 1, 0, first_point, last_point, ST_GeomFromText('LINESTRING(84 56,85 57)', 4326), 'straight', 'foot', 'ready', 100);
    INSERT INTO route_poi_dependencies VALUES (route, 1, place, place_position);

    UPDATE route_geometry_versions SET sealed_at = now() WHERE route_id = route AND version = 1;
    UPDATE route_geometries SET head_version = 1 WHERE route_id = route;
    BEGIN
        INSERT INTO route_points (route_id, route_version, position, geom, point_type)
        VALUES (route, 1, 2, ST_SetSRID(ST_MakePoint(86, 58), 4326), 'end');
        RAISE EXCEPTION 'Allowed a late point in a sealed route revision';
    EXCEPTION WHEN check_violation OR foreign_key_violation THEN
        NULL;
    END;

    INSERT INTO route_geometry_versions (route_id, version, parent_version, status) VALUES (route, 2, 1, 'ready');
    INSERT INTO route_points (route_id, route_version, point_id, position, geom, point_type)
    VALUES (route, 2, next_point, 0, ST_SetSRID(ST_MakePoint(85, 57), 4326), 'start');
    BEGIN
        INSERT INTO tracks (route_id, route_version, position, start_point_id, end_point_id, geom, build_mode, transport_mode, status, distance_m)
        VALUES (route, 2, 0, next_point, last_point, ST_GeomFromText('LINESTRING(85 57,84 56)', 4326), 'straight', 'foot', 'ready', 100);
        RAISE EXCEPTION 'Accepted endpoint from a different route revision';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;

    INSERT INTO route_hold_batches (travel_operation_id, trip_id, released_at) VALUES (late_operation, trip, now());
    BEGIN
        INSERT INTO route_geometry_holds (travel_operation_id, route_id, route_version) VALUES (late_operation, route, 1);
        RAISE EXCEPTION 'Accepted a late hold after tombstone';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
    INSERT INTO route_hold_batches (travel_operation_id, trip_id) VALUES (operation, trip);
    INSERT INTO route_geometry_holds (travel_operation_id, route_id, route_version) VALUES (operation, route, 1);
    INSERT INTO route_hold_batch_pois (travel_operation_id, poi_id) VALUES (operation, place);
    DELETE FROM route_geometry_holds WHERE travel_operation_id = operation;
    DELETE FROM route_hold_batch_pois WHERE travel_operation_id = operation;
    UPDATE route_hold_batches SET released_at = clock_timestamp() WHERE travel_operation_id = operation;
    BEGIN
        INSERT INTO route_hold_batch_pois (travel_operation_id, poi_id) VALUES (operation, place);
        RAISE EXCEPTION 'Accepted a late POI after release';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
END $$;

RESET ROLE;

DO $organization_contract$
BEGIN
    IF NOT EXISTS (
        SELECT FROM information_schema.columns WHERE table_schema = 'travel' AND table_name = 'active_trip_completions'
            AND column_name = 'organization_id' AND data_type = 'uuid' AND ordinal_position = 9
    ) OR NOT EXISTS (
        SELECT FROM information_schema.columns WHERE table_schema = 'social' AND table_name = 'trip_completion_facts'
            AND column_name = 'organization_id' AND data_type = 'uuid'
    ) THEN
        RAISE EXCEPTION 'Missing organization ownership on Travel and Social completion facts';
    END IF;

    IF NOT has_table_privilege('tropio_social_runtime', 'social.organization_achievement_progress', 'SELECT')
        OR NOT has_table_privilege('tropio_social_runtime', 'social.organization_achievement_progress', 'INSERT')
        OR NOT has_column_privilege('tropio_social_runtime', 'social.organization_achievement_progress', 'trip_count', 'UPDATE')
        OR has_column_privilege('tropio_social_runtime', 'social.organization_achievement_progress', 'organization_id', 'UPDATE')
        OR NOT has_table_privilege('tropio_social_runtime', 'social.organization_achievement_grants', 'SELECT')
        OR NOT has_table_privilege('tropio_social_runtime', 'social.organization_achievement_grants', 'INSERT')
        OR NOT has_column_privilege('tropio_social_runtime', 'social.organization_achievement_grants', 'active', 'UPDATE')
        OR NOT has_column_privilege('tropio_social_runtime', 'social.organization_achievement_grants', 'state_version', 'UPDATE')
        OR has_column_privilege('tropio_social_runtime', 'social.organization_achievement_grants', 'issued_at', 'UPDATE')
        OR has_column_privilege('tropio_social_runtime', 'social.organization_achievement_grants', 'code', 'UPDATE')
        OR has_table_privilege('tropio_social_runtime', 'social.organization_achievement_grants', 'DELETE')
        OR NOT has_table_privilege('tropio_social_runtime', 'social.organization_achievement_outbox_events', 'SELECT')
        OR NOT has_table_privilege('tropio_social_runtime', 'social.organization_achievement_outbox_events', 'INSERT')
        OR has_table_privilege('tropio_social_runtime', 'social.organization_achievement_outbox_events', 'UPDATE,DELETE')
        OR has_table_privilege('tropio_commerce_runtime', 'social.organization_achievement_grants', 'INSERT')
        OR has_table_privilege('tropio_travel_runtime', 'social.organization_achievement_outbox_events', 'INSERT')
        OR has_table_privilege('tropio_social_runtime', 'travel.trip_completions', 'INSERT')
        OR has_column_privilege('tropio_travel_runtime', 'travel.trip_completions', 'organization_id', 'UPDATE')
        OR has_column_privilege('tropio_social_runtime', 'social.trip_completion_facts', 'organization_id', 'UPDATE') THEN
        RAISE EXCEPTION 'Unexpected organization achievement runtime grants';
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_indexes WHERE schemaname = 'social' AND tablename = 'trip_completion_facts'
            AND indexname = 'trip_completion_facts_active_organization_idx'
            AND indexdef LIKE '%(organization_id)%fact_version = 1%organization_id IS NOT NULL%'
    ) THEN
        RAISE EXCEPTION 'Missing partial index for active organization completion facts';
    END IF;
END;
$organization_contract$;

SAVEPOINT organization_fixtures;

SET LOCAL ROLE tropio_travel_runtime;

SET CONSTRAINTS travel.trip_templates_current_revision_fk DEFERRED;

DO $organization_completion$
DECLARE
    trip uuid;
    owner_id uuid := gen_random_uuid();
    organization uuid := gen_random_uuid();
    personal uuid;
    tourist uuid := gen_random_uuid();
    personal_completion uuid;
    organization_completion uuid;
    entry_id uuid;
    template uuid := gen_random_uuid();
    revision uuid := gen_random_uuid();
BEGIN
    INSERT INTO travel.trips (owner_user_id, created_by_user_id, title)
    VALUES (owner_id, owner_id, 'Personal completion fixture') RETURNING id INTO personal;
    INSERT INTO travel.trip_templates (id, organization_id, current_revision_id) VALUES (template, organization, revision);
    INSERT INTO travel.trip_template_revisions (id, template_id, title, days, actor_user_id)
    VALUES (revision, template, 'Organization fixture', '[{}]', owner_id);
    INSERT INTO travel.trips (organization_id, created_by_user_id, title, template_id, template_revision_id,
        start_date, end_date, free_capacity, departure_price_minor, departure_currency)
    VALUES (organization, owner_id, 'Organization completion fixture', template, revision,
        DATE '2027-01-03', DATE '2027-01-04', 1, 0, 'RUB') RETURNING id INTO trip;
    INSERT INTO travel.trip_participants (trip_id, user_id, status)
    VALUES (personal, tourist, 'confirmed') RETURNING id INTO entry_id;
    INSERT INTO travel.trip_completions (trip_id, participant_id, participant_entry_id, organizer_id)
    VALUES (personal, tourist, entry_id, owner_id) RETURNING id INTO personal_completion;
    INSERT INTO travel.trip_participants (trip_id, user_id, status)
    VALUES (trip, tourist, 'confirmed') RETURNING id INTO entry_id;

    BEGIN
        INSERT INTO travel.trip_completions (trip_id, participant_id, participant_entry_id)
        VALUES (trip, tourist, entry_id);
        RAISE EXCEPTION 'Travel completion accepted no owner';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO travel.trip_completions (trip_id, participant_id, participant_entry_id, organizer_id, organization_id)
        VALUES (trip, tourist, entry_id, owner_id, organization);
        RAISE EXCEPTION 'Travel completion accepted both owners';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    INSERT INTO travel.trip_completions (trip_id, participant_id, participant_entry_id, organization_id)
    VALUES (trip, tourist, entry_id, organization) RETURNING id INTO organization_completion;
    IF NOT EXISTS (SELECT FROM travel.active_trip_completions WHERE id = organization_completion AND organization_id = organization) THEN
        RAISE EXCEPTION 'Active Travel view omitted the organization owner';
    END IF;

    BEGIN
        INSERT INTO travel.completion_outbox_events
            (event_id, aggregate_id, aggregate_version, event_type, event_version, correlation_id, occurred_at, envelope)
        VALUES (gen_random_uuid(), organization_completion, 1, 'trip.completion.confirmed', 3, gen_random_uuid(), now(), decode('00', 'hex'));
        RAISE EXCEPTION 'Travel outbox accepted an unknown envelope version';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO travel.completion_outbox_events
            (event_id, aggregate_id, aggregate_version, event_type, event_version, correlation_id, occurred_at, envelope)
        VALUES (gen_random_uuid(), organization_completion, 1, 'trip.completion.revoked', 2, gen_random_uuid(), now(), decode('00', 'hex'));
        RAISE EXCEPTION 'Travel outbox accepted a v2 revocation at fact version 1';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    INSERT INTO travel.completion_outbox_events
        (event_id, aggregate_id, aggregate_version, event_type, event_version, correlation_id, occurred_at, envelope)
    SELECT gen_random_uuid(), completion, fact_version, event_type, envelope_version, gen_random_uuid(), now(), decode('00', 'hex')
    FROM (VALUES (personal_completion, 1), (organization_completion, 2)) AS completions (completion, envelope_version)
        CROSS JOIN (VALUES (1, 'trip.completion.confirmed'), (2, 'trip.completion.revoked')) AS transitions (fact_version, event_type);
END;
$organization_completion$;

SET LOCAL ROLE tropio_social_runtime;

DO $organization_projection$
DECLARE
    trip uuid := gen_random_uuid();
    participant uuid := gen_random_uuid();
    organization uuid := gen_random_uuid();
    grant_id_value uuid;
BEGIN
    BEGIN
        INSERT INTO social.trip_completion_facts (completion_id, trip_id, participant_id, fact_version, confirmed_at, source_scope)
        VALUES (gen_random_uuid(), trip, participant, 1, now(), 'closed');
        RAISE EXCEPTION 'Social completion fact accepted no owner';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO social.trip_completion_facts
            (completion_id, trip_id, participant_id, organizer_id, organization_id, fact_version, confirmed_at, source_scope)
        VALUES (gen_random_uuid(), trip, participant, gen_random_uuid(), organization, 1, now(), 'closed');
        RAISE EXCEPTION 'Social completion fact accepted both owners';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    INSERT INTO social.trip_completion_facts
        (completion_id, trip_id, participant_id, organization_id, fact_version, confirmed_at, source_scope)
    VALUES (gen_random_uuid(), trip, participant, organization, 1, now(), 'closed');
    INSERT INTO social.organization_achievement_progress (organization_id, trip_count, participant_count) VALUES (organization, 1, 1);
    INSERT INTO social.organization_achievement_grants (organization_id, code, issued_at, active, state_version)
    VALUES (organization, 'organization_trips_1', now(), true, 1) RETURNING id INTO grant_id_value;
    BEGIN
        INSERT INTO social.organization_achievement_grants (organization_id, code, issued_at, active, state_version)
        VALUES (organization, 'organization_trips_1', now(), true, 1);
        RAISE EXCEPTION 'Organization obtained two grants for one grade';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    UPDATE social.organization_achievement_grants SET active = false, state_version = 2 WHERE id = grant_id_value;
    BEGIN
        UPDATE social.organization_achievement_grants SET active = true, state_version = 1 WHERE id = grant_id_value;
        RAISE EXCEPTION 'Organization grant state version regressed';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    INSERT INTO social.organization_achievement_outbox_events (event_id, grant_id, state_version, occurred_at, envelope)
    VALUES (gen_random_uuid(), grant_id_value, 1, now(), decode('00', 'hex'));
    BEGIN
        INSERT INTO social.organization_achievement_outbox_events (event_id, grant_id, state_version, occurred_at, envelope)
        VALUES (gen_random_uuid(), grant_id_value, 1, now(), decode('00', 'hex'));
        RAISE EXCEPTION 'Organization grant emitted two events for one state version';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
END;
$organization_projection$;

ROLLBACK TO SAVEPOINT organization_fixtures;
RELEASE SAVEPOINT organization_fixtures;
