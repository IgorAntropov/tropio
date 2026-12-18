import assert from 'node:assert/strict';
import { log } from 'node:console';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  basename,
  join,
} from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import { composeSql } from './compose-sql.mjs';
import {
  applyMigrations,
  migrationDirectory,
  migrationOwners,
} from './migrate.mjs';

const contract = readFileSync(new URL('./verify.sql', import.meta.url), 'utf8');

function countMigrations(directory, owners = migrationOwners) {
  return owners.reduce((count, owner) =>
    count + readdirSync(join(directory, owner)).filter(name => name.endsWith('.sql')).length, 0);
}

function copyHistoricalMigrations(directory, { filter }) {
  const allowed = new Set();
  for (const owner of migrationOwners) {
    const source = join(migrationDirectory, owner);
    for (const name of readdirSync(source).filter(name => name.endsWith('.sql')).sort()) {
      const path = join(source, name);
      if (laterPoiMigrations.includes(name) || !filter(path)) {
        break;
      }
      allowed.add(path);
    }
  }
  cpSync(migrationDirectory, directory, { recursive: true, filter: path => !path.endsWith('.sql') || allowed.has(path) });
}

const migrationCount = countMigrations(migrationDirectory);
const applicationNotificationsMigration = '0004_trip_application_notifications.sql';
const confirmationMigrations = {
  travel: '0022_trip_participant_confirmation_facts.sql',
  notification: '0005_trip_participant_confirmation_notifications.sql',
};
const declineMigrations = {
  travel: '0023_trip_application_decline_facts.sql',
  notification: '0006_trip_application_decline_notifications.sql',
};
const removalMigrations = ['0024_trip_participant_removal_facts.sql', '0007_trip_participant_removal_notifications.sql'];
const friendInvitationMigrations = {
  travel: '0025_trip_friend_invitations.sql',
  notification: '0008_trip_friend_invitation_notifications.sql',
};
const tripCompletionEventsMigration = '0026_trip_completion_events.sql';
const completionReadMigrations = {
  travel: '0027_trip_completion_revocations.sql',
  social: '0010_completion_feed_entries.sql',
};
const completionRevocationMigration = '0028_trip_completion_revocation_commands.sql';
const completionProjectionMigration = '0011_trip_completion_projection.sql';
const feedCommentReportsMigration = '0012_feed_comment_reports.sql';
const feedEntryReportsMigration = '0013_feed_entry_reports.sql';
const tripReviewsMigration = '0014_trip_reviews.sql';
const tripReviewReportsMigration = '0015_trip_review_reports.sql';
const tripReviewDiscussionsMigration = '0016_trip_review_discussions.sql';
const chatRosterMigration = '0029_chat_roster_snapshots.sql';
const chatPublicationMigration = '0030_trip_chat_publication_facts.sql';
const organizationDeparturesMigration = '0031_organization_departures.sql';
const departureSeriesMigrations = ['0032_departure_series.sql', '0033_organization_free_publication.sql'];
const departureOrdersMigration = '0003_departure_orders.sql';
const paidParticipationMigrations = ['0004_departure_payments.sql', '0034_paid_participation_receipts.sql'];
const paidPublicationMigrations = ['0005_paid_departure_publications.sql', '0035_paid_departure_publications.sql'];
const checkoutMigration = '0006_catalog_checkout_orders.sql';
const partnerVerificationMigration = '0007_partner_verifications.sql';
const departureSbpPaymentMigration = '0009_departure_sbp_payments.sql';
const verifiedFerryMigration = '0010_verified_vehicle_ferry.sql';
const poiReplacementMigration = '0011_poi_replacements.sql';
const routeElevationMigration = '0012_route_elevation_receipts.sql';
const tripRouteCopyMigration = '0013_trip_route_copy_batches.sql';
const poiDuplicatesMigration = '0014_global_poi_duplicates.sql';
const poiPublicationMigrations = ['0015_poi_publications.sql', '0016_poi_publication_media.sql'];
const travelMigrationsSinceOrganizationCompletion = readdirSync(join(migrationDirectory, 'travel'))
  .filter(name => name.endsWith('.sql') && name.slice(0, 4) >= '0036');
const organizationAchievementMigration = '0017_organization_achievement_projection.sql';
const messagingPlatformMigration = '0005_messaging.sql';
const commercePlatformMigration = '0006_commerce.sql';
const messagingActivityMigration = '0002_conversation_activity.sql';
const chatNotificationFactsMigration = '0003_chat_notification_facts.sql';
const messageInteractionsMigration = '0004_message_interactions.sql';
const messageMediaMigration = '0005_message_media.sql';
const messageAttachmentsMigration = '0006_message_attachments.sql';
const messageReceiptsMigration = '0007_message_receipts.sql';
const chatNotificationsMigration = '0009_chat_notifications.sql';
const poiIntegrityMigrations = [
  '0007_poi_integrity.sql', '0042_poi_trip_ready_intervals.sql', '0018_poi_trip_use_intervals.sql',
  '0019_poi_digest_activity.sql', '0027_poi_integrity_snapshots.sql', '0028_poi_digest_activity.sql',
  '0011_poi_digest_activity.sql',
];
const poiRatingMigrations = [
  '0043_poi_rating_access.sql', '0020_poi_rating_context.sql', '0029_poi_ratings.sql', '0008_poi_rating_access.sql',
];
const poiCollectionMigration = '0030_poi_collections.sql';
const poiAuthorSubscriptionMigrations = [
  '0008_poi_author_subscription_order.sql', '0021_poi_author_publication_facts.sql',
  '0031_poi_author_subscriptions.sql', '0012_poi_author_subscriptions.sql',
];
const poiReportsMigration = '0022_poi_reports.sql';
const poiReportModerationMigration = '0023_poi_report_moderation.sql';
const poiReportPhotoNumbersMigration = '0024_poi_report_photo_numbers.sql';
const poiAuthorShowcaseMigration = '0025_poi_author_showcase.sql';
const poiAuthorWithdrawalsMigration = '0026_poi_author_withdrawals.sql';
const poiAuthorWithdrawalReceiptsMigration = '0027_poi_author_withdrawal_receipts.sql';
const poiAuthorWithdrawalJobsMigration = '0028_poi_author_withdrawal_jobs.sql';
const identityAccountDeletionMigration = '0007_account_deletion.sql';
const poiAuthorWithdrawalMigrations = [poiAuthorWithdrawalsMigration, poiAuthorWithdrawalReceiptsMigration, poiAuthorWithdrawalJobsMigration];
const poiReportsAndAuthorMigrations = [
  poiReportsMigration, poiReportModerationMigration, poiReportPhotoNumbersMigration, poiAuthorShowcaseMigration,
  ...poiAuthorWithdrawalMigrations,
];
const laterPoiMigrations = [...poiIntegrityMigrations, ...poiRatingMigrations, poiCollectionMigration,
  ...poiAuthorSubscriptionMigrations, ...poiReportsAndAuthorMigrations];
const decisionMigrations = [
  ...Object.values(confirmationMigrations),
  ...Object.values(declineMigrations),
  ...removalMigrations,
  ...Object.values(friendInvitationMigrations),
  tripCompletionEventsMigration,
  ...Object.values(completionReadMigrations),
  completionRevocationMigration,
  completionProjectionMigration,
  feedCommentReportsMigration,
  feedEntryReportsMigration,
  tripReviewsMigration,
  tripReviewReportsMigration,
  tripReviewDiscussionsMigration,
  chatRosterMigration,
  chatPublicationMigration,
  organizationDeparturesMigration,
  ...departureSeriesMigrations,
  ...paidParticipationMigrations,
  ...paidPublicationMigrations,
  checkoutMigration,
  partnerVerificationMigration,
  ...travelMigrationsSinceOrganizationCompletion,
  organizationAchievementMigration,
  chatNotificationsMigration,
];
const lifecycleRolloutQuery = 'COPY (SELECT enabled_at FROM travel.trip_lifecycle_rollout) TO STDOUT;';

function seedFerryMigrationGeometry(sql) {
  sql(`
SET LOCAL ROLE tropio_geo_runtime;
INSERT INTO geo.route_geometries (route_id) VALUES ('10000000-0000-4000-8000-000000000001');
INSERT INTO geo.route_geometry_versions (route_id, version, status)
VALUES ('10000000-0000-4000-8000-000000000001', 1, 'ready');
INSERT INTO geo.route_points (route_id, route_version, point_id, position, geom, point_type)
VALUES ('10000000-0000-4000-8000-000000000001', 1, '10000000-0000-4000-8000-000000000002', 0,
    ST_GeomFromText('POINT(84.97 56.45)', 4326), 'start'),
       ('10000000-0000-4000-8000-000000000001', 1, '10000000-0000-4000-8000-000000000003', 1,
    ST_GeomFromText('POINT(84.87 56.49)', 4326), 'finish');
INSERT INTO geo.tracks
    (route_id, route_version, track_id, position, start_point_id, end_point_id, geom, build_mode, transport_mode, status, distance_m)
VALUES ('10000000-0000-4000-8000-000000000001', 1, '10000000-0000-4000-8000-000000000004', 0,
    '10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003',
    ST_GeomFromText('LINESTRING(84.97 56.45,84.87 56.49)', 4326), 'straight', 'foot', 'ready', 7589);
UPDATE geo.route_geometry_versions SET sealed_at = clock_timestamp()
WHERE route_id = '10000000-0000-4000-8000-000000000001' AND version = 1;
`);
}

function checkFerryMigration(sql) {
  sql(`
SET LOCAL ROLE tropio_geo_runtime;
DO $fixture$
DECLARE
    route uuid := '10000000-0000-4000-8000-000000000001';
    verified_track jsonb := '{
        "crossingId":"971405c5-8993-4795-9d4c-9e83fe374dae",
        "fromTerminalId":"b345875f-1a73-431f-83e4-d54f811adad2",
        "toTerminalId":"50400410-67c4-4c93-b4dc-5a6062d8feb6",
        "geometryVersion":"fixture-line",
        "serviceDate":"2027-07-15",
        "departureAt":"2027-07-15T12:00:00+07:00",
        "arrivalAt":"2027-07-15T12:20:00+07:00",
        "boardingCutoffAt":"2027-07-15T11:30:00+07:00",
        "timezone":"Asia/Tomsk",
        "proofId":"c0f7b063-fec6-41f0-81d1-ca3e74a0d81f",
        "checkedAt":"2027-07-15T02:00:00Z",
        "validUntil":"2027-07-15T02:15:00Z",
        "sourceUrl":"https://example.org/crossing"
    }';
    supplied_facts jsonb;
BEGIN
    IF NOT EXISTS (
        SELECT FROM geo.tracks t JOIN geo.route_geometry_versions v
          ON (v.route_id, v.version) = (t.route_id, t.route_version)
        WHERE t.route_id = route AND t.route_version = 1 AND v.sealed AND t.ferry IS NULL
          AND t.build_mode = 'straight' AND t.transport_mode = 'foot' AND t.distance_m = 7589
    ) THEN
        RAISE EXCEPTION 'Verified ferry migration changed an existing sealed foot track';
    END IF;

    INSERT INTO geo.route_geometry_versions (route_id, version, parent_version, status) VALUES (route, 2, 1, 'ready');
    INSERT INTO geo.route_points (route_id, route_version, point_id, position, geom, point_type)
    SELECT route_id, 2, point_id, position, geom, point_type FROM geo.route_points WHERE (route_id, route_version) = (route, 1);
    FOREACH supplied_facts IN ARRAY ARRAY[NULL::jsonb, '{}'::jsonb, verified_track - 'proofId',
        jsonb_set(verified_track, '{geometryVersion}', '"different-line"')] LOOP
        BEGIN
            INSERT INTO geo.tracks (route_id, route_version, position, start_point_id, end_point_id, geom,
                build_mode, transport_mode, status, distance_m, routing_provider, route_source_version, ferry)
            SELECT route_id, 2, position, start_point_id, end_point_id, geom, 'verified', 'ferry', status, distance_m,
                'verified_crossing', 'fixture-line', supplied_facts
            FROM geo.tracks WHERE (route_id, route_version) = (route, 1);
            RAISE EXCEPTION 'Verified ferry migration accepted incomplete or mismatched facts';
        EXCEPTION WHEN check_violation THEN
            NULL;
        END;
    END LOOP;

    INSERT INTO geo.tracks (route_id, route_version, position, start_point_id, end_point_id, geom,
        build_mode, transport_mode, status, distance_m, routing_provider, route_source_version, ferry)
    SELECT route_id, 2, position, start_point_id, end_point_id, geom, 'verified', 'ferry', status, distance_m,
        'verified_crossing', 'fixture-line', verified_track
    FROM geo.tracks WHERE (route_id, route_version) = (route, 1);
END;
$fixture$;
`);
}

function checkPoiDuplicateStorage(sql) {
  assert.equal(sql(`COPY (SELECT
    has_column_privilege('tropio_geo_runtime', 'geo.pois', 'head_revision_id', 'UPDATE')
    AND NOT has_column_privilege('tropio_geo_runtime', 'geo.pois', 'duplicate_conditions_revision_id', 'UPDATE')
    AND NOT has_table_privilege('tropio_geo_runtime', 'geo.poi_duplicate_reports', 'UPDATE,DELETE')
    AND NOT has_table_privilege('tropio_geo_runtime', 'geo.poi_duplicate_decisions', 'UPDATE,DELETE')
    AND NOT has_table_privilege('tropio_travel_runtime', 'geo.poi_duplicate_reports', 'SELECT')
  ) TO STDOUT;`), 't');
  sql(`
SET LOCAL ROLE tropio_geo_runtime;
DO $fixture$
DECLARE
    place uuid := '90000000-0000-4000-8000-000000000001';
    original geo.poi_revisions%ROWTYPE;
    step record;
    conditions uuid;
    next_conditions uuid;
    next_revision uuid;
    coords uuid;
    moved_coords uuid := gen_random_uuid();
BEGIN
    SELECT r.* INTO STRICT original FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
    WHERE p.id = place;
    SELECT duplicate_conditions_revision_id INTO STRICT conditions FROM geo.pois WHERE id = place FOR UPDATE;
    INSERT INTO geo.poi_position_revisions (poi_id, id, geom)
    VALUES (place, moved_coords, public.ST_SetSRID(public.ST_MakePoint(84.999, 56.489), 4326));

    FOR step IN SELECT * FROM (VALUES
        (2, 'text', false), (3, 'new_category', true), (4, 'old_category', true),
        (5, 'move', true), (6, 'return', true), (7, 'reject', true), (8, 'approve', false),
        (9, 'hide', true), (10, 'show', false)
    ) AS steps(version, kind, rotates) ORDER BY version LOOP
        next_revision := gen_random_uuid();
        coords := CASE WHEN step.kind = 'move' THEN moved_coords ELSE original.position_revision_id END;
        INSERT INTO geo.poi_revisions (poi_id, id, version, position_revision_id, approved_position_revision_id,
            category_id, name, source, visibility, moderation_status)
        VALUES (place, next_revision, step.version, coords, CASE WHEN step.kind NOT IN ('hide', 'reject') THEN coords END,
            CASE WHEN step.kind = 'new_category' THEN '5d9a807f-b066-4a6b-af95-ecdb8689df02'::uuid ELSE original.category_id END,
            'Edited name', original.source, CASE WHEN step.kind = 'hide' THEN 'private' ELSE 'global' END,
            CASE step.kind WHEN 'hide' THEN 'pending' WHEN 'reject' THEN 'rejected' ELSE 'approved' END);
        UPDATE geo.pois SET head_revision_id = next_revision WHERE id = place RETURNING duplicate_conditions_revision_id INTO next_conditions;
        IF (conditions IS DISTINCT FROM next_conditions) <> step.rotates THEN
            RAISE EXCEPTION 'Unexpected POI duplicate conditions for %', step.kind;
        END IF;
        conditions := next_conditions;
    END LOOP;
END;
$fixture$;

DO $fixture$
DECLARE
    a uuid := '90000000-0000-4000-8000-000000000001';
    b uuid := '90000000-0000-4000-8000-000000000002';
    c uuid := '90000000-0000-4000-8000-000000000003';
    d uuid := '90000000-0000-4000-8000-000000000004';
    actor uuid := gen_random_uuid();
    relation record;
    pair uuid;
    cycle uuid;
    earlier_cycle uuid;
    decision uuid;
    prior_decision uuid;
    report uuid;
    first_revision uuid;
    second_revision uuid;
    duplicate_conditions uuid;
    primary_conditions uuid;
BEGIN
    FOR relation IN SELECT * FROM (VALUES (a,b,true),(c,b,true),(b,d,false),(d,a,false)) AS proposed(duplicate, primary_poi, allowed) LOOP
        INSERT INTO geo.poi_duplicate_pairs (first_poi_id, second_poi_id)
        VALUES (least(relation.duplicate, relation.primary_poi), greatest(relation.duplicate, relation.primary_poi)) RETURNING id INTO pair;
        INSERT INTO geo.poi_duplicate_cases (pair_id) VALUES (pair) RETURNING id INTO cycle;
        UPDATE geo.poi_duplicate_pairs SET current_case_id = cycle WHERE id = pair;

        SELECT head_revision_id INTO first_revision FROM geo.pois WHERE id = least(relation.duplicate, relation.primary_poi);
        SELECT head_revision_id INTO second_revision FROM geo.pois WHERE id = greatest(relation.duplicate, relation.primary_poi);
        SELECT duplicate_conditions_revision_id INTO duplicate_conditions FROM geo.pois WHERE id = relation.duplicate;
        SELECT duplicate_conditions_revision_id INTO primary_conditions FROM geo.pois WHERE id = relation.primary_poi;
        INSERT INTO geo.poi_duplicate_decisions (case_id, actor_user_id, idempotency_key, fingerprint, action, reason,
            first_poi_revision_id, second_poi_revision_id, duplicate_poi_id, primary_poi_id)
        VALUES (cycle, actor, gen_random_uuid(), repeat('a',64), 'confirm', 'Reviewed',
            first_revision, second_revision, relation.duplicate, relation.primary_poi) RETURNING id INTO decision;

        BEGIN
            INSERT INTO geo.poi_duplicate_links (duplicate_poi_id, primary_poi_id, case_id, decision_id,
                duplicate_conditions_revision_id, primary_conditions_revision_id)
            VALUES (relation.duplicate, relation.primary_poi, cycle, decision, duplicate_conditions, primary_conditions);
            IF NOT relation.allowed THEN
                RAISE EXCEPTION 'An incompatible duplicate link was accepted';
            END IF;
            UPDATE geo.poi_duplicate_cases SET state = 'confirmed', current_decision_id = decision WHERE id = cycle;
        EXCEPTION WHEN check_violation THEN
            IF relation.allowed THEN
                RAISE;
            END IF;
        END;
    END LOOP;

    SELECT case_id, decision_id INTO STRICT earlier_cycle, prior_decision FROM geo.poi_duplicate_links WHERE duplicate_poi_id = a;
    SELECT pair_id INTO STRICT pair FROM geo.poi_duplicate_cases WHERE id = earlier_cycle;
    INSERT INTO geo.poi_duplicate_reports (case_id, actor_user_id, idempotency_key, fingerprint, reason)
    VALUES (earlier_cycle, actor, gen_random_uuid(), repeat('a',64), 'Reported') RETURNING id INTO report;
    INSERT INTO geo.poi_duplicate_decisions (case_id, actor_user_id, idempotency_key, fingerprint, action, reason,
        duplicate_poi_id, primary_poi_id, previous_decision_id)
    VALUES (earlier_cycle, actor, gen_random_uuid(), repeat('a',64), 'withdraw', 'Withdrawn', a, b, prior_decision) RETURNING id INTO decision;
    DELETE FROM geo.poi_duplicate_links WHERE duplicate_poi_id = a;
    UPDATE geo.poi_duplicate_cases SET state = 'withdrawn', current_decision_id = decision, revision_id = gen_random_uuid(),
        updated_at = clock_timestamp() WHERE id = earlier_cycle;
    INSERT INTO geo.poi_duplicate_cases (pair_id) VALUES (pair) RETURNING id INTO cycle;
    UPDATE geo.poi_duplicate_pairs SET current_case_id = cycle WHERE id = pair;
    IF NOT EXISTS (SELECT FROM geo.poi_duplicate_reports WHERE id = report AND case_id = earlier_cycle)
        OR NOT EXISTS (SELECT FROM geo.poi_duplicate_links WHERE duplicate_poi_id = c AND primary_poi_id = b)
        OR EXISTS (SELECT FROM geo.poi_duplicate_links WHERE duplicate_poi_id = a) THEN
        RAISE EXCEPTION 'A new duplicate cycle altered previous reports or independent links';
    END IF;
END;
$fixture$;
`);
}

function inTestDatabase(check) {
  const database = `tropio_migration_test_${randomBytes(8).toString('hex')}`;
  composeSql(`CREATE DATABASE ${database} TEMPLATE template0;`);
  try {
    check(database, sql => composeSql(sql, { database, transaction: true }));
  }
  finally {
    composeSql(`DROP DATABASE ${database};`);
  }
}

function checkHistory(sql, expectedCount) {
  sql(`
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM tropio_migrations.applied) <> ${expectedCount} THEN
        RAISE EXCEPTION 'Unexpected migration count';
    END IF;
END;
$fixture$;
`);
}

function checkFriendInvitationNotifications(sql) {
  sql(`
SET LOCAL ROLE tropio_notification_runtime;
INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, invitation_id, organizer_user_id, created_at, read_at)
VALUES ('trip_friend_invitation', '00000000-0000-4000-8000-000000000031', '00000000-0000-4000-8000-000000000032',
        '00000000-0000-4000-8000-000000000033', '00000000-0000-4000-8000-000000000034', '2027-01-03 UTC', '2027-01-04 UTC');

INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, invitation_id, organizer_user_id, created_at)
SELECT kind, recipient_user_id, trip_id, invitation_id, organizer_user_id, '2027-01-05 UTC'
FROM notification.notifications WHERE kind = 'trip_friend_invitation'
ON CONFLICT (recipient_user_id, invitation_id) WHERE kind = 'trip_friend_invitation' DO NOTHING;

DO $fixture$
BEGIN
    IF (SELECT count(*) FROM notification.notifications WHERE kind = 'trip_friend_invitation') <> 1
       OR NOT EXISTS (
           SELECT FROM notification.notifications WHERE kind = 'trip_friend_invitation'
             AND created_at = '2027-01-03 UTC' AND read_at = '2027-01-04 UTC'
       ) THEN
        RAISE EXCEPTION 'Friend invitation replay must preserve the first row and read time';
    END IF;
    BEGIN
        INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, invitation_id, created_at)
        VALUES ('trip_friend_invitation', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), '2027-01-03 UTC');
        RAISE EXCEPTION 'Friend invitation without organizer accepted';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, organizer_user_id, created_at)
        VALUES ('trip_friend_invitation', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), '2027-01-03 UTC');
        RAISE EXCEPTION 'Friend invitation without invitation ID accepted';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, application_id, invitation_id, organizer_user_id, created_at)
        VALUES ('trip_application_created', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
                gen_random_uuid(), gen_random_uuid(), '2027-01-03 UTC');
        RAISE EXCEPTION 'Application notification with friend invitation fields accepted';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, application_id, invitation_id, organizer_user_id, created_at)
        VALUES ('trip_friend_invitation', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
                gen_random_uuid(), gen_random_uuid(), '2027-01-03 UTC');
        RAISE EXCEPTION 'Friend invitation with application ID accepted';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
END;
$fixture$;
`);
}

function checkChatRosterSnapshots(sql) {
  sql(`
SET LOCAL ROLE tropio_travel_runtime;
DO $fixture$
DECLARE
    trip uuid := gen_random_uuid();
    other_trip uuid := gen_random_uuid();
    organizer uuid := gen_random_uuid();
    participant uuid := gen_random_uuid();
    period uuid := gen_random_uuid();
    other_period uuid := gen_random_uuid();
    event uuid := gen_random_uuid();
    other_event uuid := gen_random_uuid();
BEGIN
    IF EXISTS (SELECT FROM travel.trip_chat_roster_snapshots)
       OR EXISTS (SELECT FROM travel.trip_chat_roster_members) THEN
        RAISE EXCEPTION 'Chat roster migration must start without historical snapshots';
    END IF;
    IF has_table_privilege('travel.trip_chat_roster_snapshots', 'UPDATE, DELETE, TRUNCATE')
       OR has_table_privilege('travel.trip_chat_roster_members', 'UPDATE, DELETE, TRUNCATE') THEN
        RAISE EXCEPTION 'Runtime must not be able to change or remove historical chat rosters';
    END IF;

    INSERT INTO travel.trips (id, owner_user_id, created_by_user_id, title, lifecycle)
    VALUES (trip, organizer, organizer, 'Chat roster fixture', 'completed'),
           (other_trip, organizer, organizer, 'Other chat roster fixture', 'cancelled');
    INSERT INTO travel.trip_participants (id, trip_id, user_id)
    VALUES (period, trip, participant), (other_period, other_trip, participant);
    INSERT INTO travel.trip_audit_events (id, trip_id, actor_user_id, action)
    VALUES (event, trip, organizer, 'trip.lifecycle.completed'),
           (other_event, other_trip, organizer, 'trip.lifecycle.cancelled');

    BEGIN
        INSERT INTO travel.trip_chat_roster_snapshots (trip_id, audit_event_id, organizer_user_id)
        VALUES (trip, other_event, organizer);
        RAISE EXCEPTION 'A chat roster accepted an audit event from another trip';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
    INSERT INTO travel.trip_chat_roster_snapshots (trip_id, audit_event_id, organizer_user_id)
    VALUES (trip, event, organizer);
    BEGIN
        INSERT INTO travel.trip_chat_roster_snapshots (trip_id, audit_event_id, organizer_user_id)
        VALUES (trip, event, organizer);
        RAISE EXCEPTION 'A trip accepted a second final chat roster';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO travel.trip_chat_roster_members (trip_id, user_id, participant_entry_id)
        VALUES (trip, participant, other_period);
        RAISE EXCEPTION 'A chat roster accepted a participation period from another trip';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO travel.trip_chat_roster_members (trip_id, user_id, participant_entry_id)
        VALUES (trip, organizer, period);
        RAISE EXCEPTION 'A chat roster accepted a participation period for another user';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO travel.trip_chat_roster_members (trip_id, user_id, participant_entry_id)
        VALUES (other_trip, participant, other_period);
        RAISE EXCEPTION 'A chat roster accepted a member without a snapshot';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
    INSERT INTO travel.trip_chat_roster_members (trip_id, user_id, participant_entry_id)
    VALUES (trip, participant, period);
    IF NOT EXISTS (
        SELECT FROM travel.trip_chat_roster_snapshots s JOIN travel.trip_chat_roster_members m USING (trip_id)
        WHERE s.trip_id = trip AND s.audit_event_id = event AND s.organizer_user_id = organizer
           AND m.user_id = participant AND m.participant_entry_id = period
    ) THEN
        RAISE EXCEPTION 'Travel runtime cannot read the final chat roster';
    END IF;
END;
$fixture$;
`);
}

function checkMessaging(sql) {
  sql(`
DO $isolation$
DECLARE
    owner text;
BEGIN
    FOREACH owner IN ARRAY ARRAY['identity', 'travel', 'geo', 'social', 'analytics', 'notification'] LOOP
        IF has_schema_privilege('tropio_messaging_runtime', owner, 'USAGE, CREATE')
           OR has_schema_privilege('tropio_' || owner || '_runtime', 'messaging', 'USAGE, CREATE') THEN
            RAISE EXCEPTION 'Messaging and % runtime roles are not isolated', owner;
        END IF;
    END LOOP;
    IF NOT has_schema_privilege('tropio_messaging_runtime', 'messaging', 'USAGE')
       OR has_schema_privilege('tropio_messaging_runtime', 'messaging', 'CREATE')
       OR pg_has_role('tropio_messaging_runtime', 'tropio_messaging_owner', 'MEMBER') THEN
        RAISE EXCEPTION 'Messaging runtime must be limited to data operations';
    END IF;
END;
$isolation$;
SET LOCAL ROLE tropio_messaging_runtime;
DO $fixture$
DECLARE
    trip uuid := gen_random_uuid();
    group_id uuid := gen_random_uuid();
    direct_id uuid := gen_random_uuid();
    first_user uuid := '00000000-0000-4000-8000-000000000001';
    second_user uuid := '00000000-0000-4000-8000-000000000002';
    command_id uuid := gen_random_uuid();
BEGIN
    IF EXISTS (SELECT FROM messaging.conversations) OR EXISTS (SELECT FROM messaging.messages)
       OR EXISTS (SELECT FROM messaging.read_positions) THEN
        RAISE EXCEPTION 'Messaging must start without inferred conversations or receipts';
    END IF;
    INSERT INTO messaging.conversations (id, kind, trip_id) VALUES (group_id, 'trip', trip);
    INSERT INTO messaging.conversations (id, kind, direct_user_low_id, direct_user_high_id)
    VALUES (direct_id, 'direct', first_user, second_user);
    BEGIN
        INSERT INTO messaging.conversations (kind, trip_id) VALUES ('trip', trip);
        RAISE EXCEPTION 'A trip accepted a second conversation';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO messaging.conversations (kind, direct_user_low_id, direct_user_high_id)
        VALUES ('direct', first_user, second_user);
        RAISE EXCEPTION 'A user pair accepted a second conversation';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO messaging.conversations (kind, direct_user_low_id, direct_user_high_id)
        VALUES ('direct', second_user, first_user);
        RAISE EXCEPTION 'A direct conversation accepted a noncanonical pair';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE messaging.conversations SET last_message_position = 1 WHERE id = group_id;
    INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text)
    VALUES (group_id, 1, first_user, command_id, 'Message fixture');
    BEGIN
        INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text)
        VALUES (group_id, 2, first_user, command_id, 'Duplicate message');
        RAISE EXCEPTION 'A sender command accepted a second message';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO messaging.read_positions (conversation_id, user_id, message_position) VALUES (direct_id, second_user, 1);
        RAISE EXCEPTION 'A read position accepted a message from another conversation';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    INSERT INTO messaging.read_positions (conversation_id, user_id, message_position) VALUES (group_id, second_user, 1);
    IF NOT EXISTS (SELECT FROM messaging.read_positions WHERE conversation_id = group_id AND message_position = 1)
       OR has_table_privilege('messaging.messages', 'UPDATE, DELETE, TRUNCATE')
       OR has_table_privilege('messaging.conversations', 'UPDATE, DELETE, TRUNCATE') THEN
        RAISE EXCEPTION 'Unexpected Messaging runtime read or mutation privileges';
    END IF;
END;
$fixture$;
`);
}

function checkMessageInteractions(sql) {
  sql(`
SET LOCAL ROLE tropio_messaging_runtime;
DO $fixture$
DECLARE
    group_id uuid := (SELECT id FROM messaging.conversations WHERE kind = 'trip');
    direct_id uuid := (SELECT id FROM messaging.conversations WHERE kind = 'direct');
    source_id uuid := (SELECT id FROM messaging.messages WHERE conversation_id = group_id AND position = 1);
    actor_id uuid := gen_random_uuid();
    next_position bigint := (SELECT last_message_position + 1 FROM messaging.conversations WHERE id = group_id);
BEGIN
    BEGIN
        INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, reply_to_message_id)
        VALUES (direct_id, 1, actor_id, gen_random_uuid(), 'Foreign reply', source_id);
        RAISE EXCEPTION 'A reply accepted an original message from another conversation';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO messaging.message_reactions (conversation_id, message_id, user_id, emoji)
        VALUES (direct_id, source_id, actor_id, '👍');
        RAISE EXCEPTION 'A reaction accepted a message from another conversation';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    UPDATE messaging.conversations SET last_message_position = next_position WHERE id = group_id;
    INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, reply_to_message_id)
    VALUES (group_id, next_position, actor_id, gen_random_uuid(), 'Valid reply', source_id);
    INSERT INTO messaging.message_reactions (conversation_id, message_id, user_id, emoji)
    VALUES (group_id, source_id, actor_id, '👍');
    BEGIN
        INSERT INTO messaging.message_reactions (conversation_id, message_id, user_id, emoji)
        VALUES (group_id, source_id, actor_id, '🥾');
        RAISE EXCEPTION 'A traveler could put two reactions on a message';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    UPDATE messaging.message_reactions SET emoji = '🥾' WHERE message_id = source_id AND user_id = actor_id;
    IF NOT EXISTS (SELECT FROM messaging.message_reactions WHERE message_id = source_id AND user_id = actor_id AND emoji = '🥾')
       OR has_column_privilege('messaging.message_reactions', 'message_id', 'UPDATE')
       OR has_column_privilege('messaging.messages', 'reply_to_message_id', 'UPDATE') THEN
        RAISE EXCEPTION 'Unexpected runtime rights for replies or reactions';
    END IF;
    DELETE FROM messaging.message_reactions WHERE message_id = source_id AND user_id = actor_id;
END;
$fixture$;
`);
}

function checkMessageMedia(sql) {
  sql(`
SET LOCAL ROLE tropio_messaging_runtime;
DO $fixture$
DECLARE
    group_id uuid := (SELECT id FROM messaging.conversations WHERE kind = 'trip');
    direct_id uuid := (SELECT id FROM messaging.conversations WHERE kind = 'direct');
    actor_id uuid := gen_random_uuid();
    viewer_id uuid := gen_random_uuid();
    media_id uuid := gen_random_uuid();
    saved_id uuid;
    next_position bigint := (SELECT last_message_position + 1 FROM messaging.conversations WHERE id = group_id);
BEGIN
    INSERT INTO messaging.conversation_media (id, conversation_id, owner_id, kind, input_digest, duration_ms, byte_length, expires_at)
    VALUES (media_id, group_id, actor_id, 'voice', sha256('voice'::bytea), 1000, 100, now() + interval '1 day');
    BEGIN
        INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, media_id)
        VALUES (direct_id, 1, actor_id, gen_random_uuid(), '', media_id);
        RAISE EXCEPTION 'A recording was attached to a different conversation';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, media_id)
        VALUES (group_id, next_position, viewer_id, gen_random_uuid(), '', media_id);
        RAISE EXCEPTION 'A recording was attached by a different owner';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text)
        VALUES (group_id, next_position, actor_id, gen_random_uuid(), '');
        RAISE EXCEPTION 'An empty message was accepted without a recording';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE messaging.conversations SET last_message_position = next_position WHERE id = group_id;
    INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, media_id)
    VALUES (group_id, next_position, actor_id, gen_random_uuid(), '', media_id) RETURNING id INTO saved_id;
    BEGIN
        INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, media_id)
        VALUES (group_id, next_position + 1, actor_id, gen_random_uuid(), '', media_id);
        RAISE EXCEPTION 'A recording was attached to two messages';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        DELETE FROM messaging.conversation_media WHERE id = media_id;
        RAISE EXCEPTION 'A published recording was deleted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO messaging.message_media_listens (conversation_id, message_id, user_id)
        VALUES (direct_id, saved_id, viewer_id);
        RAISE EXCEPTION 'A different conversation was accepted for a listening mark';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    INSERT INTO messaging.message_media_listens (conversation_id, message_id, user_id) VALUES (group_id, saved_id, viewer_id);
    IF has_column_privilege('messaging.messages', 'media_id', 'UPDATE')
       OR has_column_privilege('messaging.conversation_media', 'owner_id', 'UPDATE')
       OR has_table_privilege('messaging.message_media_listens', 'UPDATE, DELETE, TRUNCATE') THEN
        RAISE EXCEPTION 'Unexpected runtime rights for recordings or listening marks';
    END IF;
END;
$fixture$;
`);
}

function checkMessageAttachments(sql) {
  sql(`
SET LOCAL ROLE tropio_messaging_runtime;
DO $fixture$
DECLARE
    group_id uuid := (SELECT id FROM messaging.conversations WHERE kind = 'trip');
    direct_id uuid := (SELECT id FROM messaging.conversations WHERE kind = 'direct');
    author_id uuid := gen_random_uuid();
    viewer_id uuid := gen_random_uuid();
    file_id uuid := gen_random_uuid();
    saved_id uuid;
    next_position bigint := (SELECT last_message_position + 1 FROM messaging.conversations WHERE id = group_id);
BEGIN
    INSERT INTO messaging.conversation_attachments (id, conversation_id, owner_id, kind, name, input_size, input_digest, content_type, byte_length)
    VALUES (file_id, group_id, author_id, 'pdf', 'Trip.pdf', 4, sha256('file'::bytea), 'application/pdf', 4);
    BEGIN
        INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, location)
        VALUES (group_id, next_position, author_id, gen_random_uuid(), '', '{"latitude": 91, "longitude": 84}'::jsonb);
        RAISE EXCEPTION 'A point outside latitude bounds was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, attachment_count, location)
        VALUES (group_id, next_position, author_id, gen_random_uuid(), '', 5, '{"latitude": 56, "longitude": 84}'::jsonb);
        RAISE EXCEPTION 'A location and five files were accepted alongside each other';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE messaging.conversations SET last_message_position = next_position WHERE id = group_id;
    INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, attachment_count, location)
    VALUES (group_id, next_position, author_id, gen_random_uuid(), '', 1, '{"latitude": 56, "longitude": 84}'::jsonb)
    RETURNING id INTO saved_id;
    BEGIN
        INSERT INTO messaging.message_attachments (conversation_id, message_id, sender_id, attachment_id, ordinal)
        VALUES (group_id, saved_id, viewer_id, file_id, 1);
        RAISE EXCEPTION 'An attachment accepted a different sender';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO messaging.message_attachments (conversation_id, message_id, sender_id, attachment_id, ordinal)
        VALUES (direct_id, saved_id, author_id, file_id, 1);
        RAISE EXCEPTION 'An attachment accepted a different conversation';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    INSERT INTO messaging.message_attachments (conversation_id, message_id, sender_id, attachment_id, ordinal)
    VALUES (group_id, saved_id, author_id, file_id, 1);
    BEGIN
        INSERT INTO messaging.message_attachments (conversation_id, message_id, sender_id, attachment_id, ordinal)
        VALUES (group_id, saved_id, author_id, file_id, 2);
        RAISE EXCEPTION 'A single file was attached twice';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        DELETE FROM messaging.conversation_attachments WHERE id = file_id;
        RAISE EXCEPTION 'A published file was deleted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    IF has_column_privilege('messaging.messages', 'location', 'UPDATE')
       OR has_column_privilege('messaging.conversation_attachments', 'name', 'UPDATE')
       OR has_table_privilege('messaging.message_attachments', 'UPDATE, DELETE, TRUNCATE') THEN
        RAISE EXCEPTION 'Unexpected runtime rights for attached files or location';
    END IF;
END;
$fixture$;
`);
}

function checkPoiIntegrityUpgrade() {
  inTestDatabase((database, sql) => {
    const prior = mkdtempSync(join(tmpdir(), 'tropio-poi-integrity-upgrade-'));
    try {
      cpSync(migrationDirectory, prior, { recursive: true, filter: entry => !laterPoiMigrations.includes(basename(entry)) });
      applyMigrations({ database, directory: prior });
      sql(`
DO $fixture$
DECLARE
    place uuid := '91000000-0000-4000-8000-000000000001';
    keeper uuid := '91000000-0000-4000-8000-000000000002';
    traveler uuid := '91000000-0000-4000-8000-000000000003';
    trip uuid := '91000000-0000-4000-8000-000000000004';
    revision uuid := gen_random_uuid();
    position uuid := gen_random_uuid();
BEGIN
    INSERT INTO travel.trips (id, owner_user_id, created_by_user_id, title, created_at)
    VALUES (trip, traveler, traveler, 'POI integrity upgrade fixture', '2020-01-01 UTC');
    INSERT INTO geo.pois (id, author_user_id, head_revision_id) VALUES (place, keeper, revision);
    INSERT INTO geo.poi_position_revisions (poi_id, id, geom)
    VALUES (place, position, public.ST_SetSRID(public.ST_MakePoint(84.9, 56.48), 4326));
    INSERT INTO geo.poi_revisions (poi_id, id, version, position_revision_id, approved_position_revision_id,
        category_id, name, source, visibility, moderation_status)
    VALUES (place, revision, 1, position, position, '5d9a807f-b066-4a6b-af95-ecdb8689df01',
        'Fixture place', 'test', 'global', 'approved');
    INSERT INTO geo.trip_pois (trip_id, poi_id, added_by_user_id, created_at) VALUES (trip, place, traveler, '2020-01-01 UTC');
    INSERT INTO social.poi_saves (user_id, poi_id, saved_at) VALUES (traveler, place, '2020-01-01 UTC');
    INSERT INTO social.poi_save_count_refresh (snapshot_day) VALUES ('2020-01-02');
    INSERT INTO social.poi_save_count_snapshots (poi_id, public_epoch, saved_count_floor) VALUES (place, revision, 10);
    INSERT INTO notification.poi_notifications (recipient_user_id, poi_id, public_epoch, kind, activity_day, created_at, read_at)
    VALUES (keeper, place, revision, 'poi_trip_additions', '2020-01-01', '2020-01-02 UTC', '2020-01-03 UTC');
END;
$fixture$;
`);
      applyMigrations({ database });
      checkHistory(sql, migrationCount);
      sql(`
DO $fixture$
DECLARE
    place uuid := '91000000-0000-4000-8000-000000000001';
    trip uuid := '91000000-0000-4000-8000-000000000004';
    enabled_at timestamptz;
BEGIN
    SELECT cutover_at INTO STRICT enabled_at FROM platform.poi_integrity_settings WHERE singleton;
    IF NOT isfinite(enabled_at) OR travel.poi_integrity_cutover_at() <> enabled_at OR geo.poi_integrity_cutover_at() <> enabled_at THEN
        RAISE EXCEPTION 'Place counter cutover was not activated consistently';
    END IF;
    IF NOT EXISTS (SELECT FROM social.poi_saves WHERE poi_id = place AND saved_at = '2020-01-01 UTC')
      OR NOT EXISTS (SELECT FROM travel.poi_trip_ready_intervals WHERE trip_id = trip AND ready_from = '2020-01-01 UTC')
      OR NOT EXISTS (SELECT FROM geo.poi_trip_visibility_intervals WHERE (trip_id, poi_id) = (trip, place)
        AND (visible_from = '-infinity' OR visible_from = enabled_at) AND visible_until IS NULL)
      OR NOT EXISTS (SELECT FROM social.poi_save_count_refresh WHERE snapshot_day = '2020-01-02' AND rule_version = 1)
      OR NOT EXISTS (SELECT FROM social.poi_save_count_snapshots WHERE poi_id = place AND saved_count_floor = 10)
      OR NOT EXISTS (SELECT FROM geo.poi_trip_activity_facts WHERE poi_id = place AND version = 1 AND actor_keys IS NULL)
      OR NOT EXISTS (SELECT FROM notification.poi_notifications WHERE poi_id = place AND read_at = '2020-01-03 UTC')
      OR EXISTS (SELECT FROM notification.poi_activity_contributions) THEN
        RAISE EXCEPTION 'Place counter upgrade lost an existing record or counted a legacy contribution again';
    END IF;
    IF has_table_privilege('tropio_geo_runtime', 'geo.poi_activity_actor_keys', 'SELECT')
      OR has_table_privilege('tropio_social_runtime', 'social.poi_activity_actor_keys', 'SELECT')
      OR has_table_privilege('tropio_notification_runtime', 'platform.poi_integrity_settings', 'UPDATE')
      OR has_table_privilege('tropio_notification_runtime', 'notification.poi_activity_outcomes', 'INSERT,UPDATE,DELETE')
      OR has_table_privilege('tropio_notification_runtime', 'notification.poi_activity_contributions', 'INSERT,UPDATE,DELETE')
      OR has_function_privilege('tropio_notification_runtime', 'platform.activate_poi_integrity()', 'EXECUTE')
      OR has_table_privilege('tropio_social_runtime', 'geo.poi_trip_visibility_intervals', 'SELECT') THEN
        RAISE EXCEPTION 'Place counter upgrade exposed a secret or a cross-service write';
    END IF;
END;
$fixture$;
`);
      assert.equal(applyMigrations({ database }), '');
      log('OD-19 сохраняет закладки, действующий снимок, готовность поездки и историю уведомлений при обновлении. Права ролей проверены.');
    }
    finally {
      rmSync(prior, { recursive: true, force: true });
    }
  });
}

function checkPoiRatingUpgrade() {
  inTestDatabase((database, sql) => {
    const prior = mkdtempSync(join(tmpdir(), 'tropio-poi-rating-upgrade-'));
    try {
      cpSync(migrationDirectory, prior, {
        recursive: true,
        filter: entry => ![...poiRatingMigrations, poiCollectionMigration, ...poiAuthorSubscriptionMigrations,
          ...poiReportsAndAuthorMigrations].includes(basename(entry)),
      });
      applyMigrations({ database, directory: prior });
      sql(`
DO $fixture$
DECLARE
    poi uuid := '91000000-0000-4000-8000-000000000001';
    keeper uuid := '91000000-0000-4000-8000-000000000002';
    traveler uuid := '91000000-0000-4000-8000-000000000003';
    trip uuid := '91000000-0000-4000-8000-000000000004';
    organization uuid := '91000000-0000-4000-8000-000000000005';
    template uuid := gen_random_uuid();
    template_revision uuid := gen_random_uuid();
    revision uuid := gen_random_uuid();
    position uuid := gen_random_uuid();
BEGIN
    INSERT INTO commerce.organizations (id, name) VALUES (organization, 'Rating fixture');
    INSERT INTO commerce.organization_members (organization_id, user_id, role, enabled)
    VALUES (organization, keeper, 'owner', true), (organization, traveler, 'departure_editor', true);
    INSERT INTO travel.trip_templates (id, organization_id, current_revision_id)
    VALUES (template, organization, template_revision);
    INSERT INTO travel.trip_template_revisions (id, template_id, title, days, actor_user_id)
    VALUES (template_revision, template, 'Rating fixture', '[{"position":1}]', keeper);
    INSERT INTO travel.trips (id, created_by_user_id, organization_id, template_id, template_revision_id, title,
        start_date, end_date, free_capacity, departure_price_minor, departure_currency)
    VALUES (trip, keeper, organization, template, template_revision, 'Rating fixture', '2027-06-05', '2027-06-05', 8, 0, 'RUB');
    INSERT INTO geo.pois (id, author_user_id, head_revision_id) VALUES (poi, keeper, revision);
    INSERT INTO geo.poi_position_revisions (poi_id, id, geom)
    VALUES (poi, position, public.ST_SetSRID(public.ST_MakePoint(84.9, 56.48), 4326));
    INSERT INTO geo.poi_revisions (poi_id, id, version, position_revision_id, approved_position_revision_id,
        category_id, name, source, visibility, moderation_status)
    VALUES (poi, revision, 1, position, position, '5d9a807f-b066-4a6b-af95-ecdb8689df01',
        'Fixture place', 'test', 'global', 'approved');
    INSERT INTO geo.trip_pois (trip_id, poi_id, added_by_user_id) VALUES (trip, poi, traveler);
END;
$fixture$;
`);
      const positions = 'COPY (SELECT id, head_revision_id FROM geo.pois WHERE id = \'91000000-0000-4000-8000-000000000001\') TO STDOUT;';
      const before = sql(positions);
      assert(before);
      applyMigrations({ database });
      assert.equal(sql(positions), before);
      assert.equal(sql('COPY (SELECT count(*) FROM social.poi_ratings) TO STDOUT;'), '0');
      const tripAccess = `
SET LOCAL ROLE tropio_social_runtime;
COPY (SELECT count(*) FROM geo.lock_poi_rating_context(
    '91000000-0000-4000-8000-000000000001',
    '91000000-0000-4000-8000-000000000004',
    '91000000-0000-4000-8000-000000000003'
)) TO STDOUT;
`;
      assert.equal(sql(tripAccess), '1');
      sql('UPDATE commerce.organization_members SET enabled = false WHERE user_id = \'91000000-0000-4000-8000-000000000003\';');
      assert.equal(sql(tripAccess), '0');
      sql(contract);
      assert.equal(applyMigrations({ database }), '');
      checkHistory(sql, migrationCount);
      log('POI-02 добавляет пустую историю оценок без изменения мест. Права ролей и повтор миграции проверены.');
    }
    finally {
      rmSync(prior, { recursive: true, force: true });
    }
  });
}

function checkPoiCollectionUpgrade() {
  inTestDatabase((database, sql) => {
    const prior = mkdtempSync(join(tmpdir(), 'tropio-poi-collection-upgrade-'));
    try {
      cpSync(migrationDirectory, prior, {
        recursive: true,
        filter: entry => ![poiCollectionMigration, ...poiAuthorSubscriptionMigrations, ...poiReportsAndAuthorMigrations].includes(basename(entry)),
      });
      applyMigrations({ database, directory: prior });
      sql(`
SET LOCAL ROLE tropio_social_runtime;
INSERT INTO social.poi_saves (user_id, poi_id, saved_at)
VALUES ('92000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000003', '2027-01-03 UTC'),
       ('92000000-0000-4000-8000-000000000002', '92000000-0000-4000-8000-000000000004', '2027-01-04 UTC');
`);
      const bookmarks = 'COPY (SELECT user_id, poi_id, saved_at FROM social.poi_saves ORDER BY user_id) TO STDOUT;';
      const before = sql(bookmarks);
      assert(before);
      applyMigrations({ database });
      assert.equal(sql(bookmarks), before);
      sql(`
SET LOCAL ROLE tropio_social_runtime;
DO $fixture$
DECLARE
    owner uuid := '92000000-0000-4000-8000-000000000001';
    other_owner uuid := '92000000-0000-4000-8000-000000000002';
    place uuid := '92000000-0000-4000-8000-000000000003';
    other_place uuid := '92000000-0000-4000-8000-000000000004';
    collection uuid;
    other_collection uuid;
    prior_revision uuid;
BEGIN
    IF EXISTS (SELECT FROM social.poi_collections) OR EXISTS (SELECT FROM social.poi_collection_places) THEN
        RAISE EXCEPTION 'Existing bookmarks were added to collections during upgrade';
    END IF;
    SELECT removal_revision_id INTO STRICT prior_revision FROM social.poi_saves WHERE user_id = owner AND poi_id = place;
    INSERT INTO social.poi_collections (owner_user_id, name) VALUES (owner, 'Weekend') RETURNING collection_id INTO collection;
    INSERT INTO social.poi_collections (owner_user_id, name) VALUES (other_owner, 'Weekend') RETURNING collection_id INTO other_collection;
    BEGIN
        INSERT INTO social.poi_collection_places (owner_user_id, collection_id, poi_id) VALUES (owner, other_collection, place);
        RAISE EXCEPTION 'Membership accepts a foreign collection';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO social.poi_collection_places (owner_user_id, collection_id, poi_id) VALUES (owner, collection, other_place);
        RAISE EXCEPTION 'Membership accepts a foreign bookmark';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
    INSERT INTO social.poi_collection_places (owner_user_id, collection_id, poi_id) VALUES (owner, collection, place);
    DELETE FROM social.poi_collections WHERE collection_id = collection;
    IF NOT EXISTS (SELECT FROM social.poi_saves WHERE user_id = owner AND poi_id = place) OR
        EXISTS (SELECT FROM social.poi_collection_places WHERE collection_id = collection) THEN
        RAISE EXCEPTION 'Collection deletion failed to preserve the bookmark and remove only its membership';
    END IF;
    INSERT INTO social.poi_collections (owner_user_id, name) VALUES (owner, 'Walks') RETURNING collection_id INTO collection;
    INSERT INTO social.poi_collection_places (owner_user_id, collection_id, poi_id) VALUES (owner, collection, place);
    DELETE FROM social.poi_saves WHERE user_id = owner AND poi_id = place;
    IF NOT EXISTS (SELECT FROM social.poi_collections WHERE collection_id = collection) OR
        EXISTS (SELECT FROM social.poi_collection_places WHERE collection_id = collection) THEN
        RAISE EXCEPTION 'Bookmark deletion failed to preserve the collection and remove only its membership';
    END IF;
    INSERT INTO social.poi_saves (user_id, poi_id, saved_at) VALUES (owner, place, '2027-01-03 UTC');
    IF (SELECT removal_revision_id FROM social.poi_saves WHERE user_id = owner AND poi_id = place) = prior_revision THEN
        RAISE EXCEPTION 'Recreated bookmark shares an old confirmation revision';
    END IF;
END;
$fixture$;
`);
      assert.equal(applyMigrations({ database }), '');
      checkHistory(sql, migrationCount);
      log('OD-19 сохраняет закладки при обновлении. Составные FK, каскады, смена ревизии и повтор миграции проверены.');
    }
    finally {
      rmSync(prior, { recursive: true, force: true });
    }
  });
}

function checkPoiAuthorSubscriptionUpgrade() {
  inTestDatabase((database, sql) => {
    const prior = mkdtempSync(join(tmpdir(), 'tropio-poi-author-subscription-upgrade-'));
    const published = '93000000-0000-4000-8000-000000000001';
    const revoked = '93000000-0000-4000-8000-000000000002';
    const draft = '93000000-0000-4000-8000-000000000003';
    const author = '93000000-0000-4000-8000-000000000004';
    const category = '5d9a807f-b066-4a6b-af95-ecdb8689df01';
    const approval = '93000000-0000-4000-8000-000000000005';
    const reapproval = '93000000-0000-4000-8000-000000000006';
    const pending = 'notification.pending_poi_author_publication_facts(10)';
    const pendingCount = `SET LOCAL ROLE tropio_notification_runtime;
COPY (SELECT count(*) FROM ${pending}) TO STDOUT;`;
    try {
      cpSync(migrationDirectory, prior, {
        recursive: true,
        filter: entry => ![...poiAuthorSubscriptionMigrations, ...poiReportsAndAuthorMigrations].includes(basename(entry)),
      });
      applyMigrations({ database, directory: prior });
      sql(`
SET LOCAL ROLE tropio_geo_runtime;
DO $fixture$
DECLARE
    place uuid;
    revision uuid;
    position uuid;
    is_public boolean;
BEGIN
    FOR place, is_public IN SELECT * FROM (VALUES
        ('${published}'::uuid, true), ('${revoked}'::uuid, true), ('${draft}'::uuid, false)
    ) AS places(id, visible) LOOP
        revision := gen_random_uuid();
        position := gen_random_uuid();
        INSERT INTO geo.pois (id, author_user_id, head_revision_id) VALUES (place, '${author}', revision);
        INSERT INTO geo.poi_position_revisions (poi_id, id, geom)
        VALUES (place, position, public.ST_SetSRID(public.ST_MakePoint(84.9, 56.48), 4326));
        INSERT INTO geo.poi_revisions (poi_id, id, version, position_revision_id, approved_position_revision_id,
            category_id, name, source, visibility, moderation_status)
        VALUES (place, revision, 1, position, CASE WHEN is_public THEN position END,
            '${category}', 'Place subscription fixture', 'test', CASE WHEN is_public THEN 'global' ELSE 'private' END,
            CASE WHEN is_public THEN 'approved' ELSE 'pending' END);
    END LOOP;
END;
$fixture$;
`);
      sql(`
SET LOCAL ROLE tropio_geo_runtime;
WITH withdrawal AS (
    INSERT INTO geo.poi_revisions (poi_id, version, position_revision_id, category_id, name, source, visibility)
    SELECT poi_id, version + 1, position_revision_id, category_id, name, source, 'private'
    FROM geo.poi_revisions WHERE poi_id = '${revoked}' AND version = 1
    RETURNING poi_id, id
)
UPDATE geo.pois SET head_revision_id = withdrawal.id FROM withdrawal WHERE pois.id = withdrawal.poi_id;
`);
      applyMigrations({ database });
      assert.equal(sql(pendingCount), '0');
      assert.equal(sql(`COPY (
        SELECT array_agg(poi_id ORDER BY poi_id) = ARRAY['${published}', '${revoked}']::uuid[] AND bool_and(fact_id IS NULL)
        FROM geo.poi_author_publication_facts
      ) TO STDOUT;`), 't');
      const approvePlace = (place, revision) => sql(`
SET LOCAL ROLE tropio_geo_runtime;
WITH approval AS (
    INSERT INTO geo.poi_revisions (poi_id, id, version, position_revision_id, approved_position_revision_id,
        category_id, name, source, visibility, moderation_status)
    SELECT p.id, '${revision}', r.version + 1, r.position_revision_id, r.position_revision_id,
        r.category_id, r.name, r.source, 'global', 'approved'
    FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id) WHERE p.id = '${place}'
    RETURNING poi_id, id
)
UPDATE geo.pois SET head_revision_id = approval.id FROM approval WHERE pois.id = approval.poi_id;
`);
      approvePlace(revoked, reapproval);
      assert.equal(sql(pendingCount), '0');
      const started = sql(`SET LOCAL ROLE tropio_social_runtime;
COPY (SELECT platform.next_poi_author_subscription_position()) TO STDOUT;`);
      approvePlace(draft, approval);
      assert.equal(sql(pendingCount), '1');
      const fact = `SET LOCAL ROLE tropio_notification_runtime;
COPY (
    SELECT fact_id, publication_position FROM ${pending}
    WHERE (poi_id, author_id, public_epoch) = ('${draft}', '${author}', '${approval}')
        AND first_published_at IS NOT NULL AND publication_position > '${started}'::bigint
        AND notification.lock_poi_author_publication(poi_id, author_id, public_epoch)
) TO STDOUT;`;
      const before = sql(fact);
      assert.match(before, /^[a-f0-9-]{36}\t[0-9]+$/);
      assert.equal(applyMigrations({ database }), '');
      checkHistory(sql, migrationCount);
      assert.equal(sql(fact), before);
      sql(`
DO $fixture$
BEGIN
    IF has_table_privilege('tropio_notification_runtime', 'geo.poi_author_publication_facts', 'SELECT,INSERT,UPDATE,DELETE')
        OR has_schema_privilege('tropio_notification_runtime', 'geo', 'USAGE')
        OR has_schema_privilege('tropio_notification_runtime', 'social', 'USAGE')
        OR has_function_privilege('tropio_notification_runtime', 'geo.pending_poi_author_publication_facts(integer)', 'EXECUTE')
        OR has_function_privilege('tropio_notification_runtime', 'social.poi_author_subscription_candidates(uuid,bigint,uuid,integer)', 'EXECUTE')
        OR has_function_privilege('tropio_geo_runtime', 'notification.pending_poi_author_publication_facts(integer)', 'EXECUTE')
        OR has_sequence_privilege('tropio_social_runtime', 'platform.poi_author_subscription_position', 'USAGE,SELECT,UPDATE')
        OR has_function_privilege('tropio_geo_runtime', 'geo.pending_poi_author_publication_facts(integer)', 'EXECUTE')
        OR has_function_privilege('tropio_travel_runtime', 'geo.acknowledge_poi_author_publication_facts(uuid[])', 'EXECUTE')
        OR has_function_privilege('tropio_identity_runtime', 'platform.next_poi_author_subscription_position()', 'EXECUTE') THEN
        RAISE EXCEPTION 'Place author publication permissions are too broad';
    END IF;
END;
$fixture$;
SET LOCAL ROLE tropio_notification_runtime;
SELECT notification.acknowledge_poi_author_publication_facts(ARRAY(SELECT fact_id FROM ${pending}));
`);
      assert.equal(sql(pendingCount), '0');
      assert.equal(sql(`COPY (SELECT count(*) FROM geo.poi_author_publication_facts
        WHERE poi_id = '${draft}' AND acknowledged_at IS NOT NULL) TO STDOUT;`), '1');
      log('OD-19 отмечает исторические публикации, учитывает первый выход черновика и сохраняет факт после подтверждения. Повтор миграции и права проверены.');
    }
    finally {
      rmSync(prior, { recursive: true, force: true });
    }
  });
}

function seedPoiReportsPlace(sql) {
  sql(`
SET LOCAL ROLE tropio_geo_runtime;
INSERT INTO geo.pois (id, author_user_id, head_revision_id)
VALUES ('92200000-0000-4000-8000-000000000001', gen_random_uuid(), '92200000-0000-4000-8000-000000000002');
INSERT INTO geo.poi_position_revisions (poi_id, id, geom)
VALUES ('92200000-0000-4000-8000-000000000001', '92200000-0000-4000-8000-000000000003',
    public.ST_SetSRID(public.ST_MakePoint(84.9, 56.48), 4326));
INSERT INTO geo.poi_revisions (poi_id, id, version, position_revision_id, approved_position_revision_id,
    category_id, name, source, visibility, moderation_status)
VALUES ('92200000-0000-4000-8000-000000000001', '92200000-0000-4000-8000-000000000002', 1,
    '92200000-0000-4000-8000-000000000003', '92200000-0000-4000-8000-000000000003',
    '5d9a807f-b066-4a6b-af95-ecdb8689df01', 'Place fixture before reports', 'test', 'global', 'approved');
INSERT INTO geo.poi_media (id, poi_id, object_key, media_type, position, moderation_status)
VALUES ('92200000-0000-4000-8000-000000000004', '92200000-0000-4000-8000-000000000001',
    'test/poi-reports/approved.webp', 'image/webp', 0, 'approved');
`);
}

function checkPoiReportStorage(sql) {
  sql(`
SET LOCAL ROLE tropio_geo_runtime;
DO $fixture$
DECLARE
    place uuid := '92200000-0000-4000-8000-000000000001';
    media uuid := '92200000-0000-4000-8000-000000000004';
    initial_revision uuid;
    removed_revision uuid;
    restored_revision uuid;
    updated_revision uuid;
    case_id_value uuid;
    reporter uuid := gen_random_uuid();
    report_id_value uuid;
    decision_id_value uuid;
BEGIN
    SELECT revision_id INTO STRICT initial_revision FROM geo.poi_report_public_revisions WHERE poi_id = place;
    UPDATE geo.poi_media SET deleted_at = clock_timestamp() WHERE id = media;
    SELECT revision_id INTO STRICT removed_revision FROM geo.poi_report_public_revisions WHERE poi_id = place;
    UPDATE geo.poi_media SET deleted_at = NULL WHERE id = media;
    SELECT revision_id INTO STRICT restored_revision FROM geo.poi_report_public_revisions WHERE poi_id = place;
    INSERT INTO geo.poi_media (poi_id, object_key, media_type, position)
    VALUES (place, 'test/poi-reports/pending.webp', 'image/webp', 1);
    IF initial_revision IN (removed_revision, restored_revision) OR removed_revision = restored_revision
        OR restored_revision <> (SELECT revision_id FROM geo.poi_report_public_revisions WHERE poi_id = place) THEN
        RAISE EXCEPTION 'Visible-photo changes must issue fresh report revisions and drafts must preserve them';
    END IF;

    INSERT INTO geo.poi_report_cases (poi_id, reason, target_kind, subject_fingerprint, reviewed_report_revision_id)
    VALUES (place, 'wrong_position', 'position', repeat('a', 64), restored_revision) RETURNING id INTO case_id_value;
    BEGIN
        INSERT INTO geo.poi_report_cases (poi_id, reason, target_kind, subject_fingerprint, reviewed_report_revision_id)
        VALUES (place, 'wrong_position', 'position', repeat('b', 64), restored_revision);
        RAISE EXCEPTION 'The same subject accepted two active POI report cases';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO geo.poi_report_cases (poi_id, reason, target_kind, target_media_id, subject_fingerprint, reviewed_report_revision_id)
        VALUES (place, 'content_violation', 'photo', gen_random_uuid(), repeat('a', 64), restored_revision);
        RAISE EXCEPTION 'A POI report case accepted a photo outside the place';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    INSERT INTO geo.poi_reports (case_id, reporter_user_id, report_revision_id, latest_subject_fingerprint)
    VALUES (case_id_value, reporter, restored_revision, repeat('a', 64)) RETURNING id INTO report_id_value;
    INSERT INTO geo.poi_report_materials (report_id, report_revision_id, details)
    VALUES (report_id_value, restored_revision, 'Fixture report material');

    INSERT INTO geo.poi_revisions (poi_id, version, position_revision_id, approved_position_revision_id,
        category_id, name, source, visibility, moderation_status)
    SELECT poi_id, 2, position_revision_id, approved_position_revision_id, category_id, name, source, visibility, moderation_status
    FROM geo.poi_revisions WHERE poi_id = place AND version = 1 RETURNING id INTO updated_revision;
    UPDATE geo.pois SET head_revision_id = updated_revision WHERE id = place;
    updated_revision := (SELECT revision_id FROM geo.poi_report_public_revisions WHERE poi_id = place);
    IF updated_revision IN (initial_revision, removed_revision, restored_revision) THEN
        RAISE EXCEPTION 'A new public revision reused a report token';
    END IF;

    UPDATE geo.poi_reports SET latest_subject_fingerprint = repeat('b', 64) WHERE id = report_id_value;
    INSERT INTO geo.poi_report_materials (report_id, report_revision_id, details)
    VALUES (report_id_value, updated_revision, 'Fixture report follow-up');
    IF NOT EXISTS (SELECT FROM geo.poi_reports WHERE id = report_id_value AND report_revision_id = restored_revision
          AND latest_subject_fingerprint = repeat('b', 64))
        OR (SELECT count(*) FROM geo.poi_report_materials WHERE report_id = report_id_value) <> 2 THEN
        RAISE EXCEPTION 'A new material revision did not preserve the original report and material';
    END IF;
    INSERT INTO geo.poi_report_decisions (case_id, actor_id, action)
    VALUES (case_id_value, gen_random_uuid(), 'reject') RETURNING id INTO decision_id_value;
    INSERT INTO geo.poi_report_decision_materials (decision_id, basis) VALUES (decision_id_value, 'Fixture internal basis');
    UPDATE geo.poi_report_cases SET state = 'rejected', outcome = 'not_confirmed', closed_at = clock_timestamp()
    WHERE id = case_id_value;
    INSERT INTO geo.poi_report_cases (poi_id, reason, target_kind, subject_fingerprint, reviewed_report_revision_id)
    VALUES (place, 'wrong_position', 'position', repeat('b', 64), updated_revision);

    IF has_table_privilege('geo.poi_report_public_revisions', 'INSERT,UPDATE,DELETE')
        OR has_table_privilege('geo.poi_report_commands', 'UPDATE,DELETE')
        OR has_table_privilege('geo.poi_report_decisions', 'UPDATE,DELETE')
        OR has_column_privilege('geo.poi_report_cases', 'poi_id', 'UPDATE')
        OR has_column_privilege('geo.poi_reports', 'report_revision_id', 'UPDATE')
        OR has_table_privilege('geo.poi_report_materials', 'UPDATE,DELETE')
        OR has_table_privilege('tropio_travel_runtime', 'geo.poi_report_materials', 'SELECT')
        OR has_table_privilege('tropio_social_runtime', 'geo.poi_report_decision_materials', 'SELECT') THEN
        RAISE EXCEPTION 'POI report privileges are too broad';
    END IF;
END;
$fixture$;
`);
}

function checkPoiReportsUpgrade() {
  inTestDatabase((database, sql) => {
    const prior = mkdtempSync(join(tmpdir(), 'tropio-poi-reports-upgrade-'));
    const beforePhotoNumbers = mkdtempSync(join(tmpdir(), 'tropio-poi-report-photo-numbers-upgrade-'));
    try {
      cpSync(migrationDirectory, prior, { recursive: true, filter: entry => !poiReportsAndAuthorMigrations.includes(basename(entry)) });
      applyMigrations({ database, directory: prior });
      seedPoiReportsPlace(sql);
      const currentPlace = `COPY (SELECT row_to_json(p) FROM geo.pois p WHERE id = '92200000-0000-4000-8000-000000000001') TO STDOUT;`;
      const currentMedia = `COPY (SELECT row_to_json(m) FROM geo.poi_media m WHERE id = '92200000-0000-4000-8000-000000000004') TO STDOUT;`;
      const before = [sql(currentPlace), sql(currentMedia)];
      cpSync(migrationDirectory, beforePhotoNumbers, {
        recursive: true,
        filter: entry => ![poiReportPhotoNumbersMigration, poiAuthorShowcaseMigration, ...poiAuthorWithdrawalMigrations].includes(basename(entry)),
      });
      applyMigrations({ database, directory: beforePhotoNumbers });
      assert.deepEqual([sql(currentPlace), sql(currentMedia)], before);
      assert.equal(sql('COPY (SELECT count(*) FROM geo.poi_report_cases) TO STDOUT;'), '0');
      checkPoiReportStorage(sql);
      const previousDecisions = sql('COPY (SELECT to_jsonb(d) FROM geo.poi_report_decisions d ORDER BY id) TO STDOUT;');
      const showcasePrivilege = `COPY (SELECT has_column_privilege('tropio_geo_runtime', 'geo.poi_author_publication_facts', 'first_published_at', 'SELECT'),
        has_column_privilege('tropio_geo_runtime', 'geo.poi_author_publication_facts', 'fact_id', 'SELECT'),
        has_column_privilege('tropio_geo_runtime', 'geo.poi_author_publication_facts', 'first_published_at', 'UPDATE'),
        has_column_privilege('tropio_travel_runtime', 'geo.poi_author_publication_facts', 'first_published_at', 'SELECT')) TO STDOUT;`;
      assert.equal(sql(showcasePrivilege), 'f\tf\tf\tf');
      applyMigrations({ database });
      assert.equal(sql(showcasePrivilege), 't\tf\tf\tf');
      assert.equal(sql('COPY (SELECT to_jsonb(d) - \'photo_number\' FROM geo.poi_report_decisions d ORDER BY id) TO STDOUT;'), previousDecisions);
      assert.equal(sql('COPY (SELECT count(*) FROM geo.poi_report_decisions WHERE photo_number IS NOT NULL) TO STDOUT;'), '0');
      assert.equal(applyMigrations({ database }), '');
      checkHistory(sql, migrationCount);
      log('Geo 0022 сохраняет карточку и медиа, обновляет публичный токен и защищает данные жалоб.');
    }
    finally {
      rmSync(prior, { recursive: true, force: true });
      rmSync(beforePhotoNumbers, { recursive: true, force: true });
    }
  });
}

function checkPoiReportRetention(sql) {
  sql(`
DO $fixture$
DECLARE
    place uuid := '92200000-0000-4000-8000-000000000001';
    owned_photo uuid := '92300000-0000-4000-8000-000000000001';
    legacy_photo uuid := '92300000-0000-4000-8000-000000000002';
    held_photo uuid := '92300000-0000-4000-8000-000000000003';
    sensitive_case uuid := '92300000-0000-4000-8000-000000000004';
    ordinary_case uuid := '92300000-0000-4000-8000-000000000005';
    expired_case uuid := '92300000-0000-4000-8000-000000000006';
    case_report uuid := '92300000-0000-4000-8000-000000000007';
    decision_id_value uuid := '92300000-0000-4000-8000-000000000008';
    view_id_value uuid := '92300000-0000-4000-8000-000000000009';
    ordinary_text_case uuid := '92300000-0000-4000-8000-000000000010';
    ordinary_report uuid := '92300000-0000-4000-8000-000000000011';
    report_revision uuid;
BEGIN
    INSERT INTO geo.poi_media (id,poi_id,object_key,media_type,position,moderation_status)
    VALUES (owned_photo,place,'poi-publication/' || owned_photo,'image/webp',2,'rejected'),
           (legacy_photo,place,'fixture/legacy/poi-retention.webp','image/webp',3,'rejected'),
           (held_photo,place,'poi-publication/' || held_photo,'image/webp',4,'rejected');
    INSERT INTO geo.poi_publication_media_blobs (poi_id,media_id,bytes)
    VALUES (place,owned_photo,decode('ff','hex')), (place,held_photo,decode('ff','hex'));
    INSERT INTO geo.poi_report_hidden_media (poi_id,media_id,hidden_at,purge_after,sensitive)
    VALUES (place,owned_photo,statement_timestamp()-interval '8 days',statement_timestamp()-interval '1 day',true),
           (place,legacy_photo,statement_timestamp()-interval '31 days',statement_timestamp()-interval '1 day',false),
           (place,held_photo,statement_timestamp()-interval '31 days',statement_timestamp()-interval '1 day',false);
    SELECT revision_id INTO STRICT report_revision FROM geo.poi_report_public_revisions WHERE poi_id = place;
    INSERT INTO geo.poi_report_cases (id,poi_id,reason,target_kind,target_media_id,subject_fingerprint,reviewed_report_revision_id,
        state,outcome,closed_at)
    VALUES (sensitive_case,place,'privacy_disclosure','photo',owned_photo,repeat('a',64),report_revision,
        'resolved','photo_hidden',statement_timestamp()-interval '8 days'),
           (ordinary_case,place,'content_violation','photo',held_photo,repeat('b',64),report_revision,
        'resolved','photo_hidden',statement_timestamp()-interval '8 days'),
           (expired_case,place,'other','place',NULL,repeat('c',64),report_revision,
        'rejected','not_confirmed',statement_timestamp()-interval '13 months'),
           (ordinary_text_case,place,'wrong_position','position',NULL,repeat('d',64),report_revision,
        'rejected','not_confirmed',statement_timestamp()-interval '8 days');
    INSERT INTO geo.poi_reports (id,case_id,reporter_user_id,report_revision_id,latest_subject_fingerprint)
    VALUES (case_report,sensitive_case,gen_random_uuid(),report_revision,repeat('a',64)),
           (ordinary_report,ordinary_text_case,gen_random_uuid(),report_revision,repeat('d',64));
    INSERT INTO geo.poi_report_materials (report_id,report_revision_id,details)
    VALUES (case_report,report_revision,'Fixture sensitive report material'),
           (ordinary_report,report_revision,'Fixture ordinary report material');
    INSERT INTO geo.poi_report_decisions (id,case_id,actor_id,action,author_reason,target_kind,target_media_id)
    VALUES (decision_id_value,sensitive_case,gen_random_uuid(),'hide_photo','privacy_disclosure','photo',owned_photo);
    INSERT INTO geo.poi_report_decision_materials (decision_id,basis) VALUES (decision_id_value,'Fixture sensitive decision');
    INSERT INTO geo.poi_report_photo_views (id,case_id,actor_id,poi_id,media_id,variant,basis_recorded,sensitive)
    VALUES (view_id_value,ordinary_case,gen_random_uuid(),place,held_photo,'original',true,true);
    INSERT INTO geo.poi_report_photo_view_materials (view_id,basis) VALUES (view_id_value,'Fixture sensitive view in ordinary case');
    INSERT INTO geo.poi_report_commands (actor_id,operation,resource_id,idempotency_key,fingerprint,status_code,response)
    VALUES (gen_random_uuid(),'decision',expired_case,gen_random_uuid(),repeat('d',64),200,'{}'::jsonb);
    INSERT INTO geo.poi_report_case_retention_holds (case_id,actor_id,scope,media_id,basis,hold_until)
    VALUES (ordinary_case,gen_random_uuid(),'photo',held_photo,'Fixture active review period',statement_timestamp()+interval '1 day');
    BEGIN
        INSERT INTO geo.poi_report_case_retention_holds (case_id,actor_id,scope,media_id,basis,hold_until)
        VALUES (ordinary_case,gen_random_uuid(),'photo',legacy_photo,'Fixture unrelated photo',statement_timestamp()+interval '1 day');
        RAISE EXCEPTION 'A photo hold accepted another photo of the same place';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END;
$fixture$;
SET LOCAL ROLE tropio_geo_runtime;
SELECT geo.prune_poi_report_retention();
DO $fixture$
BEGIN
    IF EXISTS (SELECT FROM geo.poi_report_materials WHERE report_id = '92300000-0000-4000-8000-000000000007')
        OR EXISTS (SELECT FROM geo.poi_report_decision_materials WHERE decision_id = '92300000-0000-4000-8000-000000000008')
        OR EXISTS (SELECT FROM geo.poi_report_photo_view_materials WHERE view_id = '92300000-0000-4000-8000-000000000009')
        OR NOT EXISTS (SELECT FROM geo.poi_report_photo_views WHERE id = '92300000-0000-4000-8000-000000000009' AND basis_recorded)
        OR NOT EXISTS (SELECT FROM geo.poi_report_materials WHERE report_id = '92300000-0000-4000-8000-000000000011')
        OR NOT EXISTS (SELECT FROM geo.poi_reports WHERE id = '92300000-0000-4000-8000-000000000007')
        OR EXISTS (SELECT FROM geo.poi_report_cases WHERE id = '92300000-0000-4000-8000-000000000006')
        OR EXISTS (SELECT FROM geo.poi_report_commands WHERE resource_id = '92300000-0000-4000-8000-000000000006') THEN
        RAISE EXCEPTION 'POI report retention did not separate short materials from minimal status and audit';
    END IF;
    IF EXISTS (SELECT FROM geo.poi_publication_media_blobs WHERE media_id = '92300000-0000-4000-8000-000000000001')
        OR NOT EXISTS (SELECT FROM geo.poi_publication_media_blobs WHERE media_id = '92300000-0000-4000-8000-000000000003')
        OR NOT EXISTS (SELECT FROM geo.poi_report_hidden_media WHERE media_id = '92300000-0000-4000-8000-000000000001'
            AND purged_at IS NOT NULL)
        OR NOT EXISTS (SELECT FROM geo.poi_report_hidden_media h JOIN geo.poi_media m ON (h.poi_id,h.media_id) = (m.poi_id,m.id)
            WHERE h.media_id = '92300000-0000-4000-8000-000000000002' AND h.purged_at IS NULL AND m.deleted_at IS NOT NULL
                AND m.moderation_status = 'rejected') THEN
        RAISE EXCEPTION 'POI photo retention ignored its marker, holding period or legacy storage ownership';
    END IF;
    IF has_table_privilege('geo.poi_report_case_retention_holds', 'SELECT,INSERT,UPDATE,DELETE')
        OR has_table_privilege('geo.poi_report_hidden_media', 'UPDATE,DELETE')
        OR has_function_privilege('tropio_social_runtime', 'geo.prune_poi_report_retention()', 'EXECUTE')
        OR geo.prune_poi_report_retention() THEN
        RAISE EXCEPTION 'POI report cleanup exposed rights or performed repeated work';
    END IF;
END;
$fixture$;
RESET ROLE;
UPDATE geo.poi_report_case_retention_holds SET created_at = statement_timestamp()-interval '2 days',
    hold_until = statement_timestamp()-interval '1 day' WHERE media_id = '92300000-0000-4000-8000-000000000003';
UPDATE geo.poi_report_cases SET closed_at = statement_timestamp()-interval '31 days'
    WHERE id = '92300000-0000-4000-8000-000000000010';
SET LOCAL ROLE tropio_geo_runtime;
SELECT geo.prune_poi_report_retention();
DO $fixture$
BEGIN
    IF EXISTS (SELECT FROM geo.poi_publication_media_blobs WHERE media_id = '92300000-0000-4000-8000-000000000003')
        OR NOT EXISTS (SELECT FROM geo.poi_report_hidden_media WHERE media_id = '92300000-0000-4000-8000-000000000003'
            AND purged_at IS NOT NULL) THEN
        RAISE EXCEPTION 'An expired photo retention hold prevented cleanup or lost the hiding marker';
    END IF;
    IF EXISTS (SELECT FROM geo.poi_report_materials WHERE report_id = '92300000-0000-4000-8000-000000000011')
        OR NOT EXISTS (SELECT FROM geo.poi_reports WHERE id = '92300000-0000-4000-8000-000000000011') THEN
        RAISE EXCEPTION 'Ordinary material cleanup did not preserve the separate report status';
    END IF;
END;
$fixture$;
`);
}

function checkPoiReportModerationUpgrade() {
  inTestDatabase((database, sql) => {
    const prior = mkdtempSync(join(tmpdir(), 'tropio-poi-report-moderation-upgrade-'));
    try {
      cpSync(migrationDirectory, prior, {
        recursive: true,
        filter: entry => ![poiReportModerationMigration, poiReportPhotoNumbersMigration, poiAuthorShowcaseMigration, ...poiAuthorWithdrawalMigrations].includes(basename(entry)),
      });
      applyMigrations({ database, directory: prior });
      seedPoiReportsPlace(sql);
      checkPoiReportStorage(sql);
      const cases = 'COPY (SELECT row_to_json(c) FROM geo.poi_report_cases c ORDER BY c.id) TO STDOUT;';
      const before = sql(cases);
      applyMigrations({ database });
      assert.equal(sql(cases), before);
      checkPoiReportRetention(sql);
      assert.equal(applyMigrations({ database }), '');
      checkHistory(sql, migrationCount);
      log('Geo 0023 сохраняет прежние дела, ограничивает права и очищает материалы, фото и просроченный аудит.');
    }
    finally {
      rmSync(prior, { recursive: true, force: true });
    }
  });
}

function checkPoiAuthorWithdrawalStorage(sql) {
  sql(`
DO $fixture$
BEGIN
    IF NOT has_column_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawals', 'author_user_id', 'INSERT')
        OR NOT has_column_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawal_generation', 'generation', 'UPDATE')
        OR has_column_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawals', 'revoked_at', 'INSERT')
        OR has_column_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawals', 'operation_id', 'UPDATE')
        OR has_table_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawals', 'DELETE,TRUNCATE')
        OR has_table_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawal_generation', 'INSERT,DELETE,TRUNCATE')
        OR has_table_privilege('tropio_travel_runtime', 'geo.poi_author_withdrawals', 'SELECT')
        OR has_function_privilege('tropio_social_runtime', 'geo.poi_author_publicly_available(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Unexpected author withdrawal privileges';
    END IF;
END;
$fixture$;

SET LOCAL ROLE tropio_geo_runtime;
DO $fixture$
DECLARE
    author uuid := gen_random_uuid();
    unaffected_author uuid := gen_random_uuid();
BEGIN
    IF (SELECT generation FROM geo.poi_author_withdrawal_generation WHERE singleton) IS DISTINCT FROM 0
        OR geo.poi_author_publicly_available(author) IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'A fresh author withdrawal migration must keep public authors available';
    END IF;
    BEGIN
        INSERT INTO geo.poi_author_withdrawals (author_user_id, operation_id) VALUES (author, gen_random_uuid());
        UPDATE geo.poi_author_withdrawal_generation SET generation = generation + 1 WHERE singleton;
        IF (SELECT generation FROM geo.poi_author_withdrawal_generation WHERE singleton) IS DISTINCT FROM 1
            OR geo.poi_author_publicly_available(author) IS DISTINCT FROM false
            OR geo.poi_author_publicly_available(unaffected_author) IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'An author withdrawal did not reach the public policy within its transaction';
        END IF;
        RAISE SQLSTATE 'P0026';
    EXCEPTION WHEN SQLSTATE 'P0026' THEN
        NULL;
    END;
    IF (SELECT generation FROM geo.poi_author_withdrawal_generation WHERE singleton) IS DISTINCT FROM 0
        OR geo.poi_author_publicly_available(author) IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Rollback did not restore the author policy and generation together';
    END IF;
END;
$fixture$;
`);
}

function checkPoiAuthorWithdrawalReceiptStorage(sql) {
  sql(`
DO $fixture$
BEGIN
    IF NOT has_table_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawal_receipts', 'SELECT')
        OR NOT has_column_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawal_receipts', 'outcome', 'INSERT')
        OR has_column_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawal_receipts', 'created_at', 'INSERT')
        OR has_any_column_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawal_receipts', 'UPDATE')
        OR has_table_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawal_receipts', 'DELETE,TRUNCATE')
        OR has_any_column_privilege('tropio_identity_runtime', 'geo.poi_author_withdrawal_receipts', 'SELECT,INSERT') THEN
        RAISE EXCEPTION 'Unexpected author withdrawal receipt privileges';
    END IF;
END;
$fixture$;
`);
}

function checkAccountDeletionStorage(sql) {
  sql(`
DO $fixture$
BEGIN
    IF NOT has_column_privilege('tropio_identity_runtime', 'identity.account_deletion_operations', 'status_token_hash', 'INSERT,SELECT')
        OR NOT has_column_privilege('tropio_identity_runtime', 'identity.account_deletion_operations', 'state', 'UPDATE')
        OR has_column_privilege('tropio_identity_runtime', 'identity.account_deletion_operations', 'user_id', 'UPDATE')
        OR has_table_privilege('tropio_identity_runtime', 'identity.account_deletion_operations', 'DELETE,TRUNCATE')
        OR has_any_column_privilege('tropio_geo_runtime', 'identity.account_deletion_operations', 'SELECT,INSERT,UPDATE')
        OR NOT has_column_privilege('tropio_identity_runtime', 'identity.account_deletion_outbox', 'operation_id', 'INSERT')
        OR NOT has_column_privilege('tropio_identity_runtime', 'identity.account_deletion_outbox', 'acknowledged_at', 'UPDATE')
        OR has_column_privilege('tropio_identity_runtime', 'identity.account_deletion_outbox', 'event_type', 'INSERT,UPDATE')
        OR has_column_privilege('tropio_identity_runtime', 'identity.account_deletion_outbox', 'author_user_id', 'UPDATE')
        OR has_any_column_privilege('tropio_geo_runtime', 'identity.account_deletion_outbox', 'SELECT,INSERT,UPDATE')
        OR has_any_column_privilege('tropio_analytics_runtime', 'identity.account_deletion_outbox', 'SELECT')
        OR NOT has_column_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawal_jobs', 'operation_id', 'INSERT')
        OR NOT has_column_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawal_jobs', 'completed_at', 'UPDATE')
        OR has_column_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawal_jobs', 'operation_id', 'UPDATE')
        OR has_table_privilege('tropio_geo_runtime', 'geo.poi_author_withdrawal_jobs', 'DELETE,TRUNCATE')
        OR has_any_column_privilege('tropio_identity_runtime', 'geo.poi_author_withdrawal_jobs', 'SELECT,INSERT,UPDATE') THEN
        RAISE EXCEPTION 'Unexpected account deletion privileges';
    END IF;
END;
$fixture$;
`);
}

function checkAccountDeletionUpgrade() {
  inTestDatabase((database, sql) => {
    const prior = mkdtempSync(join(tmpdir(), 'tropio-account-deletion-upgrade-'));
    try {
      const newMigrations = [identityAccountDeletionMigration, poiAuthorWithdrawalJobsMigration];
      cpSync(migrationDirectory, prior, { recursive: true, filter: entry => !newMigrations.includes(basename(entry)) });
      applyMigrations({ database, directory: prior });
      checkHistory(sql, migrationCount - newMigrations.length);
      sql(`
INSERT INTO identity.users (id, display_name) VALUES ('a2800000-0000-4000-8000-000000000001', 'Account before upgrade');
INSERT INTO identity.sessions (id, user_id, refresh_token_hash, expires_at) VALUES
    ('a2800000-0000-4000-8000-000000000002', 'a2800000-0000-4000-8000-000000000001', 'fixture-session-hash', now() + interval '1 day');
INSERT INTO geo.poi_author_withdrawals (operation_id, author_user_id) VALUES
    ('a2800000-0000-4000-8000-000000000003', 'a2800000-0000-4000-8000-000000000001');
INSERT INTO geo.poi_author_withdrawal_receipts (operation_id, author_user_id, expected_preview, outcome) VALUES
    ('a2800000-0000-4000-8000-000000000003', 'a2800000-0000-4000-8000-000000000001', '[]', 'committed'),
    ('a2800000-0000-4000-8000-000000000004', 'a2800000-0000-4000-8000-000000000001', '[]', 'stale');
`);
      const account = 'COPY (SELECT row_to_json(u) FROM identity.users u WHERE id = \'a2800000-0000-4000-8000-000000000001\') TO STDOUT;';
      const session = 'COPY (SELECT row_to_json(s) FROM identity.sessions s WHERE id = \'a2800000-0000-4000-8000-000000000002\') TO STDOUT;';
      const priorAccount = sql(account);
      const priorSession = sql(session);
      applyMigrations({ database });
      checkHistory(sql, migrationCount);
      assert.equal(sql(account), priorAccount);
      assert.equal(sql(session), priorSession);
      sql(`
DO $fixture$
BEGIN
    IF EXISTS (SELECT FROM identity.account_deletion_operations) OR EXISTS (SELECT FROM identity.account_deletion_outbox)
        OR NOT EXISTS (SELECT FROM geo.poi_author_withdrawal_jobs
            WHERE operation_id = 'a2800000-0000-4000-8000-000000000003' AND after_poi_id IS NULL AND completed_at IS NULL)
        OR EXISTS (SELECT FROM geo.poi_author_withdrawal_jobs WHERE operation_id = 'a2800000-0000-4000-8000-000000000004') THEN
        RAISE EXCEPTION 'Unexpected account deletion state after upgrade';
    END IF;
END;
$fixture$;
`);
      checkAccountDeletionStorage(sql);
      assert.equal(applyMigrations({ database }), '');
      log('Identity 0007 и Geo 0028 сохраняют прежние аккаунты и сессии, восстанавливают только подтверждённые задачи и защищают хранилища.');
    }
    finally {
      rmSync(prior, { recursive: true, force: true });
    }
  });
}

function checkPoiAuthorWithdrawalUpgrade() {
  inTestDatabase((database, sql) => {
    const prior = mkdtempSync(join(tmpdir(), 'tropio-poi-author-withdrawals-upgrade-'));
    try {
      cpSync(migrationDirectory, prior, { recursive: true, filter: entry => !poiAuthorWithdrawalMigrations.includes(basename(entry)) });
      applyMigrations({ database, directory: prior });
      checkHistory(sql, migrationCount - poiAuthorWithdrawalMigrations.length);
      seedPoiReportsPlace(sql);
      const existing = 'COPY (SELECT row_to_json(p) FROM geo.pois p ORDER BY id) TO STDOUT;';
      const before = sql(existing);
      cpSync(join(migrationDirectory, 'geo', poiAuthorWithdrawalsMigration), join(prior, 'geo', poiAuthorWithdrawalsMigration));
      applyMigrations({ database, directory: prior });
      checkHistory(sql, migrationCount - (poiAuthorWithdrawalMigrations.length - 1));
      assert.equal(sql(existing), before);
      checkPoiAuthorWithdrawalStorage(sql);

      sql(`
DO $fixture$
DECLARE
    place uuid := '92200000-0000-4000-8000-000000000001';
    author uuid;
    epoch uuid;
BEGIN
    SELECT p.author_user_id, p.head_revision_id INTO STRICT author, epoch FROM geo.pois p WHERE p.id = place;
    IF NOT geo.lock_poi_author_notification_target(place, author, epoch)
        OR NOT EXISTS (SELECT FROM geo.lock_poi_rating_context(place, NULL, NULL)) THEN
        RAISE EXCEPTION 'The migration hid unchanged public points from notifications or ratings';
    END IF;
    INSERT INTO geo.poi_author_withdrawals (author_user_id, operation_id) VALUES (author, gen_random_uuid());
    UPDATE geo.poi_author_withdrawal_generation SET generation = generation + 1 WHERE singleton;
    IF geo.lock_poi_author_notification_target(place, author, epoch)
        OR EXISTS (SELECT FROM geo.lock_poi_rating_context(place, NULL, NULL))
        OR NOT EXISTS (SELECT FROM geo.pois WHERE id = place AND head_revision_id = epoch) THEN
        RAISE EXCEPTION 'Author barrier did not disable public consumers before the revision withdrawal';
    END IF;
END;
$fixture$;
`);
      const withdrawals = 'COPY (SELECT row_to_json(w) FROM geo.poi_author_withdrawals w ORDER BY operation_id) TO STDOUT;';
      const generation = 'COPY (SELECT generation FROM geo.poi_author_withdrawal_generation) TO STDOUT;';
      const savedWithdrawal = sql(withdrawals);
      const savedGeneration = sql(generation);
      applyMigrations({ database });
      assert.equal(sql(withdrawals), savedWithdrawal);
      assert.equal(sql(generation), savedGeneration);
      checkPoiAuthorWithdrawalReceiptStorage(sql);
      assert.equal(applyMigrations({ database }), '');
      checkHistory(sql, migrationCount);
      log('Geo 0026–0027 сохраняют публикации, запреты и поколение при обновлении и защищают квитанции.');
    }
    finally {
      rmSync(prior, { recursive: true, force: true });
    }
  });
}

if (process.argv.includes('--account-deletion')) {
  inTestDatabase((database, sql) => {
    applyMigrations({ database });
    checkAccountDeletionStorage(sql);
    checkHistory(sql, migrationCount);
  });
  checkAccountDeletionUpgrade();
  process.exit(0);
}

if (process.argv.includes('--poi-author-withdrawals')) {
  inTestDatabase((database, sql) => {
    applyMigrations({ database });
    checkPoiAuthorWithdrawalStorage(sql);
    checkPoiAuthorWithdrawalReceiptStorage(sql);
    checkHistory(sql, migrationCount);
  });
  checkPoiAuthorWithdrawalUpgrade();
  process.exit(0);
}

if (process.argv.includes('--poi-report-retention')) {
  checkPoiReportModerationUpgrade();
  process.exit(0);
}
if (process.argv.includes('--poi-reports')) {
  inTestDatabase((database, sql) => {
    applyMigrations({ database });
    seedPoiReportsPlace(sql);
    checkPoiReportStorage(sql);
    checkHistory(sql, migrationCount);
  });
  checkPoiReportsUpgrade();
  process.exit(0);
}
if (process.argv.includes('--poi-author-subscriptions')) {
  checkPoiAuthorSubscriptionUpgrade();
  process.exit(0);
}
if (process.argv.includes('--poi-collections')) {
  checkPoiCollectionUpgrade();
  process.exit(0);
}
if (process.argv.includes('--departure-sbp')) {
  inTestDatabase((database, sql) => {
    applyMigrations({ database });
    checkHistory(sql, migrationCount);
    assert.equal(sql(`COPY (SELECT
      has_table_privilege('tropio_commerce_runtime', 'commerce.departure_payment_recipients', 'SELECT')
      AND NOT has_table_privilege('tropio_commerce_runtime', 'commerce.departure_payment_recipients', 'INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('tropio_travel_runtime', 'commerce.departure_payment_recipients', 'SELECT')
      AND NOT has_column_privilege('tropio_commerce_runtime', 'commerce.departure_payment_attempts', 'recipient_id', 'UPDATE')
      AND NOT has_column_privilege('tropio_commerce_runtime', 'commerce.departure_payment_attempts', 'requested_expires_at', 'UPDATE')
      AND NOT has_column_privilege('tropio_commerce_runtime', 'commerce.departure_payment_provider_events', 'recipient_id', 'UPDATE')
    ) TO STDOUT;`), 't');
    log('Commerce 0009 применяется на чистой базе и сохраняет границы доступа к получателю и сроку оплаты.');
  });
  checkDepartureSbpUpgrade();
  process.exit(0);
}
checkPoiIntegrityUpgrade();
if (process.argv.includes('--poi-integrity')) {
  process.exit(0);
}
checkPoiRatingUpgrade();
checkPoiCollectionUpgrade();
checkPoiAuthorSubscriptionUpgrade();
checkPoiReportsUpgrade();
checkPoiReportModerationUpgrade();
checkPoiAuthorWithdrawalUpgrade();
checkAccountDeletionUpgrade();

inTestDatabase((database, sql) => {
  applyMigrations({ database });
  sql(contract);
  seedPoiReportsPlace(sql);
  checkPoiReportStorage(sql);
  checkPoiAuthorWithdrawalStorage(sql);
  checkPoiAuthorWithdrawalReceiptStorage(sql);
  checkAccountDeletionStorage(sql);
  checkFriendInvitationNotifications(sql);
  checkChatRosterSnapshots(sql);
  checkMessaging(sql);
  checkMessageInteractions(sql);
  checkMessageMedia(sql);
  checkMessageAttachments(sql);
  checkHistory(sql, migrationCount);
  const enabledAt = sql(lifecycleRolloutQuery);
  assert(enabledAt);
  assert.equal(applyMigrations({ database }), '');
  assert.equal(sql(lifecycleRolloutQuery), enabledAt);
  checkHistory(sql, migrationCount);
  log('Чистая база без PostGIS, права владельцев, доменные ограничения и повторный запуск проверены.');
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-verified-ferry-upgrade-'));
  try {
    const laterGeoMigrations = [verifiedFerryMigration, poiReplacementMigration, routeElevationMigration, tripRouteCopyMigration, poiDuplicatesMigration, ...poiPublicationMigrations];
    copyHistoricalMigrations(prior, { filter: entry => !laterGeoMigrations.includes(basename(entry)) });
    applyMigrations({ database, directory: prior });
    seedFerryMigrationGeometry(sql);
    applyMigrations({ database });
    checkHistory(sql, migrationCount);
    checkFerryMigration(sql);
    assert.equal(applyMigrations({ database }), '');
    log('Geo 0010 сохраняет старую ревизию и проверяет происхождение водного участка.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-poi-replacement-upgrade-'));
  try {
    const laterGeoMigrations = [poiReplacementMigration, routeElevationMigration, tripRouteCopyMigration, poiDuplicatesMigration, ...poiPublicationMigrations];
    copyHistoricalMigrations(prior, { filter: entry => !laterGeoMigrations.includes(basename(entry)) });
    applyMigrations({ database, directory: prior });
    seedFerryMigrationGeometry(sql);
    const geometry = 'COPY (SELECT track_id, ST_AsText(geom) FROM geo.tracks ORDER BY track_id) TO STDOUT;';
    const previous = sql(geometry);
    applyMigrations({ database });
    assert.equal(sql(geometry), previous);
    assert.equal(sql(`COPY (SELECT
      has_table_privilege('tropio_geo_runtime', 'geo.trip_poi_hides', 'SELECT')
      AND has_table_privilege('tropio_geo_runtime', 'geo.trip_poi_hides', 'INSERT')
      AND has_table_privilege('tropio_geo_runtime', 'geo.trip_poi_hides', 'DELETE')
      AND NOT has_table_privilege('tropio_geo_runtime', 'geo.trip_poi_hides', 'UPDATE')
      AND NOT has_table_privilege('tropio_geo_runtime', 'geo.poi_replacement_commands', 'UPDATE')
      AND NOT has_table_privilege('tropio_geo_runtime', 'geo.poi_replacement_commands', 'DELETE')
      AND NOT has_table_privilege('tropio_travel_runtime', 'geo.poi_replacement_commands', 'SELECT')
    ) TO STDOUT;`), 't');
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Geo 0011 сохраняет прежнюю геометрию и ограничивает права на слой POI и историю замен.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-route-elevation-upgrade-'));
  try {
    const laterGeoMigrations = [routeElevationMigration, tripRouteCopyMigration, poiDuplicatesMigration, ...poiPublicationMigrations];
    copyHistoricalMigrations(prior, { filter: entry => !laterGeoMigrations.includes(basename(entry)) });
    applyMigrations({ database, directory: prior });
    seedFerryMigrationGeometry(sql);
    sql(`
SET LOCAL ROLE tropio_geo_runtime;
INSERT INTO geo.route_edit_operations (route_id, actor_user_id, idempotency_key, request_hash, result_version, kind)
VALUES ('10000000-0000-4000-8000-000000000001', gen_random_uuid(), gen_random_uuid(), 'first-route-edit', 1, 'replace');
`);
    const receipt = `COPY (SELECT row_to_json(receipt) FROM geo.route_edit_operations receipt WHERE kind = 'replace') TO STDOUT;`;
    const before = sql(receipt);
    applyMigrations({ database });
    assert.equal(sql(receipt), before);
    sql(`
SET LOCAL ROLE tropio_geo_runtime;
DO $fixture$
DECLARE
    route uuid := '10000000-0000-4000-8000-000000000001';
    actor uuid := gen_random_uuid();
BEGIN
    INSERT INTO geo.route_edit_operations
        (route_id, actor_user_id, idempotency_key, request_hash, base_version, result_version, kind)
    VALUES (route, actor, gen_random_uuid(), 'no-data-first', 1, 1, 'recalculate-elevation'),
           (route, actor, gen_random_uuid(), 'no-data-second', 1, 1, 'recalculate-elevation');

    BEGIN
        INSERT INTO geo.route_edit_operations
            (route_id, actor_user_id, idempotency_key, request_hash, result_version, kind)
        VALUES (route, actor, gen_random_uuid(), 'duplicate-change', 1, 'replace');
        RAISE EXCEPTION 'Duplicate changed revision accepted';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO geo.route_edit_operations
            (route_id, actor_user_id, idempotency_key, request_hash, base_version, result_version, kind)
        VALUES (route, actor, gen_random_uuid(), 'other-no-op', 1, 1, 'replace');
        RAISE EXCEPTION 'An unrelated operation accepted an equal base and result';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Geo 0012 сохраняет старые квитанции и допускает квитанции расчёта без новой ревизии.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-trip-route-copy-upgrade-'));
  try {
    const laterGeoMigrations = [tripRouteCopyMigration, poiDuplicatesMigration, ...poiPublicationMigrations];
    copyHistoricalMigrations(prior, { filter: entry => !laterGeoMigrations.includes(basename(entry)) });
    applyMigrations({ database, directory: prior });
    seedFerryMigrationGeometry(sql);
    const tracks = 'COPY (SELECT row_to_json(track) FROM geo.tracks track ORDER BY track_id) TO STDOUT;';
    const before = sql(tracks);
    applyMigrations({ database });
    assert.equal(sql(tracks), before);
    assert.equal(sql(`COPY (SELECT
      has_table_privilege('tropio_geo_runtime', 'geo.trip_route_copy_batches', 'SELECT')
      AND has_table_privilege('tropio_geo_runtime', 'geo.trip_route_copy_batches', 'INSERT')
      AND NOT has_table_privilege('tropio_geo_runtime', 'geo.trip_route_copy_batches', 'UPDATE')
      AND NOT has_table_privilege('tropio_geo_runtime', 'geo.trip_route_copy_batches', 'DELETE')
      AND NOT has_table_privilege('tropio_travel_runtime', 'geo.trip_route_copy_batches', 'SELECT')
    ) TO STDOUT;`), 't');
    sql(`
SET LOCAL ROLE tropio_geo_runtime;
INSERT INTO geo.trip_route_copy_batches (operation_id, actor_user_id, source_trip_id, target_trip_id, request_hash, source_heads, result)
VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), repeat('a',64), '[]', '{}');
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Geo 0013 сохраняет прежнюю геометрию и добавляет неизменяемые пакетные квитанции копий.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-poi-duplicates-upgrade-'));
  try {
    const laterGeoMigrations = [poiDuplicatesMigration, ...poiPublicationMigrations];
    copyHistoricalMigrations(prior, { filter: entry => !laterGeoMigrations.includes(basename(entry)) });
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_geo_runtime;
DO $fixture$
DECLARE
    category uuid := '5d9a807f-b066-4a6b-af95-ecdb8689df01';
    owner uuid := gen_random_uuid();
    route uuid := gen_random_uuid();
    trip uuid := gen_random_uuid();
    hold uuid := gen_random_uuid();
    first_place uuid := '90000000-0000-4000-8000-000000000001';
    place uuid;
    coords uuid;
    revision uuid;
    counter integer;
BEGIN
    FOR counter IN 1..4 LOOP
        place := ('90000000-0000-4000-8000-00000000000' || counter)::uuid;
        coords := gen_random_uuid();
        revision := gen_random_uuid();
        INSERT INTO geo.pois (id, author_user_id, head_revision_id) VALUES (place, owner, revision);
        INSERT INTO geo.poi_position_revisions (poi_id, id, geom)
        VALUES (place, coords, public.ST_SetSRID(public.ST_MakePoint(84.9 + counter / 100.0, 56.48), 4326));
        INSERT INTO geo.poi_revisions (poi_id, id, version, position_revision_id, approved_position_revision_id,
            category_id, name, source, visibility, moderation_status)
        VALUES (place, revision, 1, coords, coords, category, 'Fixture POI ' || counter, 'test', 'global', 'approved');
    END LOOP;
    INSERT INTO geo.trip_pois (trip_id, poi_id, added_by_user_id) VALUES (trip, first_place, owner);
    INSERT INTO geo.route_geometries (route_id) VALUES (route);
    INSERT INTO geo.route_geometry_versions (route_id, version, status) VALUES (route, 1, 'ready');
    INSERT INTO geo.route_points (route_id, route_version, position, geom, point_type, poi_id)
    SELECT route, 1, 0, geom, 'start', poi_id FROM geo.poi_position_revisions WHERE poi_id = first_place;
    INSERT INTO geo.route_poi_dependencies (route_id, route_version, poi_id, position_revision_id)
    SELECT route, 1, poi_id, id FROM geo.poi_position_revisions WHERE poi_id = first_place;
    UPDATE geo.route_geometry_versions SET sealed_at = clock_timestamp() WHERE (route_id, version) = (route, 1);
    UPDATE geo.route_geometries SET head_version = 1 WHERE route_id = route;
    INSERT INTO geo.route_hold_batches (travel_operation_id, trip_id) VALUES (hold, trip);
    INSERT INTO geo.route_geometry_holds (travel_operation_id, route_id, route_version) VALUES (hold, route, 1);
END;
$fixture$;
`);
    const records = [
      'COPY (SELECT to_jsonb(p) - \'duplicate_conditions_revision_id\' FROM geo.pois p ORDER BY id) TO STDOUT;',
      'COPY (SELECT row_to_json(r) FROM geo.poi_revisions r ORDER BY id) TO STDOUT;',
      'COPY (SELECT row_to_json(p) FROM geo.poi_position_revisions p ORDER BY id) TO STDOUT;',
      'COPY (SELECT row_to_json(l) FROM geo.trip_pois l ORDER BY trip_id, poi_id) TO STDOUT;',
      'COPY (SELECT row_to_json(d) FROM geo.route_poi_dependencies d ORDER BY route_id, route_version, poi_id) TO STDOUT;',
      'COPY (SELECT row_to_json(h) FROM geo.route_geometry_holds h ORDER BY travel_operation_id, route_id) TO STDOUT;',
    ];
    const before = records.map(record => sql(record));
    applyMigrations({ database });
    assert.deepEqual(records.map(record => sql(record)), before);
    checkPoiDuplicateStorage(sql);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Geo 0014 сохраняет POI, позиции, поездки и зависимости публикации, проверяет условия и инварианты дублей.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-comment-reports-upgrade-'));
  try {
    copyHistoricalMigrations(prior, {
      filter: entry => ![
        feedCommentReportsMigration, feedEntryReportsMigration, tripReviewsMigration, tripReviewReportsMigration,
        tripReviewDiscussionsMigration, organizationAchievementMigration,
      ].includes(basename(entry)),
    });
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_social_runtime;
WITH entry AS (
    INSERT INTO social.feed_posts (author_id, audience, text)
    VALUES (gen_random_uuid(), 'world', 'Moderation upgrade fixture') RETURNING id, author_id
), comment AS (
    INSERT INTO social.feed_comments (entry_kind, entry_id, author_id, text)
    SELECT 'post', id, author_id, 'Original comment' FROM entry RETURNING id, entry_id
), reaction AS (
    INSERT INTO social.feed_comment_likes (comment_id, viewer_id)
    SELECT id, gen_random_uuid() FROM comment
)
INSERT INTO social.feed_reports (entry_kind, entry_id, reporter_id, reason)
SELECT 'post', entry_id, gen_random_uuid(), 'Original entry report' FROM comment;
`);
    applyMigrations({ database });
    sql(contract);
    sql(`
SET LOCAL ROLE tropio_social_runtime;
DO $fixture$
BEGIN
    IF NOT EXISTS (
        SELECT FROM social.feed_comments c JOIN social.feed_comment_likes l ON l.comment_id = c.id
        JOIN social.feed_reports r ON (r.entry_kind,r.entry_id) = (c.entry_kind,c.entry_id)
        WHERE c.text = 'Original comment' AND c.edited_at IS NULL AND c.hidden_at IS NULL AND r.reason = 'Original entry report'
    ) OR EXISTS (SELECT FROM social.feed_comment_reports)
      OR EXISTS (SELECT FROM social.feed_comment_report_decisions) THEN
        RAISE EXCEPTION 'Comment moderation upgrade changed existing discussion or inferred reports';
    END IF;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Обновление Social 0011 → 0012 сохраняет старые комментарии, реакции и жалобы на записи. Очередь модерации пуста.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-entry-reports-upgrade-'));
  try {
    copyHistoricalMigrations(prior, {
      filter: entry => ![feedEntryReportsMigration, tripReviewsMigration, tripReviewReportsMigration, tripReviewDiscussionsMigration, organizationAchievementMigration].includes(basename(entry)),
    });
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_social_runtime;
INSERT INTO social.feed_reports (entry_kind, entry_id, reporter_id, reason)
VALUES ('post', gen_random_uuid(), gen_random_uuid(), 'Original report');
`);
    applyMigrations({ database });
    sql(contract);
    sql(`
SET LOCAL ROLE tropio_social_runtime;
DO $fixture$
BEGIN
    IF NOT EXISTS (SELECT FROM social.feed_reports WHERE reason = 'Original report' AND snapshot IS NULL)
      OR EXISTS (SELECT FROM social.feed_entry_report_decisions)
      OR EXISTS (SELECT FROM social.hidden_feed_entries) THEN
        RAISE EXCEPTION 'Entry moderation upgrade altered historical reports or inferred decisions';
    END IF;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Обновление Social 0012 → 0013 сохраняет старые жалобы без снимков, решений и скрытия записей.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-trip-reviews-upgrade-'));
  try {
    copyHistoricalMigrations(prior, {
      filter: entry => ![tripReviewsMigration, tripReviewReportsMigration, tripReviewDiscussionsMigration, organizationAchievementMigration].includes(basename(entry)),
    });
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_social_runtime;
INSERT INTO social.organizer_ratings (organizer_id, participant_id, trip_id, stars)
VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 4);
`);
    applyMigrations({ database });
    sql(contract);
    sql(`
SET LOCAL ROLE tropio_social_runtime;
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM social.organizer_ratings WHERE stars = 4) <> 1
      OR EXISTS (SELECT FROM social.trip_reviews)
      OR EXISTS (SELECT FROM social.trip_review_rating_changes) THEN
        RAISE EXCEPTION 'Trip reviews upgrade altered the organizer rating';
    END IF;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Обновление Social 0013 → 0014 сохраняет оценки организаторов и создаёт отдельные отзывы о поездках.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-trip-review-reports-upgrade-'));
  try {
    copyHistoricalMigrations(prior, {
      filter: entry => ![tripReviewReportsMigration, tripReviewDiscussionsMigration, organizationAchievementMigration].includes(basename(entry)),
    });
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_social_runtime;
INSERT INTO social.trip_reviews (trip_id, author_id, stars, review_text)
VALUES (gen_random_uuid(), gen_random_uuid(), 5, 'Original trip review');
`);
    applyMigrations({ database });
    sql(contract);
    sql(`
SET LOCAL ROLE tropio_social_runtime;
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM social.trip_reviews WHERE review_text = 'Original trip review'
        AND stars = 5 AND text_hidden_at IS NULL) <> 1
      OR EXISTS (SELECT FROM social.trip_review_reports)
      OR EXISTS (SELECT FROM social.trip_review_report_decisions) THEN
        RAISE EXCEPTION 'Trip review moderation upgrade changed existing reviews or inferred reports';
    END IF;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Обновление Social 0014 → 0015 сохраняет текст и звёзды существующего отзыва.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-trip-review-discussions-upgrade-'));
  try {
    copyHistoricalMigrations(prior, { filter: entry => ![tripReviewDiscussionsMigration, organizationAchievementMigration].includes(basename(entry)) });
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_social_runtime;
WITH review AS (
    INSERT INTO social.trip_reviews (trip_id, author_id, stars, review_text)
    VALUES (gen_random_uuid(), gen_random_uuid(), 5, 'Original review') RETURNING id, review_text
), report AS (
    INSERT INTO social.trip_review_reports (review_id, reporter_id, snapshot_text, reason)
    SELECT id, gen_random_uuid(), review_text, 'Original report' FROM review RETURNING id
)
INSERT INTO social.trip_review_report_decisions (report_id, action, basis, decided_by)
SELECT id, 'reject', 'Original decision', gen_random_uuid() FROM report;
`);
    applyMigrations({ database });
    sql(contract);
    sql(`
SET LOCAL ROLE tropio_social_runtime;
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM social.trip_review_reports r
        JOIN social.trip_review_report_decisions d ON d.report_id = r.id
        JOIN social.trip_reviews v ON v.id = r.review_id
        WHERE r.reply_id IS NULL AND r.snapshot_text = 'Original review' AND r.reason = 'Original report'
        AND d.action = 'reject' AND d.basis = 'Original decision' AND v.stars = 5) <> 1
      OR EXISTS (SELECT FROM social.trip_review_replies)
      OR EXISTS (SELECT FROM social.trip_review_useful) THEN
        RAISE EXCEPTION 'Trip discussion upgrade changed an existing review or a resolved report';
    END IF;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Обновление Social 0015 → 0016 сохраняет отзыв, жалобу и решение. Ответы и полезность начинают с пустых таблиц.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-messaging-upgrade-'));
  const messagingOwners = migrationOwners.filter(owner => owner !== 'commerce');
  const owners = messagingOwners.filter(owner => owner !== 'messaging');
  try {
    copyHistoricalMigrations(prior, {
      filter: entry => ![
        messagingPlatformMigration, commercePlatformMigration, messagingActivityMigration, chatNotificationFactsMigration,
        messageInteractionsMigration, messageMediaMigration, messageAttachmentsMigration, messageReceiptsMigration,
      ].includes(basename(entry)),
    });
    applyMigrations({ database, directory: prior, owners });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
INSERT INTO travel.trips (owner_user_id, created_by_user_id, title)
VALUES (gen_random_uuid(), gen_random_uuid(), 'Messaging upgrade fixture');
RESET ROLE;
SET LOCAL ROLE tropio_social_runtime;
INSERT INTO social.friendships (first_user_id, second_user_id)
VALUES ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
`);
    checkHistory(sql, countMigrations(prior, owners));
    cpSync(join(migrationDirectory, 'platform', messagingPlatformMigration), join(prior, 'platform', messagingPlatformMigration));
    applyMigrations({ database, directory: prior, owners: messagingOwners });
    checkMessaging(sql);
    sql(`
SET LOCAL ROLE tropio_messaging_runtime;
WITH advanced AS (
    UPDATE messaging.conversations SET last_message_position = 2 WHERE kind = 'trip' RETURNING id
)
INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, created_at)
SELECT id, 2, gen_random_uuid(), gen_random_uuid(), 'Latest message by position', '2000-01-01 11:00:00.123456 UTC'
FROM advanced;
`);
    checkHistory(sql, countMigrations(prior, messagingOwners));
    for (const migration of [messagingActivityMigration, chatNotificationFactsMigration]) {
      cpSync(join(migrationDirectory, 'messaging', migration), join(prior, 'messaging', migration));
    }
    applyMigrations({ database, directory: prior, owners: messagingOwners });
    checkHistory(sql, countMigrations(prior, messagingOwners));
    applyMigrations({ database });
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    sql(`
DO $fixture$
BEGIN
    IF NOT EXISTS (SELECT FROM travel.trips WHERE title = 'Messaging upgrade fixture')
       OR NOT EXISTS (SELECT FROM social.friendships WHERE ended_at IS NULL)
       OR (SELECT count(*) FROM messaging.messages) <> 2
       OR (SELECT count(*) FROM messaging.read_positions) <> 1
       OR EXISTS (SELECT FROM messaging.chat_notification_facts)
       OR EXISTS (SELECT FROM messaging.messages WHERE reply_to_message_id IS NOT NULL)
       OR EXISTS (SELECT FROM messaging.message_reactions)
       OR EXISTS (SELECT FROM messaging.messages WHERE media_id IS NOT NULL)
       OR EXISTS (SELECT FROM messaging.conversation_media)
       OR EXISTS (SELECT FROM messaging.conversation_media_retired_objects)
       OR EXISTS (SELECT FROM messaging.message_media_listens)
       OR EXISTS (SELECT FROM messaging.messages WHERE attachment_count <> 0 OR location IS NOT NULL)
       OR EXISTS (SELECT FROM messaging.conversation_attachments)
       OR EXISTS (SELECT FROM messaging.conversation_attachment_retired_objects)
       OR EXISTS (SELECT FROM messaging.message_attachments) THEN
        RAISE EXCEPTION 'Messaging upgrade or reapplication changed existing data';
    END IF;
    IF NOT EXISTS (SELECT FROM messaging.conversations WHERE kind = 'direct' AND last_message_at IS NULL)
       OR NOT EXISTS (SELECT FROM messaging.conversations WHERE kind = 'trip'
                       AND last_message_at = '2000-01-01 11:00:00.123456 UTC')
       OR has_column_privilege('tropio_messaging_runtime', 'messaging.conversations', 'last_message_at', 'UPDATE') THEN
        RAISE EXCEPTION 'Messaging activity backfill must match the latest message position and preserve runtime privileges';
    END IF;
END;
$fixture$;
`);
    checkMessageInteractions(sql);
    checkMessageMedia(sql);
    checkMessageAttachments(sql);
    log('Обновление Messaging сохраняет данные Travel, Social, переписку и отметки и восстанавливает время активности.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-attachment-upgrade-'));
  try {
    copyHistoricalMigrations(prior, {
      filter: entry => ![messageAttachmentsMigration, messageReceiptsMigration].includes(basename(entry)),
    });
    applyMigrations({ database, directory: prior });
    checkMessaging(sql);
    checkMessageMedia(sql);
    const snapshot = `COPY (
      SELECT m.id, m.position, m.text, m.media_id, cm.kind, cm.duration_ms
      FROM messaging.messages m LEFT JOIN messaging.conversation_media cm ON cm.id = m.media_id ORDER BY m.id
    ) TO STDOUT;`;
    const before = sql(snapshot);
    assert(before.includes('voice'));
    cpSync(join(migrationDirectory, 'messaging', messageAttachmentsMigration), join(prior, 'messaging', messageAttachmentsMigration));
    applyMigrations({ database, directory: prior });
    assert.equal(sql(snapshot), before);
    assert.equal(sql(`COPY (SELECT count(*) FROM messaging.messages WHERE attachment_count <> 0 OR location IS NOT NULL) TO STDOUT;`).trim(), '0');
    assert.equal(applyMigrations({ database, directory: prior }), '');
    checkHistory(sql, countMigrations(prior));
    checkMessageAttachments(sql);
    log('Обновление Messaging 0005 → 0006 сохраняет сообщения и записи и проверяет связи файлов и точек.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-receipts-upgrade-'));
  try {
    copyHistoricalMigrations(prior, { filter: entry => basename(entry) !== messageReceiptsMigration });
    applyMigrations({ database, directory: prior });
    const author = '00000000-0000-4000-8000-000000000001';
    const reader = '00000000-0000-4000-8000-000000000002';
    const late = '00000000-0000-4000-8000-000000000003';
    const group = '00000000-0000-4000-8000-000000000010';
    const direct = '00000000-0000-4000-8000-000000000011';
    sql(`
SET LOCAL ROLE tropio_messaging_runtime;
INSERT INTO messaging.conversations (id, kind, trip_id, direct_user_low_id, direct_user_high_id, last_message_position)
VALUES ('${group}', 'trip', gen_random_uuid(), NULL, NULL, 3), ('${direct}', 'direct', NULL, '${author}', '${reader}', 2);
INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text)
VALUES ('${group}', 1, '${author}', gen_random_uuid(), 'group-read'),
       ('${group}', 2, '${author}', gen_random_uuid(), 'group-unknown'),
       ('${group}', 3, '${author}', gen_random_uuid(), 'group-sent'),
       ('${direct}', 1, '${author}', gen_random_uuid(), 'direct-read'),
       ('${direct}', 2, '${author}', gen_random_uuid(), 'direct-sent');
INSERT INTO messaging.read_positions (conversation_id, user_id, message_position)
VALUES ('${group}', '${reader}', 2), ('${group}', '${late}', 3), ('${direct}', '${reader}', 1);
INSERT INTO messaging.chat_notification_facts (conversation_id, message_id, recipient_user_id, occurred_at, acknowledged_at)
SELECT conversation_id, id, '${reader}', created_at, clock_timestamp() FROM messaging.messages
WHERE text IN ('group-read', 'group-sent');
`);
    const original = 'COPY (SELECT id, conversation_id, position, text FROM messaging.messages ORDER BY text) TO STDOUT;';
    const before = sql(original);
    applyMigrations({ database });
    assert.equal(sql(original), before);
    assert.equal(sql(`COPY (
      SELECT m.text, m.receipt_recipients_known::integer, r.recipient_user_id,
             (r.read_order IS NOT NULL)::integer, (r.read_at IS NOT NULL)::integer, (r.delivered_at IS NOT NULL)::integer
      FROM messaging.messages m LEFT JOIN messaging.message_receipts r ON r.message_id = m.id ORDER BY m.text
    ) TO STDOUT WITH (FORMAT CSV);`).trim(), [
      `direct-read,1,${reader},1,0,0`,
      `direct-sent,1,${reader},0,0,0`,
      `group-read,1,${reader},1,0,0`,
      `group-sent,1,${reader},0,0,0`,
      'group-unknown,0,,0,0,0',
    ].join('\n'));
    sql(`
SET LOCAL ROLE tropio_messaging_runtime;
DO $fixture$
BEGIN
    IF NOT has_sequence_privilege('messaging.message_read_order', 'USAGE')
       OR has_sequence_privilege('messaging.message_read_order', 'UPDATE')
       OR has_column_privilege('messaging.messages', 'receipt_recipients_known', 'UPDATE')
       OR has_column_privilege('messaging.message_receipts', 'recipient_user_id', 'UPDATE')
       OR has_table_privilege('messaging.message_receipts', 'DELETE, TRUNCATE') THEN
        RAISE EXCEPTION 'Unexpected runtime rights for receipt snapshots';
    END IF;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Обновление Messaging 0006 → 0007 сохраняет состав, отметки без времени и исходные сообщения.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-chat-publication-upgrade-'));
  try {
    copyHistoricalMigrations(prior, {
      filter: entry => ![chatPublicationMigration, organizationDeparturesMigration, ...departureSeriesMigrations, ...paidParticipationMigrations, ...paidPublicationMigrations, checkoutMigration, partnerVerificationMigration, ...travelMigrationsSinceOrganizationCompletion].includes(basename(entry)),
    });
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
DO $fixture$
DECLARE
    fixture record;
    trip uuid;
    organizer uuid := gen_random_uuid();
    revision uuid;
    operation uuid;
    publication uuid;
    audit uuid;
    snapshot_version integer;
BEGIN
    FOR fixture IN SELECT * FROM (VALUES
        ('Active publication', 'planned', 'public', false, true, false),
        ('Started publication', 'in_progress', 'public', false, true, false),
        ('Unpublished trip', 'planned', 'public', false, false, false),
        ('Archived trip', 'in_progress', 'public', true, false, false),
        ('Private trip', 'planned', 'private', false, false, false),
        ('Legacy completed trip', 'completed', 'public', false, true, false),
        ('Legacy cancelled trip', 'cancelled', 'public', false, true, false),
        ('Completed with final roster', 'completed', 'public', false, true, true),
        ('Archived with final roster', 'completed', 'public', true, false, true)
    ) AS state(title, lifecycle, visibility, archived, published, final_roster) LOOP
        INSERT INTO travel.trips (owner_user_id, created_by_user_id, title, lifecycle, visibility, archived_at, version)
        VALUES (organizer, organizer, fixture.title, fixture.lifecycle, fixture.visibility,
                CASE WHEN fixture.archived THEN statement_timestamp() END, 2)
        RETURNING id, trip_revision_id INTO trip, revision;
        FOR snapshot_version IN 1..2 LOOP
            INSERT INTO travel.route_operations (trip_id, initiator_user_id, kind, status, expected_trip_revision_id,
                idempotency_key, request_fingerprint, created_at, manifest_sealed_at, finished_at, deadline_at, result_trip_revision_id)
            VALUES (trip, organizer, 'publish', 'succeeded', revision, gen_random_uuid(), 'fixture', statement_timestamp(),
                statement_timestamp(), statement_timestamp(), statement_timestamp() + interval '1 minute', revision)
            RETURNING id INTO operation;
            INSERT INTO travel.trip_versions (trip_id, trip_version, operation_id, snapshot)
            VALUES (trip, snapshot_version, operation, '{}') RETURNING publication_id INTO publication;
        END LOOP;
        IF fixture.published THEN
            UPDATE travel.trips SET publication_id = publication WHERE id = trip;
        END IF;
        IF fixture.final_roster THEN
            INSERT INTO travel.trip_audit_events (trip_id, action)
            VALUES (trip, 'trip.lifecycle.completed') RETURNING id INTO audit;
            INSERT INTO travel.trip_chat_roster_snapshots (trip_id, audit_event_id, organizer_user_id)
            VALUES (trip, audit, organizer);
        END IF;
    END LOOP;
END;
$fixture$;
`);
    checkHistory(sql, countMigrations(prior));
    applyMigrations({ database });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM travel.trip_chat_publication_facts) <> 4
       OR (SELECT count(*) FROM travel.trip_chat_publication_facts f
           JOIN travel.trips t ON (t.id, t.publication_id) = (f.trip_id, f.publication_id)
           WHERE t.title IN ('Active publication', 'Started publication') AND f.acknowledged_at IS NULL) <> 2
       OR (SELECT count(*) FROM travel.trip_chat_publication_facts f
           JOIN travel.trip_chat_roster_snapshots s ON s.trip_id = f.trip_id
           JOIN travel.trip_versions v ON (v.trip_id, v.publication_id) = (f.trip_id, f.publication_id)
           WHERE v.trip_version = 2 AND f.acknowledged_at IS NULL) <> 2
       OR (SELECT count(*) FROM travel.trip_chat_roster_snapshots) <> 2 THEN
        RAISE EXCEPTION 'Chat publication upgrade must queue live publications and trips with saved final rosters';
    END IF;
    IF has_table_privilege('travel.trip_chat_publication_facts', 'DELETE, TRUNCATE')
       OR has_column_privilege('travel.trip_chat_publication_facts', 'trip_id', 'UPDATE')
       OR has_column_privilege('travel.trip_chat_publication_facts', 'publication_id', 'UPDATE') THEN
        RAISE EXCEPTION 'Travel runtime may only change delivery status';
    END IF;
    BEGIN
        INSERT INTO travel.trip_chat_publication_facts (trip_id, publication_id)
        SELECT other.id, version.publication_id FROM travel.trip_versions version
        JOIN travel.trips t ON t.id = version.trip_id
        CROSS JOIN travel.trips other
        WHERE t.title = 'Active publication' AND version.trip_version = 1 AND other.title = 'Started publication';
        RAISE EXCEPTION 'A publication fact accepted a version from another trip';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
END;
$fixture$;
UPDATE travel.trip_chat_publication_facts SET acknowledged_at = statement_timestamp();
`);
    assert.equal(applyMigrations({ database }), '');
    assert.equal(sql(`COPY (SELECT count(*) FROM travel.trip_chat_publication_facts WHERE acknowledged_at IS NOT NULL) TO STDOUT;`), '4');
    checkHistory(sql, migrationCount);
    log('Обновление Travel 0029 → 0030 добавляет факты действующих публикаций и поездок с итоговым составом.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-notification-upgrade-'));
  try {
    copyHistoricalMigrations(prior, {
      filter: entry => !['0002_web_push.sql', '0003_application_emails.sql', applicationNotificationsMigration, ...decisionMigrations].includes(basename(entry)),
    });
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_notification_runtime;
INSERT INTO notification.notifications (recipient_user_id, trip_id, participant_entry_id, meeting_at, lead_hours, created_at)
VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), '2027-01-02 UTC', 24, '2027-01-01 UTC');
UPDATE notification.notifications SET read_at = '2027-01-01 12:00 UTC';
`);
    const webPush = '0002_web_push.sql';
    cpSync(join(migrationDirectory, 'notification', webPush), join(prior, 'notification', webPush));
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_notification_runtime;
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM notification.notifications WHERE lead_hours = 24 AND read_at = '2027-01-01 12:00 UTC') <> 1
       OR EXISTS (SELECT FROM notification.push_subscriptions)
       OR EXISTS (SELECT FROM notification.push_deliveries) THEN
        RAISE EXCEPTION 'Web Push upgrade must preserve notification history and start without subscriptions';
    END IF;
END;
$fixture$;
`);
    checkHistory(sql, countMigrations(prior));
    log('Обновление Notifications 0001 → 0002 сохраняет историю и начинает с пустой очередью Web Push.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-application-email-upgrade-'));
  try {
    const emailMigration = '0003_application_emails.sql';
    const factMigration = '0021_trip_application_email_facts.sql';
    copyHistoricalMigrations(prior, {
      filter: entry => ![emailMigration, factMigration, applicationNotificationsMigration, ...decisionMigrations].includes(basename(entry)),
    });
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
WITH trip AS (
    INSERT INTO travel.trips (owner_user_id, created_by_user_id, title)
    VALUES (gen_random_uuid(), gen_random_uuid(), 'Application email upgrade') RETURNING id
)
INSERT INTO travel.trip_applications (trip_id, applicant_user_id)
SELECT id, gen_random_uuid() FROM trip;
RESET ROLE;
SET LOCAL ROLE tropio_notification_runtime;
INSERT INTO notification.notifications (recipient_user_id, trip_id, participant_entry_id, meeting_at, lead_hours, created_at)
VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), '2027-01-02 UTC', 24, '2027-01-01 UTC');
`);
    cpSync(join(migrationDirectory, 'notification', emailMigration), join(prior, 'notification', emailMigration));
    cpSync(join(migrationDirectory, 'travel', factMigration), join(prior, 'travel', factMigration));
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM travel.trip_applications WHERE status = 'pending') <> 1
       OR EXISTS (SELECT FROM travel.trip_application_email_facts) THEN
        RAISE EXCEPTION 'The email upgrade must preserve applications without replaying older applications';
    END IF;
END;
$fixture$;
RESET ROLE;
SET LOCAL ROLE tropio_notification_runtime;
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM notification.notifications) <> 1
       OR EXISTS (SELECT FROM notification.application_email_preferences)
       OR EXISTS (SELECT FROM notification.application_email_deliveries) THEN
        RAISE EXCEPTION 'The email upgrade must preserve reminders and start with empty preferences and deliveries';
    END IF;
END;
$fixture$;
`);
    checkHistory(sql, countMigrations(prior));
    log('Обновление Travel 0020 → 0021 и Notifications 0002 → 0003 сохраняет заявки и уведомления. Очередь email пуста.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-application-notification-upgrade-'));
  try {
    copyHistoricalMigrations(prior, {
      filter: entry => ![applicationNotificationsMigration, ...decisionMigrations].includes(basename(entry)),
    });
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_notification_runtime;
WITH reminder AS (
    INSERT INTO notification.notifications (recipient_user_id, trip_id, participant_entry_id, meeting_at, lead_hours, created_at, read_at)
    VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), '2027-01-02 UTC', 24, '2027-01-01 UTC', '2027-01-01 02:00 UTC')
    RETURNING id, recipient_user_id
), device AS (
    INSERT INTO notification.push_subscriptions (id, recipient_user_id, session_id, endpoint, p256dh, auth, vapid_public_key)
    SELECT gen_random_uuid(), recipient_user_id, gen_random_uuid(), 'https://push.example.test/device', repeat('p', 87), repeat('a', 22), repeat('v', 87)
    FROM reminder RETURNING id
)
INSERT INTO notification.push_deliveries (notification_id, subscription_id, next_attempt_at, expires_at)
SELECT reminder.id, device.id, '2027-01-01 01:00 UTC', '2027-01-01 02:00 UTC' FROM reminder CROSS JOIN device;
WITH preference AS (
    INSERT INTO notification.application_email_preferences (recipient_user_id, enabled_at)
    VALUES (gen_random_uuid(), '2027-01-01 UTC') RETURNING recipient_user_id, generation
)
INSERT INTO notification.application_email_deliveries (application_id, recipient_user_id, trip_id, generation, status, attempts)
SELECT gen_random_uuid(), recipient_user_id, gen_random_uuid(), generation, 'sent', 1 FROM preference;
`);
    cpSync(join(migrationDirectory, 'notification', applicationNotificationsMigration), join(prior, 'notification', applicationNotificationsMigration));
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_notification_runtime;
DO $fixture$
BEGIN
    IF NOT EXISTS (
        SELECT FROM notification.notifications n JOIN notification.push_deliveries p ON p.notification_id = n.id
        JOIN notification.push_subscriptions s ON s.id = p.subscription_id AND s.recipient_user_id = n.recipient_user_id
        WHERE n.kind = 'trip_meeting_reminder' AND n.application_id IS NULL AND n.read_at = '2027-01-01 02:00 UTC'
    ) OR NOT EXISTS (
        SELECT FROM notification.application_email_deliveries d
        JOIN notification.application_email_preferences p USING (recipient_user_id, generation)
        WHERE d.status = 'sent' AND d.attempts = 1 AND p.enabled_at = '2027-01-01 UTC'
    ) OR EXISTS (SELECT FROM notification.notifications WHERE kind = 'trip_application_created') THEN
        RAISE EXCEPTION 'Application notification upgrade changed existing reminders, push or email state';
    END IF;
END;
$fixture$;
`);
    checkHistory(sql, countMigrations(prior));
    log('Обновление Notifications 0003 → 0004 сохраняет прочтение, Web Push и состояние email.');
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
WITH trip AS (
    INSERT INTO travel.trips (owner_user_id, created_by_user_id, title)
    VALUES (gen_random_uuid(), gen_random_uuid(), 'Participation confirmation upgrade') RETURNING id
), application AS (
    INSERT INTO travel.trip_applications (trip_id, applicant_user_id)
    SELECT id, gen_random_uuid() FROM trip RETURNING id, trip_id
), fact AS (
    INSERT INTO travel.trip_application_email_facts (application_id, recipient_user_id)
    SELECT application.id, gen_random_uuid() FROM application
)
INSERT INTO travel.trip_participants (trip_id, user_id)
SELECT id, gen_random_uuid() FROM trip;
RESET ROLE;
SET LOCAL ROLE tropio_notification_runtime;
INSERT INTO notification.notifications (id, kind, recipient_user_id, trip_id, application_id, created_at, read_at)
VALUES ('00000000-0000-4000-8000-000000000022', 'trip_application_created',
    gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), '2027-01-01 UTC', '2027-01-02 UTC');
`);
    for (const [owner, migration] of Object.entries(confirmationMigrations)) {
      cpSync(join(migrationDirectory, owner, migration), join(prior, owner, migration));
    }
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM travel.trip_participants WHERE status = 'confirmed') <> 1
       OR (SELECT count(*) FROM travel.trip_application_email_facts) <> 1
       OR EXISTS (SELECT FROM travel.trip_participant_confirmation_facts) THEN
        RAISE EXCEPTION 'Confirmation migration must preserve previous Travel state without replaying older participation';
    END IF;
END;
$fixture$;
RESET ROLE;
SET LOCAL ROLE tropio_notification_runtime;
DO $fixture$
BEGIN
    IF NOT EXISTS (
        SELECT FROM notification.notifications n JOIN notification.push_deliveries p ON p.notification_id = n.id
        JOIN notification.push_subscriptions s ON s.id = p.subscription_id AND s.recipient_user_id = n.recipient_user_id
        WHERE n.kind = 'trip_meeting_reminder' AND n.read_at = '2027-01-01 02:00 UTC'
    ) OR NOT EXISTS (
        SELECT FROM notification.application_email_deliveries WHERE status = 'sent' AND attempts = 1
    ) OR NOT EXISTS (
        SELECT FROM notification.notifications WHERE id = '00000000-0000-4000-8000-000000000022'
            AND kind = 'trip_application_created' AND read_at = '2027-01-02 UTC'
    ) OR EXISTS (SELECT FROM notification.notifications WHERE kind = 'trip_participant_confirmed') THEN
        RAISE EXCEPTION 'Confirmation migration must preserve existing inbox, email and Web Push state';
    END IF;
END;
$fixture$;
INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, participant_entry_id, created_at)
SELECT 'trip_participant_confirmed', recipient_user_id, trip_id, participant_entry_id, created_at
FROM notification.notifications WHERE kind = 'trip_meeting_reminder';
DO $fixture$
BEGIN
    BEGIN
        INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, participant_entry_id, created_at)
        SELECT 'trip_participant_confirmed', recipient_user_id, trip_id, participant_entry_id, created_at
        FROM notification.notifications WHERE kind = 'trip_meeting_reminder';
        RAISE EXCEPTION 'Duplicate confirmation accepted';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, application_id, created_at)
        VALUES ('trip_participant_confirmed', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), '2027-01-01 UTC');
        RAISE EXCEPTION 'Confirmation with application ID and no participant entry accepted';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
END;
$fixture$;
`);
    checkHistory(sql, countMigrations(prior));
    log('Обновление Travel 0021 → 0022 и Notifications 0004 → 0005 сохраняет прежнюю историю и проверяет форму и уникальность подтверждения.');
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
INSERT INTO travel.trip_applications (id, trip_id, applicant_user_id, status, decided_at)
SELECT '00000000-0000-4000-8000-000000000023', trip_id, gen_random_uuid(), 'declined', '2027-01-02 UTC'
FROM travel.trip_applications WHERE status = 'pending';
`);
    for (const [owner, migration] of Object.entries(declineMigrations)) {
      cpSync(join(migrationDirectory, owner, migration), join(prior, owner, migration));
    }
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
DO $fixture$
BEGIN
    IF NOT EXISTS (
        SELECT FROM travel.trip_applications WHERE id = '00000000-0000-4000-8000-000000000023'
            AND status = 'declined' AND decided_at = '2027-01-02 UTC'
    ) OR EXISTS (SELECT FROM travel.trip_application_decline_facts)
       OR (SELECT count(*) FROM travel.trip_application_email_facts) <> 1 THEN
        RAISE EXCEPTION 'Decline migration must preserve Travel history without replaying previous decisions';
    END IF;
END;
$fixture$;
RESET ROLE;
SET LOCAL ROLE tropio_notification_runtime;
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM notification.notifications) <> 3 OR NOT EXISTS (
        SELECT FROM notification.notifications n JOIN notification.push_deliveries p ON p.notification_id = n.id
        WHERE n.kind = 'trip_meeting_reminder' AND n.read_at = '2027-01-01 02:00 UTC'
    ) OR NOT EXISTS (
        SELECT FROM notification.notifications WHERE id = '00000000-0000-4000-8000-000000000022'
            AND kind = 'trip_application_created' AND read_at = '2027-01-02 UTC'
    ) OR NOT EXISTS (
        SELECT FROM notification.notifications WHERE kind = 'trip_participant_confirmed' AND read_at IS NULL
    ) OR NOT EXISTS (
        SELECT FROM notification.application_email_deliveries WHERE status = 'sent' AND attempts = 1
    ) THEN
        RAISE EXCEPTION 'Decline migration must preserve previous notifications, email and Web Push state';
    END IF;
END;
$fixture$;
INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, application_id, created_at)
SELECT 'trip_application_declined', gen_random_uuid(), trip_id, application_id, created_at
FROM notification.notifications WHERE kind = 'trip_application_created';
DO $fixture$
BEGIN
    BEGIN
        INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, application_id, created_at)
        SELECT kind, recipient_user_id, trip_id, application_id, created_at
        FROM notification.notifications WHERE kind = 'trip_application_declined';
        RAISE EXCEPTION 'Duplicate decline accepted';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, participant_entry_id, created_at)
        VALUES ('trip_application_declined', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), '2027-01-01 UTC');
        RAISE EXCEPTION 'Decline with a participant ID and no application ID accepted';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
END;
$fixture$;
`);
    checkHistory(sql, countMigrations(prior));
    log('Обновление Travel 0022 → 0023 и Notifications 0005 → 0006 сохраняет прежние записи и проверяет форму и уникальность отклонения.');
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
INSERT INTO travel.trip_participants (id, trip_id, user_id, status)
SELECT '00000000-0000-4000-8000-000000000024', trip_id, gen_random_uuid(), 'removed'
FROM travel.trip_participants WHERE status = 'confirmed';
`);
    for (const [owner, migration] of [['travel', removalMigrations[0]], ['notification', removalMigrations[1]]]) {
      cpSync(join(migrationDirectory, owner, migration), join(prior, owner, migration));
    }
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
DO $fixture$
BEGIN
    IF NOT EXISTS (
        SELECT FROM travel.trip_participants WHERE id = '00000000-0000-4000-8000-000000000024' AND status = 'removed'
    ) OR (SELECT count(*) FROM travel.trip_participants WHERE status = 'confirmed') <> 1
       OR EXISTS (SELECT FROM travel.trip_participant_removal_facts) THEN
        RAISE EXCEPTION 'Removal migration must preserve Travel participation history without replaying previous removals';
    END IF;
END;
$fixture$;
RESET ROLE;
SET LOCAL ROLE tropio_notification_runtime;
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM notification.notifications) <> 4 OR NOT EXISTS (
        SELECT FROM notification.notifications n JOIN notification.push_deliveries p ON p.notification_id = n.id
        WHERE n.kind = 'trip_meeting_reminder' AND n.read_at = '2027-01-01 02:00 UTC'
    ) OR NOT EXISTS (
        SELECT FROM notification.notifications WHERE id = '00000000-0000-4000-8000-000000000022'
            AND kind = 'trip_application_created' AND read_at = '2027-01-02 UTC'
    ) OR NOT EXISTS (
        SELECT FROM notification.notifications WHERE kind = 'trip_participant_confirmed' AND read_at IS NULL
    ) OR NOT EXISTS (
        SELECT FROM notification.notifications WHERE kind = 'trip_application_declined' AND read_at IS NULL
    ) OR NOT EXISTS (
        SELECT FROM notification.application_email_deliveries WHERE status = 'sent' AND attempts = 1
    ) THEN
        RAISE EXCEPTION 'Removal migration must preserve previous notifications, email and Web Push state';
    END IF;
END;
$fixture$;
INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, participant_entry_id, created_at)
SELECT 'trip_participant_removed', recipient_user_id, trip_id, participant_entry_id, created_at
FROM notification.notifications WHERE kind = 'trip_participant_confirmed';
DO $fixture$
BEGIN
    BEGIN
        INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, participant_entry_id, created_at)
        SELECT kind, recipient_user_id, trip_id, participant_entry_id, created_at
        FROM notification.notifications WHERE kind = 'trip_participant_removed';
        RAISE EXCEPTION 'Duplicate removal accepted';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO notification.notifications (kind, recipient_user_id, trip_id, participant_entry_id, meeting_at, lead_hours, created_at)
        SELECT 'trip_participant_removed', recipient_user_id, trip_id, participant_entry_id, meeting_at, lead_hours, created_at
        FROM notification.notifications WHERE kind = 'trip_meeting_reminder';
        RAISE EXCEPTION 'Removal with meeting details accepted';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
END;
$fixture$;
`);
    checkHistory(sql, countMigrations(prior));
    log('Обновление Travel 0023 → 0024 и Notifications 0006 → 0007 сохраняет историю и отдельные ключи подтверждения и исключения.');

    sql(`
SET LOCAL ROLE tropio_travel_runtime;
INSERT INTO travel.trip_invitations (id, trip_id, inviter_user_id, created_at)
SELECT '00000000-0000-4000-8000-000000000025', id, owner_user_id, '2027-01-03 UTC' FROM travel.trips;
INSERT INTO travel.trip_participant_confirmation_facts (participant_entry_id, recipient_user_id, occurred_at)
SELECT id, user_id, '2027-01-02 UTC' FROM travel.trip_participants WHERE status = 'confirmed';
INSERT INTO travel.trip_application_decline_facts (application_id, occurred_at)
SELECT id, decided_at FROM travel.trip_applications WHERE status = 'declined';
INSERT INTO travel.trip_participant_removal_facts (participant_entry_id, occurred_at)
SELECT id, '2027-01-04 UTC' FROM travel.trip_participants WHERE status = 'removed';
RESET ROLE;
SET LOCAL ROLE tropio_notification_runtime;
UPDATE notification.notifications SET read_at = '2027-01-06 UTC' WHERE kind = 'trip_participant_removed';
`);
    for (const [owner, migration] of Object.entries(friendInvitationMigrations)) {
      cpSync(join(migrationDirectory, owner, migration), join(prior, owner, migration));
    }
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
DO $fixture$
BEGIN
    IF NOT EXISTS (
        SELECT FROM travel.trip_invitations i JOIN travel.trips t ON t.id = i.trip_id
        WHERE i.id = '00000000-0000-4000-8000-000000000025' AND i.inviter_user_id = t.owner_user_id
            AND i.created_at = '2027-01-03 UTC' AND i.revoked_at IS NULL
    ) OR (SELECT count(*) FROM travel.trip_participants WHERE status = 'confirmed') <> 1
       OR NOT EXISTS (
        SELECT FROM travel.trip_participants p JOIN travel.trip_participant_removal_facts f ON f.participant_entry_id = p.id
        WHERE p.id = '00000000-0000-4000-8000-000000000024' AND p.status = 'removed' AND f.occurred_at = '2027-01-04 UTC'
    ) OR NOT EXISTS (
        SELECT FROM travel.trip_participants p JOIN travel.trip_participant_confirmation_facts f ON f.participant_entry_id = p.id
        WHERE p.status = 'confirmed' AND f.recipient_user_id = p.user_id AND f.occurred_at = '2027-01-02 UTC'
    ) OR NOT EXISTS (
        SELECT FROM travel.trip_applications a JOIN travel.trip_application_decline_facts f ON f.application_id = a.id
        WHERE a.status = 'declined' AND f.occurred_at = a.decided_at AND a.decided_at = '2027-01-02 UTC'
    ) OR NOT EXISTS (
        SELECT FROM travel.trip_applications a JOIN travel.trip_application_email_facts f ON f.application_id = a.id
        WHERE a.status = 'pending'
    ) OR EXISTS (SELECT FROM travel.trip_friend_invitations)
       OR EXISTS (SELECT FROM travel.trip_friend_invitation_commands)
       OR EXISTS (SELECT FROM travel.trip_friend_invitation_facts) THEN
        RAISE EXCEPTION 'Addressed invitation migration must preserve Travel history and start empty';
    END IF;
END;
$fixture$;
RESET ROLE;
SET LOCAL ROLE tropio_notification_runtime;
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM notification.notifications) <> 5 OR EXISTS (
        SELECT kind, read_at FROM (VALUES
            ('trip_meeting_reminder', '2027-01-01 02:00 UTC'::timestamptz),
            ('trip_application_created', '2027-01-02 UTC'::timestamptz),
            ('trip_participant_confirmed', NULL::timestamptz),
            ('trip_application_declined', NULL::timestamptz),
            ('trip_participant_removed', '2027-01-06 UTC'::timestamptz)
        ) AS previous(kind, read_at)
        EXCEPT
        SELECT kind, read_at FROM notification.notifications WHERE invitation_id IS NULL AND organizer_user_id IS NULL
    ) THEN
        RAISE EXCEPTION 'Friend invitation migration must preserve read times of all previous notification kinds';
    END IF;
END;
$fixture$;
`);
    checkFriendInvitationNotifications(sql);
    checkHistory(sql, countMigrations(prior));
    log('Обновление Travel 0024 → 0025 и Notifications 0007 → 0008 сохраняет прежнюю историю, время прочтения и проверяет повтор доставки приглашения.');

    cpSync(join(migrationDirectory, 'notification', chatNotificationsMigration), join(prior, 'notification', chatNotificationsMigration));
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_notification_runtime;
DO $fixture$
BEGIN
    IF NOT EXISTS (
        SELECT FROM notification.push_subscriptions s
        JOIN notification.push_deliveries d ON d.subscription_id = s.id
        JOIN notification.notifications n ON n.id = d.notification_id
        WHERE s.endpoint = 'https://push.example.test/device' AND n.kind = 'trip_meeting_reminder'
          AND s.reminders_enabled_at = s.created_at AND s.chat_enabled_at IS NULL
    ) OR EXISTS (SELECT FROM notification.chat_message_facts)
      OR EXISTS (SELECT FROM notification.chat_push_deliveries)
      OR EXISTS (SELECT FROM notification.chat_email_preferences) THEN
        RAISE EXCEPTION 'Chat notifications upgrade must keep existing push subscriptions for reminders and leave chat delivery disabled';
    END IF;
END;
$fixture$;
`);
    checkHistory(sql, countMigrations(prior));
    log('Обновление Notifications 0008 → 0009 сохраняет старую подписку для напоминаний о сборе. Уведомления о сообщениях выключены.');

    sql(`
SET LOCAL ROLE tropio_travel_runtime;
INSERT INTO travel.trip_completions (id, trip_id, participant_id, participant_entry_id, organizer_id, confirmed_at)
SELECT '00000000-0000-4000-8000-000000000026', p.trip_id, p.user_id, p.id, t.owner_user_id, '2027-01-03 02:03:04.123456 UTC'
FROM travel.trip_participants p JOIN travel.trips t ON t.id = p.trip_id
WHERE p.status = 'confirmed';
RESET ROLE;
SET LOCAL ROLE tropio_social_runtime;
INSERT INTO social.achievement_feed_entries (id, participant_id, code, published_at, source_ids)
VALUES ('00000000-0000-4000-8000-000000000033', '00000000-0000-4000-8000-000000000034',
        'guide_1', '2027-01-03 02:03:04.123456 UTC', ARRAY['00000000-0000-4000-8000-000000000035'::uuid]);
`);
    cpSync(join(migrationDirectory, 'travel', tripCompletionEventsMigration), join(prior, 'travel', tripCompletionEventsMigration));
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
DO $fixture$
BEGIN
    IF NOT EXISTS (
        SELECT FROM travel.trip_completions f JOIN travel.trip_participants p ON p.id = f.participant_entry_id
        JOIN travel.trips t ON t.id = f.trip_id
        WHERE f.id = '00000000-0000-4000-8000-000000000026' AND f.participant_id = p.user_id
          AND t.owner_user_id = f.organizer_id AND f.confirmed_at = '2027-01-03 02:03:04.123456 UTC'
          AND f.source_scope = 'unknown' AND f.source_publication_id IS NULL
    ) OR EXISTS (SELECT FROM travel.completion_outbox_events) THEN
        RAISE EXCEPTION 'Completion upgrade changed the previous fact or emitted a historical event';
    END IF;
    BEGIN
        INSERT INTO travel.completion_outbox_events
            (event_id, aggregate_id, aggregate_version, event_type, correlation_id, occurred_at, envelope)
        VALUES (gen_random_uuid(), gen_random_uuid(), 1, 'trip.completion.confirmed', gen_random_uuid(), now(), decode('00', 'hex'));
        RAISE EXCEPTION 'Completion outbox accepted a missing fact';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
END;
$fixture$;
`);
    checkHistory(sql, countMigrations(prior));
    log('Обновление Travel 0025 → 0026 сохраняет точное время и UUID подтверждения без исторического outbox.');

    for (const [owner, migration] of Object.entries(completionReadMigrations)) {
      cpSync(join(migrationDirectory, owner, migration), join(prior, owner, migration));
    }
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
DO $fixture$
BEGIN
    IF EXISTS (SELECT FROM travel.trip_completion_revocations) OR NOT EXISTS (
        SELECT FROM travel.active_trip_completions WHERE id = '00000000-0000-4000-8000-000000000026'
            AND confirmed_at = '2027-01-03 02:03:04.123456 UTC'
    ) THEN
        RAISE EXCEPTION 'Completion reader upgrade changed an existing fact';
    END IF;
END;
$fixture$;
WITH audit AS (
    INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
    SELECT trip_id, participant_id, 'trip.participant.completion.revoke', id FROM travel.trip_completions
    WHERE id = '00000000-0000-4000-8000-000000000026'
    RETURNING id, actor_user_id, object_id
)
INSERT INTO travel.trip_completion_revocations (completion_id, actor_user_id, reason_code, audit_event_id)
SELECT object_id, actor_user_id, 'incorrect_confirmation', id FROM audit;
DO $fixture$
BEGIN
    IF EXISTS (SELECT FROM travel.active_trip_completions WHERE id = '00000000-0000-4000-8000-000000000026')
        OR NOT EXISTS (SELECT FROM travel.trip_completions WHERE id = '00000000-0000-4000-8000-000000000026') THEN
        RAISE EXCEPTION 'Completion revocation must affect reads and preserve completion history';
    END IF;
END;
$fixture$;
RESET ROLE;
SET LOCAL ROLE tropio_social_runtime;
DO $fixture$
BEGIN
    IF EXISTS (SELECT FROM social.completion_feed_entries) OR NOT EXISTS (
        SELECT FROM social.achievement_feed_entries WHERE id = '00000000-0000-4000-8000-000000000033'
            AND published_at = '2027-01-03 02:03:04.123456 UTC' AND code = 'guide_1'
    ) THEN
        RAISE EXCEPTION 'Completion feed migration changed an existing achievement or seeded unexpected rows';
    END IF;
END;
$fixture$;
`);
    checkHistory(sql, countMigrations(prior));
    log('Обновление Travel 0026 → 0027 и Social 0009 → 0010 сохраняет старые факты и закреплённые достижения.');

    sql(`
SET LOCAL ROLE tropio_travel_runtime;
INSERT INTO travel.completion_outbox_events
    (event_id, aggregate_id, aggregate_version, event_type, correlation_id, occurred_at, envelope)
VALUES (gen_random_uuid(), '00000000-0000-4000-8000-000000000026', 1, 'trip.completion.confirmed',
        gen_random_uuid(), '2027-01-03 02:03:04.123 UTC', decode('001122', 'hex'));
RESET ROLE;
SET LOCAL ROLE tropio_social_runtime;
INSERT INTO social.completion_feed_entries (id, participant_id, completed, published_at, source_ids)
VALUES ('00000000-0000-4000-8000-000000000038', '00000000-0000-4000-8000-000000000034', 1,
        '2027-01-03 02:03:04.123456 UTC', ARRAY['00000000-0000-4000-8000-000000000035'::uuid]);
`);
    for (const [owner, migration] of [['travel', completionRevocationMigration], ['social', completionProjectionMigration]]) {
      cpSync(join(migrationDirectory, owner, migration), join(prior, owner, migration));
    }
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
DO $fixture$
DECLARE
    completion uuid := '00000000-0000-4000-8000-000000000026';
BEGIN
    IF NOT EXISTS (
        SELECT FROM travel.trip_completion_revocations
        WHERE completion_id = completion AND command_key IS NULL AND reason_code = 'incorrect_confirmation'
    ) OR NOT EXISTS (
        SELECT FROM travel.completion_outbox_events WHERE aggregate_id = completion AND aggregate_version = 1
            AND envelope = decode('001122', 'hex')
    ) THEN
        RAISE EXCEPTION 'Revocation command migration changed existing facts or event bytes';
    END IF;
    BEGIN
        INSERT INTO travel.completion_outbox_events
            (event_id, aggregate_id, aggregate_version, event_type, correlation_id, occurred_at, envelope)
        VALUES (gen_random_uuid(), completion, 2, 'trip.completion.confirmed', gen_random_uuid(), now(), decode('00', 'hex'));
        RAISE EXCEPTION 'Outbox accepted the wrong fact version for a confirmation';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO travel.completion_outbox_events
            (event_id, aggregate_id, aggregate_version, event_type, correlation_id, occurred_at, envelope)
        VALUES (gen_random_uuid(), completion, 1, 'trip.completion.revoked', gen_random_uuid(), now(), decode('00', 'hex'));
        RAISE EXCEPTION 'Outbox accepted the wrong fact version for a revocation';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    INSERT INTO travel.completion_outbox_events
        (event_id, aggregate_id, aggregate_version, event_type, correlation_id, occurred_at, envelope)
    VALUES (gen_random_uuid(), completion, 2, 'trip.completion.revoked', gen_random_uuid(), now(), decode('00', 'hex'));
END;
$fixture$;
RESET ROLE;
SET LOCAL ROLE tropio_social_runtime;
DO $fixture$
BEGIN
    IF NOT EXISTS (
        SELECT FROM social.completion_feed_entries WHERE id = '00000000-0000-4000-8000-000000000038'
            AND published_at = '2027-01-03 02:03:04.123456 UTC' AND completed = 1
    ) OR EXISTS (SELECT FROM social.trip_completion_facts)
      OR EXISTS (SELECT FROM social.trip_completion_progress)
      OR EXISTS (SELECT FROM social.trip_completion_inbox)
      OR EXISTS (SELECT FROM social.trip_completion_conflicts) THEN
        RAISE EXCEPTION 'Social projection migration changed feed anchors or seeded facts';
    END IF;
END;
$fixture$;
`);
    checkHistory(sql, countMigrations(prior));
    log('Обновление Travel 0027 → 0028 сохраняет факт и исходные байты, допускает только согласованные версии событий.');
    log('Обновление Social 0010 → 0011 сохраняет UUID и время карточки и начинает с пустой проекции.');
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
WITH finished AS (
    UPDATE travel.trips SET lifecycle = 'completed' WHERE title = 'Participation confirmation upgrade'
    RETURNING id, owner_user_id, trip_revision_id
)
INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
SELECT id, owner_user_id, 'trip.lifecycle.completed', trip_revision_id FROM finished;
`);
    cpSync(join(migrationDirectory, 'travel', chatRosterMigration), join(prior, 'travel', chatRosterMigration));
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
DO $fixture$
BEGIN
    IF NOT EXISTS (
        SELECT FROM travel.trips t
        JOIN travel.trip_audit_events audit ON audit.trip_id = t.id
        JOIN travel.trip_participants p ON p.trip_id = t.id
        JOIN travel.trip_completions f ON (f.participant_entry_id, f.trip_id) = (p.id, t.id)
        WHERE t.title = 'Participation confirmation upgrade' AND t.lifecycle = 'completed'
           AND audit.action = 'trip.lifecycle.completed' AND p.status = 'confirmed'
           AND f.id = '00000000-0000-4000-8000-000000000026'
           AND f.confirmed_at = '2027-01-03 02:03:04.123456 UTC'
    ) OR NOT EXISTS (
        SELECT FROM travel.trip_participants WHERE id = '00000000-0000-4000-8000-000000000024' AND status = 'removed'
    ) OR (SELECT count(*) FROM travel.trip_applications WHERE status IN ('pending', 'declined')) <> 2
      OR NOT EXISTS (SELECT FROM travel.trip_invitations WHERE id = '00000000-0000-4000-8000-000000000025') THEN
        RAISE EXCEPTION 'Chat roster upgrade changed existing Travel trip history';
    END IF;
END;
$fixture$;
`);
    checkChatRosterSnapshots(sql);
    checkHistory(sql, countMigrations(prior));
    assert.equal(applyMigrations({ database, directory: prior }), '');
    checkHistory(sql, countMigrations(prior));
    log('Обновление Travel 0028 → 0029 сохраняет состав, заявки, приглашения и подтверждения старого выезда без восстановления снимка.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  sql('CREATE EXTENSION postgis WITH SCHEMA public;');
  const previousOwners = migrationOwners.filter(owner => !['social', 'analytics', 'notification', 'messaging', 'commerce'].includes(owner));
  const beforeCovers = mkdtempSync(join(tmpdir(), 'tropio-travel-upgrade-'));
  try {
    for (const owner of previousOwners) {
      cpSync(join(migrationDirectory, owner), join(beforeCovers, owner), {
        recursive: true,
        filter: entry => !entry.endsWith('.sql') || ((owner !== 'platform' || basename(entry).startsWith('0001_'))
          && (owner !== 'travel' || Number(basename(entry).slice(0, 4)) <= 8)
          && (owner !== 'identity' || Number(basename(entry).slice(0, 4)) <= 2)
          && !laterPoiMigrations.includes(basename(entry))),
      });
    }
    applyMigrations({ database, directory: beforeCovers, owners: previousOwners });
    sql(`
SET LOCAL ROLE tropio_identity_runtime;
INSERT INTO identity.users (email_normalized, display_name, avatar_asset_id)
SELECT 'avatar-upgrade@example.test', 'Avatar upgrade fixture', id FROM identity.avatar_assets ORDER BY id LIMIT 1;
RESET ROLE;
SET LOCAL ROLE tropio_travel_runtime;
WITH old_trip AS (
  INSERT INTO travel.trips (owner_user_id, created_by_user_id, title)
  VALUES (gen_random_uuid(), gen_random_uuid(), 'Travel upgrade fixture') RETURNING id
)
INSERT INTO travel.trip_equipment (trip_id, position, label, required)
SELECT id, 1, 'Термос', true FROM old_trip;
`);
    for (const file of readdirSync(join(migrationDirectory, 'travel')).filter(name => /^00(09|10)_/.test(name))) {
      cpSync(join(migrationDirectory, 'travel', file), join(beforeCovers, 'travel', file));
    }
    applyMigrations({ database, directory: beforeCovers, owners: previousOwners });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
WITH existing AS (
    INSERT INTO travel.personal_equipment (owner_user_id, label)
    VALUES (gen_random_uuid(), 'Старая личная вещь') RETURNING id, owner_user_id, label
)
INSERT INTO travel.equipment_commands (owner_user_id, idempotency_key, request_label, response)
SELECT owner_user_id, gen_random_uuid(), label, jsonb_build_object('id', id, 'label', label, 'scope', 'personal', 'category', 'other') FROM existing;
`);
    const oldFolders = '0011_personal_equipment_groups.sql';
    cpSync(join(migrationDirectory, 'travel', oldFolders), join(beforeCovers, 'travel', oldFolders));
    applyMigrations({ database, directory: beforeCovers, owners: previousOwners });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
INSERT INTO travel.trip_applications (trip_id, applicant_user_id)
SELECT id, gen_random_uuid() FROM travel.trips WHERE title = 'Travel upgrade fixture';
`);
    const oldFavorites = '0012_trip_favorites.sql';
    cpSync(join(migrationDirectory, 'travel', oldFavorites), join(beforeCovers, 'travel', oldFavorites));
    applyMigrations({ database, directory: beforeCovers, owners: previousOwners });
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
INSERT INTO travel.trip_favorites (trip_id, user_id)
SELECT id, owner_user_id FROM travel.trips WHERE title = 'Travel upgrade fixture'
UNION ALL SELECT trip_id, applicant_user_id FROM travel.trip_applications;
`);
    const socialPlatform = '0002_social.sql';
    cpSync(join(migrationDirectory, 'platform', socialPlatform), join(beforeCovers, 'platform', socialPlatform));
    cpSync(join(migrationDirectory, 'social'), join(beforeCovers, 'social'), {
      recursive: true,
      filter: entry => !entry.endsWith('.sql') || basename(entry) === '0001_profile.sql',
    });
    applyMigrations({ database, directory: beforeCovers, owners: [...previousOwners, 'social'] });
    sql(`
SET LOCAL ROLE tropio_social_runtime;
INSERT INTO social.friendships (first_user_id, second_user_id, confirmed_at, ended_at)
VALUES ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '2025-01-01 UTC', '2025-02-01 UTC'),
       ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '2025-03-01 UTC', NULL);
`);
    const socialRequests = '0002_friend_requests.sql';
    cpSync(join(migrationDirectory, 'social', socialRequests), join(beforeCovers, 'social', socialRequests));
    applyMigrations({ database, directory: beforeCovers, owners: [...previousOwners, 'social'] });
    sql(`
SET LOCAL ROLE tropio_social_runtime;
INSERT INTO social.friend_requests (id, sender_id, recipient_id)
VALUES ('00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003');
`);
    const ownersBeforeNotifications = migrationOwners.filter(owner => !['notification', 'messaging', 'commerce'].includes(owner));
    for (const owner of ownersBeforeNotifications) {
      cpSync(join(migrationDirectory, owner), join(beforeCovers, owner), {
        recursive: true,
        filter: entry => !entry.endsWith('.sql')
          || ((owner !== 'platform' || Number(basename(entry).slice(0, 4)) <= 3)
            && (owner !== 'social' || Number(basename(entry).slice(0, 4)) <= 8)
            && (owner !== 'travel' || Number(basename(entry).slice(0, 4)) <= 18)
            && !laterPoiMigrations.includes(basename(entry))),
      });
    }
    applyMigrations({ database, directory: beforeCovers, owners: ownersBeforeNotifications });
    checkHistory(sql, countMigrations(beforeCovers, ownersBeforeNotifications));
    sql(`
SET LOCAL ROLE tropio_social_runtime;
INSERT INTO social.earned_grades (user_id, code) VALUES ('00000000-0000-4000-8000-000000000001', 'first_friend');
`);
  }
  finally {
    rmSync(beforeCovers, { recursive: true, force: true });
  }
  applyMigrations({ database });
  sql(`
DO $fixture$
BEGIN
    IF NOT EXISTS (SELECT FROM identity.users u JOIN identity.avatar_assets a ON a.id = u.avatar_asset_id
                   WHERE u.email_normalized = 'avatar-upgrade@example.test' AND u.custom_avatar_object_key IS NULL)
        OR EXISTS (SELECT FROM identity.custom_avatars) THEN
        RAISE EXCEPTION 'Existing system avatar changed during upgrade';
    END IF;
    IF EXISTS (SELECT FROM travel.trip_favorites f JOIN travel.trips t ON t.id = f.trip_id WHERE f.user_id = t.owner_user_id)
       OR NOT EXISTS (SELECT FROM travel.trip_favorites f JOIN travel.trip_applications a ON (a.trip_id, a.applicant_user_id) = (f.trip_id, f.user_id))
       OR NOT EXISTS (
        SELECT FROM travel.trip_applications a JOIN travel.trips t ON t.id = a.trip_id
        WHERE t.title = 'Travel upgrade fixture' AND a.status = 'pending') THEN
        RAISE EXCEPTION 'Previous participation, foreign favorite or self-favorite cleanup missing after upgrade';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM travel.trips t JOIN travel.trip_equipment e ON e.trip_id = t.id
                   WHERE t.title = 'Travel upgrade fixture' AND t.cover_id IS NULL AND e.label = 'Термос' AND e.required)
       OR NOT EXISTS (SELECT 1 FROM travel.equipment_catalog WHERE code = 'tent') THEN
        RAISE EXCEPTION 'Existing draft equipment or system dictionary missing after upgrade';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM travel.personal_equipment e JOIN travel.equipment_commands c
                   ON c.owner_user_id = e.owner_user_id AND c.response->>'id' = e.id::text
                   WHERE e.label = 'Старая личная вещь' AND e.group_id IS NULL AND e.subgroup_id IS NULL
                       AND e.icon IS NULL AND c.request_options = '{}' AND c.request_label = e.label) THEN
        RAISE EXCEPTION 'Personal equipment or command replay missing after upgrade';
    END IF;
    IF (SELECT count(*) FROM social.friendships
        WHERE first_user_id = '00000000-0000-4000-8000-000000000001'
            AND second_user_id = '00000000-0000-4000-8000-000000000002'
            AND ((confirmed_at = '2025-01-01 UTC' AND ended_at = '2025-02-01 UTC')
                OR (confirmed_at = '2025-03-01 UTC' AND ended_at IS NULL))) <> 2
       OR NOT EXISTS (SELECT FROM social.friend_requests
                      WHERE id = '00000000-0000-4000-8000-000000000004'
                        AND sender_id = '00000000-0000-4000-8000-000000000001'
                        AND recipient_id = '00000000-0000-4000-8000-000000000003'
                        AND resolved_at IS NULL) THEN
        RAISE EXCEPTION 'Existing friendship or request history changed during upgrade';
    END IF;
    IF NOT EXISTS (SELECT FROM social.earned_grades
                   WHERE user_id = '00000000-0000-4000-8000-000000000001' AND code = 'first_friend')
        OR to_regclass('social.achievement_feed_entries') IS NULL THEN
        RAISE EXCEPTION 'Achievement feed migration changed existing grades or omitted the index';
    END IF;
END;
$fixture$;
`);
  const enabledAt = sql(lifecycleRolloutQuery);
  assert(enabledAt);
  assert.equal(applyMigrations({ database }), '');
  assert.equal(sql(lifecycleRolloutQuery), enabledAt);
  sql(contract);
  checkHistory(sql, migrationCount);

  sql(`
SET LOCAL ROLE tropio_identity_runtime;
INSERT INTO identity.users (email_normalized, display_name) VALUES ('fixture@example.test', 'GIS-01');
`);

  const fixture = mkdtempSync(join(tmpdir(), 'tropio-migration-fixture-'));
  try {
    for (const owner of migrationOwners) {
      cpSync(join(migrationDirectory, owner), join(fixture, owner), { recursive: true });
    }
    const identityDirectory = join(fixture, 'identity');
    const version = String(readdirSync(identityDirectory).filter(name => name.endsWith('.sql')).length + 1).padStart(4, '0');
    const next = join(identityDirectory, `${version}_test_upgrade.sql`);
    const change = 'ALTER TABLE users ADD COLUMN migration_test_field boolean NOT NULL DEFAULT true;\n';
    writeFileSync(next, `${change}SELECT missing_column FROM users;\n`);
    assert.throws(() => applyMigrations({ database, directory: fixture }), /missing_column/);
    checkHistory(sql, migrationCount);
    sql(`
DO $fixture$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'identity' AND table_name = 'users' AND column_name = 'migration_test_field') THEN
        RAISE EXCEPTION 'Failed migration did not roll back';
    END IF;
END;
$fixture$;
`);

    writeFileSync(next, change);
    applyMigrations({ database, directory: fixture });
    checkHistory(sql, migrationCount + 1);
    sql(`
SET LOCAL ROLE tropio_identity_runtime;
DO $fixture$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM identity.users
        WHERE email_normalized = 'fixture@example.test' AND migration_test_field) THEN
        RAISE EXCEPTION 'Original account or upgrade data is missing';
    END IF;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database, directory: fixture }), '');

    appendFileSync(next, '\n');
    assert.throws(() => applyMigrations({ database, directory: fixture }), /Migration history differs/);
    checkHistory(sql, migrationCount + 1);
  }
  finally {
    rmSync(fixture, { recursive: true, force: true });
  }
  log('База с установленным PostGIS, откат ошибки, обновление с данными и контроль сумм проверены.');
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-departure-series-upgrade-'));
  try {
    copyHistoricalMigrations(prior, {
      filter: entry => !['0002_departure_series.sql', departureOrdersMigration, ...departureSeriesMigrations, ...paidParticipationMigrations, ...paidPublicationMigrations, checkoutMigration, partnerVerificationMigration, ...travelMigrationsSinceOrganizationCompletion].includes(basename(entry)),
    });
    applyMigrations({ database, directory: prior });
    checkHistory(sql, countMigrations(prior));
    sql(`
WITH ids AS (
    SELECT gen_random_uuid() AS org, gen_random_uuid() AS template, gen_random_uuid() AS revision,
           gen_random_uuid() AS actor, gen_random_uuid() AS departure
), template AS (
    INSERT INTO travel.trip_templates (id, organization_id, current_revision_id)
    SELECT template, org, revision FROM ids
), revision AS (
    INSERT INTO travel.trip_template_revisions (id, template_id, title, days, actor_user_id)
    SELECT revision, template, 'Старый шаблон', '[{"position":1}]', actor FROM ids
), draft AS (
    INSERT INTO travel.trips (id, created_by_user_id, organization_id, template_id, template_revision_id, title,
        start_date, end_date, free_capacity, departure_price_minor, departure_currency)
    SELECT departure, actor, org, template, revision, 'Прежний выезд',
        '2027-06-05', '2027-06-05', 8, 890000, 'RUB' FROM ids
)
INSERT INTO travel.organization_travel_commands (organization_id, actor_user_id, action, target_id,
    idempotency_key, request_fingerprint, response)
SELECT org, actor, 'departure.create', template, gen_random_uuid(), repeat('a', 64),
    jsonb_build_object('id', departure) FROM ids;
INSERT INTO travel.trips (owner_user_id, created_by_user_id, title)
VALUES (gen_random_uuid(), gen_random_uuid(), 'Личное путешествие');
`);
    applyMigrations({ database });
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    sql(`
DO $fixture$
BEGIN
    IF EXISTS (SELECT FROM commerce.departure_series)
        OR NOT EXISTS (
            SELECT FROM travel.trips t
            JOIN travel.organization_travel_commands c ON c.response->>'id' = t.id::text
            WHERE t.title = 'Прежний выезд' AND t.departure_series_ready AND t.departure_price_minor = 890000
                AND t.visibility = 'private' AND t.publication_id IS NULL AND t.organization_representative_user_id IS NULL
                AND c.response @> '{"status":"draft","occupied_slots":0,"price_editable":true}'
        )
        OR NOT EXISTS (
            SELECT FROM travel.trips WHERE title = 'Личное путешествие' AND owner_user_id IS NOT NULL AND departure_series_ready
        ) THEN
        RAISE EXCEPTION 'Departure series upgrade changed existing Travel drafts or lost command responses';
    END IF;
END;
$fixture$;
`);
    log('Commerce 0002 и Travel 0032–0033 сохраняют старые выезды, ответы на повторы команд и личные черновики.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-departure-orders-upgrade-'));
  try {
    copyHistoricalMigrations(prior, { filter: entry => ![departureOrdersMigration, ...paidParticipationMigrations, ...paidPublicationMigrations, checkoutMigration, partnerVerificationMigration, ...travelMigrationsSinceOrganizationCompletion].includes(basename(entry)) });
    applyMigrations({ database, directory: prior });
    checkHistory(sql, countMigrations(prior));
    sql(`
SET LOCAL ROLE tropio_commerce_runtime;
WITH org AS (
    INSERT INTO commerce.organizations (name) VALUES ('Организация перед обновлением') RETURNING id
), series AS (
    INSERT INTO commerce.departure_series (organization_id, actor_user_id, template_id, source_departure_id,
        idempotency_key, request_fingerprint, template_revision_id, capacity, price_minor, currency)
    SELECT id, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), repeat('a', 64),
        gen_random_uuid(), 1, 890000, 'RUB' FROM org RETURNING id
)
INSERT INTO commerce.departure_series_dates (series_id, offset_days, start_date, end_date, state)
SELECT id, 7, DATE '2027-07-07', DATE '2027-07-07', 'pending' FROM series;
`);
    applyMigrations({ database });
    checkHistory(sql, migrationCount);
    sql(`
SET LOCAL ROLE tropio_commerce_runtime;
DO $fixture$
DECLARE
    org uuid;
    buyer uuid := gen_random_uuid();
    offer uuid;
    reservation uuid;
    order_id uuid := gen_random_uuid();
BEGIN
    SELECT id INTO org FROM commerce.organizations WHERE name = 'Организация перед обновлением';
    IF org IS NULL OR NOT EXISTS (
        SELECT FROM commerce.departure_series s JOIN commerce.departure_series_dates d ON d.series_id = s.id
        WHERE s.organization_id = org AND d.offset_days = 7 AND d.state = 'pending'
    ) OR EXISTS (SELECT FROM commerce.departure_orders) THEN
        RAISE EXCEPTION 'Commerce upgrade must preserve its organizations and series and start with empty orders';
    END IF;
    BEGIN
        INSERT INTO commerce.departure_inventory
            (organization_id, trip_id, offer_revision_id, capacity, price_minor, currency, sales_from, sales_until)
        VALUES (org, gen_random_uuid(), gen_random_uuid(), -1, 890000, 'RUB', now(), now() + interval '1 day');
        RAISE EXCEPTION 'Negative capacity accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO commerce.departure_inventory
            (organization_id, trip_id, offer_revision_id, capacity, price_minor, currency, sales_from, sales_until)
        VALUES (org, gen_random_uuid(), gen_random_uuid(), 1, 0, 'RUB', now(), now() + interval '1 day');
        RAISE EXCEPTION 'Zero paid offer price accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    INSERT INTO commerce.departure_inventory
        (organization_id, trip_id, offer_revision_id, capacity, price_minor, currency, sales_from, sales_until, active)
    VALUES (org, gen_random_uuid(), gen_random_uuid(), 1, 890000, 'RUB', now(), now() + interval '1 day', true)
    RETURNING id INTO offer;
    PERFORM id FROM commerce.departure_inventory WHERE id = offer FOR UPDATE;
    INSERT INTO commerce.seat_reservations (inventory_id, buyer_user_id, created_at, expires_at)
    VALUES (offer, buyer, now(), now() + interval '15 minutes') RETURNING id INTO reservation;
    BEGIN
        INSERT INTO commerce.seat_reservations (inventory_id, buyer_user_id, created_at, expires_at)
        VALUES (offer, buyer, now(), now() + interval '15 minutes');
        RAISE EXCEPTION 'A buyer obtained two active holds';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO commerce.departure_orders
            (id, inventory_id, buyer_user_id, reservation_id, offer_revision_id, amount_minor, currency)
        VALUES (order_id, offer, gen_random_uuid(), reservation, gen_random_uuid(), 890000, 'RUB');
        RAISE EXCEPTION 'Order accepted a reservation belonging to another buyer';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    INSERT INTO commerce.departure_orders
        (id, inventory_id, buyer_user_id, reservation_id, offer_revision_id, amount_minor, currency)
    SELECT order_id, offer, buyer, reservation, offer_revision_id, price_minor, currency
    FROM commerce.departure_inventory WHERE id = offer;
    BEGIN
        INSERT INTO commerce.departure_order_commands
            (inventory_id, buyer_user_id, action, idempotency_key, request_fingerprint, order_id)
        VALUES (offer, gen_random_uuid(), 'create', gen_random_uuid(), repeat('b', 64), order_id);
        RAISE EXCEPTION 'A command linked to an order owned by another buyer';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Commerce 0003 сохраняет организации и серии и проверяет ограничения остатка, резервов и заказов.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-paid-participation-upgrade-'));
  try {
    copyHistoricalMigrations(prior, { filter: entry => ![...paidParticipationMigrations, ...paidPublicationMigrations, checkoutMigration, partnerVerificationMigration, ...travelMigrationsSinceOrganizationCompletion].includes(basename(entry)) });
    applyMigrations({ database, directory: prior });
    checkHistory(sql, countMigrations(prior));
    sql(`
SET LOCAL ROLE tropio_commerce_runtime;
WITH org AS (
    INSERT INTO commerce.organizations (name) VALUES ('Организация перед оплатой') RETURNING id
), inventory AS (
    INSERT INTO commerce.departure_inventory
        (organization_id, trip_id, offer_revision_id, capacity, price_minor, currency, sales_from, sales_until)
    SELECT id, gen_random_uuid(), gen_random_uuid(), 3, 890000, 'RUB', now(), now() + interval '1 day' FROM org
    RETURNING id
)
INSERT INTO commerce.seat_reservations (id, inventory_id, buyer_user_id, state, created_at, expires_at, closed_at)
SELECT holds.id, inventory.id, gen_random_uuid(), state, now() - interval '1 hour', now() + interval '15 minutes', closed_at
FROM inventory CROSS JOIN (VALUES
    ('00000000-0000-4000-8000-000000000001'::uuid, 'held', NULL::timestamptz),
    ('00000000-0000-4000-8000-000000000002', 'expired', now()),
    ('00000000-0000-4000-8000-000000000003', 'released', now())
) AS holds (id, state, closed_at);

INSERT INTO commerce.departure_orders
    (id, inventory_id, buyer_user_id, reservation_id, offer_revision_id, amount_minor, currency, state, created_at, closed_at)
SELECT r.id, r.inventory_id, r.buyer_user_id, r.id, i.offer_revision_id, orders.price, orders.currency, orders.state, r.created_at, r.closed_at
FROM commerce.seat_reservations r JOIN commerce.departure_inventory i ON i.id = r.inventory_id
JOIN (VALUES ('held', 'awaiting_payment', 890000, 'RUB'), ('expired', 'expired', 910000, 'EUR'),
    ('released', 'cancelled', 920000, 'USD')) AS orders (hold, state, price, currency) ON orders.hold = r.state;

SET LOCAL ROLE tropio_travel_runtime;
WITH trip AS (
    INSERT INTO travel.trips (owner_user_id, created_by_user_id, title)
    VALUES (gen_random_uuid(), gen_random_uuid(), 'Бесплатный выезд перед обновлением') RETURNING id
)
INSERT INTO travel.trip_participants (id, trip_id, user_id)
SELECT '00000000-0000-4000-8000-000000000004', id, gen_random_uuid() FROM trip;
`);
    applyMigrations({ database });
    checkHistory(sql, migrationCount);
    sql(`
DO $fixture$
BEGIN
    IF to_regclass('commerce.departure_payment_attempts') IS NULL OR to_regclass('travel.paid_participation_receipts') IS NULL THEN
        RAISE EXCEPTION 'Paid participation migrations are missing';
    END IF;
    IF EXISTS (
        (VALUES
            ('00000000-0000-4000-8000-000000000001'::uuid, 'awaiting_payment', 890000::bigint, 'RUB', 'held'),
            ('00000000-0000-4000-8000-000000000002', 'expired', 910000, 'EUR', 'expired'),
            ('00000000-0000-4000-8000-000000000003', 'cancelled', 920000, 'USD', 'released')
        )
        EXCEPT
        SELECT o.id, o.state, o.amount_minor, o.currency, r.state
        FROM commerce.departure_orders o JOIN commerce.seat_reservations r ON r.id = o.reservation_id
        WHERE o.id = r.id AND o.credited_payment_id IS NULL AND o.closed_at IS NOT DISTINCT FROM r.closed_at
    ) OR NOT EXISTS (
        SELECT FROM travel.trip_participants p JOIN travel.trips t ON t.id = p.trip_id
        WHERE p.id = '00000000-0000-4000-8000-000000000004' AND t.title = 'Бесплатный выезд перед обновлением'
    ) OR EXISTS (SELECT FROM commerce.departure_payment_attempts)
      OR EXISTS (SELECT FROM commerce.departure_payment_provider_events)
      OR EXISTS (SELECT FROM commerce.seat_confirmation_outbox)
      OR EXISTS (SELECT FROM travel.paid_participation_receipts) THEN
        RAISE EXCEPTION 'Paid participation upgrade changed historical orders or participants or created payment facts';
    END IF;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Commerce 0004 и Travel 0034 сохраняют резервы, суммы и участников при обновлении.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

function checkDepartureSbpUpgrade() {
  inTestDatabase((database, sql) => {
    const prior = mkdtempSync(join(tmpdir(), 'tropio-departure-sbp-upgrade-'));
    try {
      cpSync(migrationDirectory, prior, { recursive: true, filter: path => basename(path) !== departureSbpPaymentMigration });
      applyMigrations({ database, directory: prior });
      checkHistory(sql, countMigrations(prior));
      sql(`
SET LOCAL ROLE tropio_commerce_runtime;
WITH organizer AS (
    INSERT INTO commerce.organizations (name) VALUES ('Организатор до СБП') RETURNING id
), inventory AS (
    INSERT INTO commerce.departure_inventory
        (organization_id, trip_id, offer_revision_id, capacity, price_minor, currency, sales_from, sales_until)
    SELECT id, gen_random_uuid(), gen_random_uuid(), 2, 890000, 'RUB', now(), now() + interval '1 day' FROM organizer
    RETURNING id, offer_revision_id, price_minor, currency
), reservations AS (
    INSERT INTO commerce.seat_reservations (inventory_id, buyer_user_id, created_at, expires_at)
    SELECT id, gen_random_uuid(), now(), now() + interval '15 minutes' FROM inventory CROSS JOIN generate_series(1, 2)
    RETURNING id, inventory_id, buyer_user_id
), orders AS (
    INSERT INTO commerce.departure_orders
        (inventory_id, buyer_user_id, reservation_id, offer_revision_id, amount_minor, currency)
    SELECT r.inventory_id, r.buyer_user_id, r.id, i.offer_revision_id, i.price_minor, i.currency
    FROM reservations r JOIN inventory i ON i.id = r.inventory_id
    RETURNING id, amount_minor, currency
)
INSERT INTO commerce.departure_payment_attempts (order_id, idempotency_key, provider, provider_payment_id, amount_minor, currency)
SELECT id, gen_random_uuid(), 'local_checkout', gen_random_uuid()::text, amount_minor, currency FROM orders;

DO $fixture$
DECLARE
    paid_attempt commerce.departure_payment_attempts%ROWTYPE;
    paid_reservation uuid;
BEGIN
    SELECT * INTO STRICT paid_attempt FROM commerce.departure_payment_attempts ORDER BY id LIMIT 1;
    SELECT reservation_id INTO STRICT paid_reservation FROM commerce.departure_orders WHERE id = paid_attempt.order_id;
    UPDATE commerce.departure_payment_attempts SET provider_state = 'succeeded', credit_state = 'credited' WHERE id = paid_attempt.id;
    UPDATE commerce.seat_reservations SET state = 'committed', closed_at = now() WHERE id = paid_reservation;
    UPDATE commerce.departure_orders SET state = 'paid', credited_payment_id = paid_attempt.id, closed_at = clock_timestamp()
    WHERE id = paid_attempt.order_id;
    INSERT INTO commerce.departure_payment_provider_events
        (provider, provider_event_id, fingerprint, attempt_id, order_id, provider_request_key,
         provider_payment_id, amount_minor, currency, provider_state, occurred_at, state)
    VALUES (paid_attempt.provider, gen_random_uuid()::text, repeat('a', 64), paid_attempt.id, paid_attempt.order_id,
        paid_attempt.provider_request_key, paid_attempt.provider_payment_id, paid_attempt.amount_minor,
        paid_attempt.currency, 'succeeded', now(), 'processed');
    INSERT INTO commerce.seat_confirmation_outbox (event_id, order_id, reservation_id, envelope)
    VALUES (gen_random_uuid(), paid_attempt.order_id, paid_reservation, '{"event_type":"seat.reservation.confirmed"}');
END;
$fixture$;
`);
      const snapshots = [
        ['departure_payment_attempts', 'id', '- ARRAY[\'recipient_id\', \'requested_expires_at\', \'payment_link_url\', \'payment_link_expires_at\']'],
        ['departure_payment_provider_events', 'provider_event_id', '- \'recipient_id\''],
        ['departure_orders', 'id', ''],
        ['seat_reservations', 'id', ''],
        ['seat_confirmation_outbox', 'order_id', ''],
      ].map(([table, key, newColumns]) => `COPY (SELECT to_jsonb(row) ${newColumns} FROM commerce.${table} row ORDER BY ${key}) TO STDOUT;`);
      const before = snapshots.map(snapshot => sql(snapshot));
      applyMigrations({ database });
      checkHistory(sql, migrationCount);
      assert.deepEqual(snapshots.map(snapshot => sql(snapshot)), before);
      assert.equal(sql(`COPY (SELECT count(*) FROM commerce.departure_payment_recipients) TO STDOUT;`), '0');
      assert.equal(applyMigrations({ database }), '');
      log('Commerce 0009 сохраняет ожидающие и зачтённые попытки, резервы, события оплаты и очередь подтверждения участия.');
    }
    finally {
      rmSync(prior, { recursive: true, force: true });
    }
  });
}

checkDepartureSbpUpgrade();

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-paid-publication-upgrade-'));
  try {
    copyHistoricalMigrations(prior, { filter: entry => ![...paidPublicationMigrations, checkoutMigration, partnerVerificationMigration, ...travelMigrationsSinceOrganizationCompletion].includes(basename(entry)) });
    applyMigrations({ database, directory: prior });
    checkHistory(sql, countMigrations(prior));
    sql(`
SET LOCAL ROLE tropio_commerce_runtime;
WITH org AS (
    INSERT INTO commerce.organizations (name) VALUES ('Организация перед публикацией') RETURNING id
)
INSERT INTO commerce.departure_inventory
    (id, organization_id, trip_id, offer_revision_id, capacity, price_minor, currency, sales_from, sales_until, active)
SELECT '00000000-0000-4000-8000-000000000001', id, gen_random_uuid(), gen_random_uuid(), 1, 890000, 'RUB',
    now(), now() + interval '1 day', true FROM org;

SET LOCAL ROLE tropio_travel_runtime;
WITH trip AS (
    INSERT INTO travel.trips (owner_user_id, created_by_user_id, title, visibility)
    SELECT organizer, organizer, 'Бесплатный выезд до платных публикаций', 'public'
    FROM (SELECT gen_random_uuid() AS organizer) ids
    RETURNING id, owner_user_id, trip_revision_id
), operation AS (
    INSERT INTO travel.route_operations (trip_id, initiator_user_id, kind, status, expected_trip_revision_id,
        idempotency_key, request_fingerprint, created_at, manifest_sealed_at, finished_at, deadline_at, result_trip_revision_id)
    SELECT id, owner_user_id, 'publish', 'succeeded', trip_revision_id, gen_random_uuid(), 'fixture',
        now(), now(), now(), now() + interval '1 minute', trip_revision_id FROM trip
    RETURNING id, trip_id
)
INSERT INTO travel.trip_versions (publication_id, trip_id, trip_version, operation_id, snapshot)
SELECT '00000000-0000-4000-8000-000000000002', trip_id, 1, id, '{}' FROM operation;
UPDATE travel.trips SET publication_id = '00000000-0000-4000-8000-000000000002'
WHERE title = 'Бесплатный выезд до платных публикаций';
`);
    applyMigrations({ database });
    checkHistory(sql, migrationCount);
    sql(`
DO $fixture$
BEGIN
    IF NOT EXISTS (
        SELECT FROM commerce.departure_inventory WHERE id = '00000000-0000-4000-8000-000000000001'
            AND active AND price_minor = 890000 AND currency = 'RUB' AND publication_id IS NULL AND sales_closed_at IS NULL
    ) OR NOT EXISTS (
        SELECT FROM travel.trips t JOIN travel.trip_versions v ON (t.id, t.publication_id) = (v.trip_id, v.publication_id)
        WHERE t.publication_id = '00000000-0000-4000-8000-000000000002' AND t.visibility = 'public'
    ) OR EXISTS (SELECT FROM travel.paid_departure_publications) THEN
        RAISE EXCEPTION 'Paid publication upgrade changed existing inventories or free publications';
    END IF;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Commerce 0005 и Travel 0035 сохраняют прежние предложения и бесплатные публикации при обновлении.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-checkout-upgrade-'));
  try {
    copyHistoricalMigrations(prior, { filter: entry => ![checkoutMigration, partnerVerificationMigration].includes(basename(entry)) });
    applyMigrations({ database, directory: prior });
    checkHistory(sql, countMigrations(prior));
    sql(`
SET LOCAL ROLE tropio_commerce_runtime;
WITH org AS (
    INSERT INTO commerce.organizations (name) VALUES ('Организация перед покупкой') RETURNING id
), inventory AS (
    INSERT INTO commerce.departure_inventory
        (organization_id, trip_id, publication_id, offer_revision_id, capacity, price_minor, currency, sales_from, sales_until, active)
    SELECT id, gen_random_uuid(), public_version, gen_random_uuid(), 1, price, 'RUB', now(), now() + interval '1 day', true
    FROM org CROSS JOIN (VALUES ('00000000-0000-4000-8000-000000000001'::uuid, 890000), (NULL, 920000)) AS offers (public_version, price)
    RETURNING id, offer_revision_id, price_minor
), holds AS (
    INSERT INTO commerce.seat_reservations (inventory_id, buyer_user_id, expires_at)
    SELECT id, gen_random_uuid(), now() + interval '15 minutes' FROM inventory
    RETURNING id, inventory_id, buyer_user_id
)
INSERT INTO commerce.departure_orders (inventory_id, buyer_user_id, reservation_id, offer_revision_id, amount_minor, currency)
SELECT h.inventory_id, h.buyer_user_id, h.id, i.offer_revision_id, i.price_minor, 'RUB'
FROM holds h JOIN inventory i ON i.id = h.inventory_id;
`);
    applyMigrations({ database });
    checkHistory(sql, migrationCount);
    sql(`
DO $fixture$
BEGIN
    IF (SELECT count(*) FROM commerce.departure_orders) <> 2
        OR NOT EXISTS (
            SELECT FROM commerce.departure_orders WHERE publication_id = '00000000-0000-4000-8000-000000000001'
                AND amount_minor = 890000 AND state = 'awaiting_payment'
        ) OR NOT EXISTS (
            SELECT FROM commerce.departure_orders WHERE publication_id IS NULL AND amount_minor = 920000 AND state = 'awaiting_payment'
        ) THEN
        RAISE EXCEPTION 'Checkout upgrade did not retain the order prices and publication references';
    END IF;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Commerce 0006 сохраняет прежние заказы и заполняет ссылку на платную публикацию.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-organization-achievements-upgrade-'));
  try {
    copyHistoricalMigrations(prior, { filter: entry => ![...travelMigrationsSinceOrganizationCompletion, organizationAchievementMigration].includes(basename(entry)) });
    applyMigrations({ database, directory: prior });
    checkHistory(sql, countMigrations(prior));
    sql(`
SET LOCAL ROLE tropio_travel_runtime;
WITH trip AS (
    INSERT INTO travel.trips (owner_user_id, created_by_user_id, title, visibility)
    SELECT organizer, organizer, 'Личные подтверждения до COM-03', 'public'
    FROM (SELECT gen_random_uuid() AS organizer) ids
    RETURNING id, owner_user_id, trip_revision_id
), operation AS (
    INSERT INTO travel.route_operations (trip_id, initiator_user_id, kind, status, expected_trip_revision_id,
        idempotency_key, request_fingerprint, created_at, manifest_sealed_at, finished_at, deadline_at, result_trip_revision_id)
    SELECT id, owner_user_id, 'publish', 'succeeded', trip_revision_id, gen_random_uuid(), 'fixture',
        now(), now(), now(), now() + interval '1 minute', trip_revision_id FROM trip
    RETURNING id, trip_id
)
INSERT INTO travel.trip_versions (publication_id, trip_id, trip_version, operation_id, snapshot)
SELECT '00000000-0000-4000-8000-000000000001', trip_id, 1, id, '{}' FROM operation;

WITH members AS (
    INSERT INTO travel.trip_participants (trip_id, user_id, status)
    SELECT id, gen_random_uuid(), 'confirmed' FROM travel.trips CROSS JOIN generate_series(1, 2)
    RETURNING id, trip_id, user_id
)
INSERT INTO travel.trip_completions (id, trip_id, participant_id, participant_entry_id, organizer_id, confirmed_at,
    source_scope, source_publication_id)
SELECT gen_random_uuid(), m.trip_id, m.user_id, m.id, t.owner_user_id, '2027-01-03 02:03:04.123456 UTC',
    'published', v.publication_id
FROM members m JOIN travel.trips t ON t.id = m.trip_id JOIN travel.trip_versions v ON v.trip_id = t.id;

WITH audit AS (
    INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
    SELECT trip_id, organizer_id, 'trip.participant.completion.revoke', id
    FROM travel.trip_completions ORDER BY id LIMIT 1
    RETURNING id, actor_user_id, object_id
)
INSERT INTO travel.trip_completion_revocations (completion_id, actor_user_id, reason_code, audit_event_id, command_key)
SELECT object_id, actor_user_id, 'incorrect_confirmation', id, gen_random_uuid() FROM audit;

INSERT INTO travel.completion_outbox_events
    (event_id, aggregate_id, aggregate_version, event_type, correlation_id, occurred_at, envelope)
SELECT gen_random_uuid(), id, 1, 'trip.completion.confirmed', gen_random_uuid(), confirmed_at, decode('001122', 'hex')
FROM travel.trip_completions
UNION ALL
SELECT gen_random_uuid(), completion_id, 2, 'trip.completion.revoked', gen_random_uuid(), revoked_at, decode('aabbcc', 'hex')
FROM travel.trip_completion_revocations;

RESET ROLE;
INSERT INTO social.trip_completion_facts
    (completion_id, trip_id, participant_id, organizer_id, fact_version, confirmed_at, source_scope, source_publication_id)
SELECT f.id, f.trip_id, f.participant_id, f.organizer_id, CASE WHEN r.completion_id IS NULL THEN 1 ELSE 2 END,
    f.confirmed_at, f.source_scope, f.source_publication_id
FROM travel.trip_completions f LEFT JOIN travel.trip_completion_revocations r ON r.completion_id = f.id;

SET LOCAL ROLE tropio_social_runtime;
INSERT INTO social.trip_completion_progress (user_id, travel_count, organizing_count)
SELECT participant_id, count(*) FILTER (WHERE fact_version = 1), 0
FROM social.trip_completion_facts GROUP BY participant_id;
INSERT INTO social.trip_completion_progress (user_id, travel_count, organizing_count)
SELECT organizer_id, 0, count(*) FILTER (WHERE fact_version = 1)
FROM social.trip_completion_facts GROUP BY organizer_id;
`);
    const snapshots = [
      ['travel.trip_completions', 'id'],
      ['travel.active_trip_completions', 'id'],
      ['travel.trip_completion_revocations', 'completion_id'],
      ['travel.completion_outbox_events', 'event_id'],
      ['social.trip_completion_facts', 'completion_id'],
      ['social.trip_completion_progress', 'user_id'],
    ].map(([table, key]) => `COPY (SELECT to_jsonb(row) - 'organization_id' FROM ${table} row ORDER BY ${key}) TO STDOUT;`);
    const before = snapshots.map(snapshot => sql(snapshot));
    applyMigrations({ database });
    checkHistory(sql, migrationCount);
    assert.deepEqual(snapshots.map(snapshot => sql(snapshot)), before);
    sql(`
DO $fixture$
BEGIN
    IF EXISTS (SELECT FROM travel.trip_completions WHERE organization_id IS NOT NULL)
        OR EXISTS (SELECT FROM social.trip_completion_facts WHERE organization_id IS NOT NULL)
        OR EXISTS (SELECT FROM social.organization_achievement_progress)
        OR EXISTS (SELECT FROM social.organization_achievement_grants)
        OR EXISTS (SELECT FROM social.organization_achievement_outbox_events) THEN
        RAISE EXCEPTION 'Organization completion migration assigned ownership or progress to historic personal facts';
    END IF;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    checkHistory(sql, migrationCount);
    log('Travel 0036 и Social 0017 сохраняют личные факты, отзывы, байты событий и счётчики при обновлении.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});

inTestDatabase((database, sql) => {
  const prior = mkdtempSync(join(tmpdir(), 'tropio-partner-verification-upgrade-'));
  try {
    copyHistoricalMigrations(prior, { filter: entry => basename(entry) !== partnerVerificationMigration });
    applyMigrations({ database, directory: prior });
    sql(`
SET LOCAL ROLE tropio_commerce_runtime;
WITH org AS (
    INSERT INTO commerce.organizations (name) VALUES ('Турфирма до проверки') RETURNING id
)
INSERT INTO commerce.organization_members (organization_id, user_id, role)
SELECT id, gen_random_uuid(), 'owner' FROM org;
`);
    applyMigrations({ database });
    checkHistory(sql, migrationCount);
    sql(`
DO $fixture$
BEGIN
    IF NOT EXISTS (
        SELECT FROM commerce.organizations o JOIN commerce.organization_members m ON m.organization_id = o.id
        WHERE o.name = 'Турфирма до проверки' AND m.role = 'owner' AND m.enabled
    ) OR EXISTS (SELECT FROM commerce.partner_verifications) OR EXISTS (SELECT FROM commerce.partner_verifier_permissions) THEN
        RAISE EXCEPTION 'Partner verification upgrade changed existing membership or assigned implicit verification';
    END IF;
    IF has_table_privilege('tropio_commerce_runtime', 'commerce.partner_verifications', 'UPDATE,DELETE')
        OR has_table_privilege('tropio_travel_runtime', 'commerce.partner_verifications', 'SELECT') THEN
        RAISE EXCEPTION 'Partner decision history has excessive privileges';
    END IF;
END;
$fixture$;
`);
    assert.equal(applyMigrations({ database }), '');
    log('Commerce 0007 сохраняет организации и членство и защищает журнал решений при обновлении.');
  }
  finally {
    rmSync(prior, { recursive: true, force: true });
  }
});
