import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import { IdentityService } from '../identity/identity.service.js';
import { CatalogService } from '../publication/catalog.service.js';
import { FriendInvitationCatalog } from '../publication/friend-invitation-catalog.js';
import { TripApplications } from '../travel/trip-applications.js';
import { TripMeetingReminders } from '../travel/trip-meeting-reminders.js';
import type {
  DueMeetingReminder,
  MeetingReminderLead,
} from '../travel/trip-meeting-reminders.js';
import { NotificationDatabase } from './notification-database.js';
import { NotificationPush } from './notification-push.js';
import { notificationCursor } from './notification-input.js';
import type {
  notificationPageInput,
  NotificationPosition,
  notificationReadInput,
  NotificationScope,
} from './notification-input.js';
import { PoiActivityInbox } from './poi-activity-inbox.js';
import type {
  AccessiblePoiActivity,
  PoiActivityTarget,
} from './poi-activity-inbox.js';

interface NotificationEntry extends NotificationPosition {
  trip_id: string;
  trip_title: string;
  read_at: string | null;
}

interface MeetingNotification extends NotificationEntry {
  kind: 'trip_meeting_reminder';
  meeting: { at: string; timezone: string };
  lead_hours: MeetingReminderLead;
}

interface ApplicationNotification extends NotificationEntry {
  kind: 'trip_application_created';
  applicant_user_id: string;
}

interface ParticipationConfirmationNotification extends NotificationEntry {
  kind: 'trip_participant_confirmed';
}

interface ApplicationDeclineNotification extends NotificationEntry {
  kind: 'trip_application_declined';
}

interface ParticipantRemovalNotification extends NotificationEntry {
  kind: 'trip_participant_removed';
}

interface FriendInvitationNotification extends NotificationEntry {
  kind: 'trip_friend_invitation';
  invitation_id: string;
  organizer_user_id: string;
}

interface DepartureCancellationNotification extends NotificationEntry {
  kind: 'trip_departure_cancelled';
  start_date: string;
  end_date: string;
  explanation: string | null;
}

interface DepartureRescheduleNotification extends Omit<DepartureCancellationNotification, 'kind'> {
  kind: 'trip_departure_rescheduled';
  new_start_date: string;
  new_end_date: string;
}

interface PoiNotification extends NotificationPosition {
  kind: 'poi_comment' | 'poi_likes' | 'poi_trip_additions';
  poi_id: string;
  poi_name: string;
  comment_id?: string;
  read_at: string | null;
}

interface PoiAuthorNotification extends Omit<PoiNotification, 'kind' | 'comment_id'> {
  kind: 'poi_author_first_publication';
  author_user_id: string;
}

type InboxNotification = MeetingNotification | ApplicationNotification | ParticipationConfirmationNotification | ApplicationDeclineNotification
  | ParticipantRemovalNotification | FriendInvitationNotification | DepartureCancellationNotification | DepartureRescheduleNotification
  | PoiNotification | PoiAuthorNotification;
type ReminderTrip = Awaited<ReturnType<CatalogService['meetingReminderTrips']>>[number];
type ApplicationTarget = Awaited<ReturnType<TripApplications['applicationNotificationAccess']>>[number];
type ParticipationTarget = Awaited<ReturnType<CatalogService['participationConfirmationTrips']>>[number];
type DeclineTarget = Awaited<ReturnType<CatalogService['applicationDeclineTrips']>>[number];
type FriendInvitationTarget = Awaited<ReturnType<FriendInvitationCatalog['notificationTrips']>>[number];
type DepartureChangeTarget = Awaited<ReturnType<CatalogService['departureChangeTrips']>>[number] & {
  kind: DepartureCancellationNotification['kind'] | DepartureRescheduleNotification['kind'];
};

interface TravelNotificationTargets {
  trip_ids: string[];
  application_ids: string[];
  confirmation_ids: string[];
  decline_ids: string[];
  removal_ids: string[];
  invitation_ids: string[];
  cancellation_trip_ids: string[];
  reschedule_trip_ids: string[];
}

interface NotificationTargets extends TravelNotificationTargets {
  poiActivity: PoiActivityTarget[];
}

interface NotificationAccess {
  trips: ReminderTrip[];
  applications: ApplicationTarget[];
  confirmations: ParticipationTarget[];
  declines: DeclineTarget[];
  removals: ParticipationTarget[];
  invitations: FriendInvitationTarget[];
  departureChanges: DepartureChangeTarget[];
  poiActivity: AccessiblePoiActivity[];
}

const accessibleNotifications = `
  SELECT n.id, n.kind, n.trip_id, current_trip.trip_title, n.created_at, n.read_at, n.lead_hours, NULL::uuid AS applicant_user_id,
    jsonb_build_object('at', to_char(n.meeting_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'timezone', current_trip.meeting_timezone) AS meeting, NULL::uuid AS invitation_id, NULL::uuid AS organizer_user_id,
    NULL::uuid AS poi_id, NULL::text AS poi_name, NULL::uuid AS comment_id, NULL::jsonb AS departure_change_details
  FROM notification.notifications n JOIN jsonb_to_recordset($2::jsonb) AS current_trip(
    trip_id uuid, trip_title text, participant_entry_id uuid, meeting_at timestamptz, meeting_timezone text
  ) ON (n.trip_id, n.meeting_at, n.participant_entry_id) = (current_trip.trip_id, current_trip.meeting_at, current_trip.participant_entry_id)
  WHERE n.recipient_user_id = $1 AND n.kind = 'trip_meeting_reminder'
  UNION ALL
  SELECT n.id, n.kind, n.trip_id, application.trip_title, n.created_at, n.read_at, NULL, application.applicant_user_id, NULL, NULL, NULL, NULL, NULL, NULL, NULL
  FROM notification.notifications n JOIN jsonb_to_recordset($3::jsonb) AS application(
    application_id uuid, applicant_user_id uuid, trip_id uuid, trip_title text
  ) ON (n.application_id, n.trip_id) = (application.application_id, application.trip_id)
  WHERE n.recipient_user_id = $1 AND n.kind = 'trip_application_created'
  UNION ALL
  SELECT n.id, n.kind, n.trip_id, confirmation.trip_title, n.created_at, n.read_at, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
  FROM notification.notifications n JOIN jsonb_to_recordset($4::jsonb) AS confirmation(
    participant_entry_id uuid, trip_id uuid, trip_title text
  ) ON (n.participant_entry_id, n.trip_id) = (confirmation.participant_entry_id, confirmation.trip_id)
  WHERE n.recipient_user_id = $1 AND n.kind = 'trip_participant_confirmed'
  UNION ALL
  SELECT n.id, n.kind, n.trip_id, decline.trip_title, n.created_at, n.read_at, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
  FROM notification.notifications n JOIN jsonb_to_recordset($5::jsonb) AS decline(
    application_id uuid, trip_id uuid, trip_title text
  ) ON (n.application_id, n.trip_id) = (decline.application_id, decline.trip_id)
  WHERE n.recipient_user_id = $1 AND n.kind = 'trip_application_declined'
  UNION ALL
  SELECT n.id, n.kind, n.trip_id, removal.trip_title, n.created_at, n.read_at, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
  FROM notification.notifications n JOIN jsonb_to_recordset($6::jsonb) AS removal(
    participant_entry_id uuid, trip_id uuid, trip_title text
  ) ON (n.participant_entry_id, n.trip_id) = (removal.participant_entry_id, removal.trip_id)
  WHERE n.recipient_user_id = $1 AND n.kind = 'trip_participant_removed'
  UNION ALL
  SELECT n.id, n.kind, n.trip_id, invitation.trip_title, n.created_at, n.read_at, NULL, NULL, NULL, n.invitation_id, n.organizer_user_id,
    NULL, NULL, NULL, NULL
  FROM notification.notifications n JOIN jsonb_to_recordset($7::jsonb) AS invitation(
    invitation_id uuid, trip_id uuid, trip_title text, organizer_user_id uuid
  ) ON (n.invitation_id, n.trip_id, n.organizer_user_id) = (invitation.invitation_id, invitation.trip_id, invitation.organizer_user_id)
  WHERE n.recipient_user_id = $1 AND n.kind = 'trip_friend_invitation'
  UNION ALL
  SELECT n.id, n.kind, NULL, NULL, n.created_at, n.read_at, NULL, NULL, NULL, NULL, n.author_user_id, n.poi_id, activity.poi_name, n.comment_id, NULL
  FROM notification.poi_notifications n JOIN jsonb_to_recordset($8::jsonb) AS activity(id uuid, poi_name text) USING (id)
  WHERE n.recipient_user_id = $1
  UNION ALL
  SELECT n.id, n.kind, n.trip_id, n.departure_title, n.created_at, n.read_at, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
    jsonb_build_object('start_date', to_char(n.departure_start_date, 'YYYY-MM-DD'),
      'end_date', to_char(n.departure_end_date, 'YYYY-MM-DD'), 'explanation', n.departure_explanation) ||
      CASE WHEN n.kind = 'trip_departure_rescheduled' THEN jsonb_build_object(
        'new_start_date', to_char(n.departure_new_start_date, 'YYYY-MM-DD'),
        'new_end_date', to_char(n.departure_new_end_date, 'YYYY-MM-DD')) ELSE '{}'::jsonb END
  FROM notification.notifications n JOIN jsonb_to_recordset($9::jsonb) AS departure(kind text, trip_id uuid) USING (kind, trip_id)
  WHERE n.recipient_user_id = $1`;

function notificationAccessParameters(recipient: string, access: NotificationAccess) {
  return [recipient, JSON.stringify(access.trips), JSON.stringify(access.applications), JSON.stringify(access.confirmations),
    JSON.stringify(access.declines), JSON.stringify(access.removals), JSON.stringify(access.invitations), JSON.stringify(access.poiActivity),
    JSON.stringify(access.departureChanges.map(({ kind, trip_id }) => ({ kind, trip_id })))];
}

function matchesPoiActivity(previous: AccessiblePoiActivity[], current: AccessiblePoiActivity[]) {
  const names = new Map(current.map(item => [item.id, item.poi_name]));
  return previous.length === current.length && previous.every(item => names.get(item.id) === item.poi_name);
}

function matchesTrips(previous: ReminderTrip[], current: ReminderTrip[]) {
  const byId = new Map(current.map(trip => [trip.trip_id, trip]));
  return previous.length === current.length && previous.every((trip) => {
    const next = byId.get(trip.trip_id);
    return next && next.participant_entry_id === trip.participant_entry_id && next.meeting_at === trip.meeting_at
      && next.meeting_timezone === trip.meeting_timezone && next.trip_title === trip.trip_title;
  });
}

function matchesApplications(previous: ApplicationTarget[], current: ApplicationTarget[]) {
  const byId = new Map(current.map(application => [application.application_id, application]));
  return previous.length === current.length && previous.every((application) => {
    const next = byId.get(application.application_id);
    return next && next.trip_id === application.trip_id && next.trip_title === application.trip_title
      && next.applicant_user_id === application.applicant_user_id;
  });
}

function matchesParticipationEntries(previous: ParticipationTarget[], current: ParticipationTarget[]) {
  const byId = new Map(current.map(participation => [participation.participant_entry_id, participation]));
  return previous.length === current.length && previous.every((participation) => {
    const next = byId.get(participation.participant_entry_id);
    return next && next.trip_id === participation.trip_id && next.trip_title === participation.trip_title;
  });
}

function matchesDeclines(previous: DeclineTarget[], current: DeclineTarget[]) {
  const byId = new Map(current.map(decline => [decline.application_id, decline]));
  return previous.length === current.length && previous.every((decline) => {
    const next = byId.get(decline.application_id);
    return next && next.trip_id === decline.trip_id && next.trip_title === decline.trip_title;
  });
}

function matchesFriendInvitations(previous: FriendInvitationTarget[], current: FriendInvitationTarget[]) {
  const byId = new Map(current.map(invitation => [invitation.invitation_id, invitation]));
  return previous.length === current.length && previous.every((invitation) => {
    const next = byId.get(invitation.invitation_id);
    return next && next.publication_id === invitation.publication_id && next.access_generation === invitation.access_generation;
  });
}

function matchesDepartureChanges(previous: DepartureChangeTarget[], current: DepartureChangeTarget[]) {
  const key = ({ trip_id, kind }: DepartureChangeTarget) => `${trip_id}/${kind}`;
  const byId = new Map(current.map(change => [key(change), change]));
  return previous.length === current.length && previous.every((change) => {
    const next = byId.get(key(change));
    return next && next.publication_id === change.publication_id && next.access_generation === change.access_generation;
  });
}

@Injectable()
export class Notifications {
  constructor(
    @Inject(NotificationDatabase) private readonly database: NotificationDatabase,
    @Inject(TripMeetingReminders) private readonly travel: TripMeetingReminders,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(NotificationPush) private readonly push: NotificationPush,
    @Inject(TripApplications) private readonly applications: TripApplications,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(FriendInvitationCatalog) private readonly friendInvitations: FriendInvitationCatalog,
    @Inject(PoiActivityInbox) private readonly poiActivity: PoiActivityInbox,
  ) {}

  async runTick(at = new Date()) {
    let after: Pick<DueMeetingReminder, 'trip_id' | 'recipient_user_id'> | null = null;
    let created = 0;
    for (;;) {
      const due = await this.travel.due(at, after);
      const last = due.at(-1);
      if (!last) {
        return created;
      }
      created += await this.database.transaction(async (client) => {
        const { rows: [result] } = await client.query<{ created: number }>(
          `WITH reminder AS (
             INSERT INTO notification.notifications
               (recipient_user_id, trip_id, participant_entry_id, meeting_at, lead_hours, created_at)
             SELECT recipient_user_id, trip_id, participant_entry_id, meeting_at, lead_hours, $2
             FROM jsonb_to_recordset($1::jsonb) AS due(
               recipient_user_id uuid, trip_id uuid, participant_entry_id uuid, meeting_at timestamptz, lead_hours smallint
             ) ON CONFLICT (recipient_user_id, trip_id, meeting_at, lead_hours) DO NOTHING
             RETURNING id, recipient_user_id, meeting_at, lead_hours, created_at
           ), queued AS (
             INSERT INTO notification.push_deliveries (notification_id, subscription_id, next_attempt_at, expires_at)
             SELECT n.id, s.id, n.created_at, least(n.created_at + interval '15 minutes',
               n.meeting_at - (CASE n.lead_hours WHEN 24 THEN 5 WHEN 5 THEN 1 ELSE 0 END) * interval '1 hour')
             FROM reminder n JOIN notification.push_subscriptions s USING (recipient_user_id)
             WHERE s.vapid_public_key = $3 AND s.reminders_enabled_at <= n.meeting_at - n.lead_hours * interval '1 hour'
             FOR KEY SHARE OF s
           ) SELECT count(*)::int AS created FROM reminder`,
          [JSON.stringify(due), at, this.push.publicKey],
        );
        return result!.created;
      });
      after = last;
    }
  }

  private async targets(recipient: string, scope: NotificationScope, id: string | null = null, expectedInvitationId: string | null = null): Promise<NotificationTargets> {
    const [travel, poiActivity] = await Promise.all([
      this.database.transaction(async client => (await client.query<TravelNotificationTargets>(
        `SELECT COALESCE(array_agg(DISTINCT trip_id) FILTER (WHERE kind = 'trip_meeting_reminder'), '{}') AS trip_ids,
         COALESCE(array_agg(DISTINCT application_id) FILTER (WHERE kind = 'trip_application_created'), '{}') AS application_ids,
         COALESCE(array_agg(DISTINCT participant_entry_id) FILTER (WHERE kind = 'trip_participant_confirmed'), '{}') AS confirmation_ids,
         COALESCE(array_agg(DISTINCT application_id) FILTER (WHERE kind = 'trip_application_declined'), '{}') AS decline_ids,
         COALESCE(array_agg(DISTINCT participant_entry_id) FILTER (WHERE kind = 'trip_participant_removed'), '{}') AS removal_ids,
         COALESCE(array_agg(DISTINCT invitation_id) FILTER (WHERE kind = 'trip_friend_invitation'), '{}') AS invitation_ids,
         COALESCE(array_agg(DISTINCT trip_id) FILTER (WHERE kind = 'trip_departure_cancelled'), '{}') AS cancellation_trip_ids,
         COALESCE(array_agg(DISTINCT trip_id) FILTER (WHERE kind = 'trip_departure_rescheduled'), '{}') AS reschedule_trip_ids
       FROM notification.notifications WHERE recipient_user_id = $1 AND ($2::uuid IS NULL OR id = $2)
         AND (kind = 'trip_meeting_reminder' OR ($3::boolean AND kind = 'trip_application_created')
           OR ($4::boolean AND kind = 'trip_participant_confirmed') OR ($5::boolean AND kind = 'trip_application_declined')
           OR ($6::boolean AND kind = 'trip_participant_removed') OR ($7::boolean AND kind = 'trip_friend_invitation')
           OR ($9::boolean AND kind = 'trip_departure_cancelled') OR ($10::boolean AND kind = 'trip_departure_rescheduled'))
         AND ($2::uuid IS NULL OR ($8::uuid IS NULL AND kind <> 'trip_friend_invitation')
           OR (kind = 'trip_friend_invitation' AND invitation_id = $8))`,
        [recipient, id, scope.includeApplications, scope.includeConfirmations, scope.includeDeclines, scope.includeRemovals,
          scope.includeFriendInvitations, expectedInvitationId, scope.includeDepartureCancellations, scope.includeDepartureReschedules],
      )).rows[0]!),
      (scope.includePoiActivity || scope.includePoiAuthorSubscriptions) && expectedInvitationId === null
        ? this.poiActivity.targets(recipient, id, scope.includePoiActivity, scope.includePoiAuthorSubscriptions)
        : [],
    ]);
    return { ...travel, poiActivity };
  }

  private async accessible(recipient: string, targets: NotificationTargets): Promise<NotificationAccess> {
    const { trip_ids, application_ids, confirmation_ids, decline_ids, removal_ids, invitation_ids, cancellation_trip_ids, reschedule_trip_ids } = targets;
    const cancelled = new Set(cancellation_trip_ids);
    const rescheduled = new Set(reschedule_trip_ids);
    const departureIds = [...new Set([...cancelled, ...rescheduled])];
    const [trips, applications, confirmations, declines, removals, invitations, departures, poiActivity] = await Promise.all([
      trip_ids.length ? this.catalog.meetingReminderTrips(recipient, trip_ids) : [],
      application_ids.length ? this.applications.applicationNotificationAccess(recipient, application_ids) : [],
      confirmation_ids.length ? this.catalog.participationConfirmationTrips(recipient, confirmation_ids) : [],
      decline_ids.length ? this.catalog.applicationDeclineTrips(recipient, decline_ids) : [],
      removal_ids.length ? this.catalog.participantRemovalTrips(recipient, removal_ids) : [],
      invitation_ids.length ? this.friendInvitations.notificationTrips(recipient, invitation_ids) : [],
      departureIds.length ? this.catalog.departureChangeTrips(departureIds) : [],
      this.poiActivity.accessible(recipient, targets.poiActivity),
    ]);
    const departureChanges: DepartureChangeTarget[] = [];
    for (const departure of departures) {
      if (cancelled.has(departure.trip_id) && departure.lifecycle === 'cancelled') {
        departureChanges.push({ ...departure, kind: 'trip_departure_cancelled' });
      }
      if (rescheduled.has(departure.trip_id)) {
        departureChanges.push({ ...departure, kind: 'trip_departure_rescheduled' });
      }
    }
    return {
      trips,
      applications,
      confirmations,
      declines,
      removals,
      invitations,
      departureChanges,
      poiActivity,
    };
  }

  list(recipient: string, input: ReturnType<typeof notificationPageInput>) {
    return this.catalog.withStableAuthorVisibility(() => this.listCurrent(recipient, input));
  }

  private async listCurrent(recipient: string, input: ReturnType<typeof notificationPageInput>) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const targets = await this.targets(recipient, input);
      const access = await this.accessible(recipient, targets);
      const { items, ...page } = await this.readPage(recipient, input, access);
      if (!items.length && !page.unread_count) {
        return { items: [], ...page };
      }
      const namedItems = await this.withNames(items);
      const current = await this.accessible(recipient, targets);
      if (matchesTrips(access.trips, current.trips) && matchesApplications(access.applications, current.applications)
        && matchesParticipationEntries(access.confirmations, current.confirmations) && matchesDeclines(access.declines, current.declines)
        && matchesParticipationEntries(access.removals, current.removals) && matchesFriendInvitations(access.invitations, current.invitations)
        && matchesDepartureChanges(access.departureChanges, current.departureChanges) && matchesPoiActivity(access.poiActivity, current.poiActivity)) {
        return { items: namedItems, ...page };
      }
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  private async withNames(items: InboxNotification[]) {
    const ids = new Set(items.flatMap((item) => {
      if (item.kind === 'trip_application_created') {
        return [item.applicant_user_id];
      }
      if (item.kind === 'poi_author_first_publication') {
        return [item.author_user_id];
      }
      return item.kind === 'trip_friend_invitation' ? [item.organizer_user_id] : [];
    }));
    const profiles = ids.size ? await this.identity.publicOrganizers([...ids]) : undefined;
    return items.map((item) => {
      if (item.kind === 'trip_application_created') {
        const { applicant_user_id, ...application } = item;
        return { ...application, applicant_name: profiles?.get(applicant_user_id)?.display_name ?? null };
      }
      if (item.kind === 'trip_friend_invitation') {
        const { organizer_user_id, ...invitation } = item;
        return { ...invitation, organizer_name: profiles?.get(organizer_user_id)?.display_name ?? null };
      }
      if (item.kind === 'poi_author_first_publication') {
        const { author_user_id, ...notification } = item;
        return { ...notification, author_name: profiles?.get(author_user_id)?.display_name ?? null };
      }
      return item;
    });
  }

  private async readPage(recipient: string, input: ReturnType<typeof notificationPageInput>, access: NotificationAccess) {
    const { after, unreadOnly, limit } = input;
    const { items, unread_count } = await this.database.transaction(async (client) => {
      const { rows: [page] } = await client.query<{ items: InboxNotification[]; unread_count: number }>(
        `WITH accessible AS MATERIALIZED (${accessibleNotifications})
         SELECT (SELECT count(*)::int FROM accessible WHERE read_at IS NULL) AS unread_count,
             COALESCE((SELECT jsonb_agg(item.data ORDER BY item.created_at DESC, item.id DESC) FROM (
               SELECT id, created_at, jsonb_build_object('id', id, 'kind', kind,
                 'created_at', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                 'read_at', to_char(read_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ||
                 CASE WHEN poi_id IS NOT NULL THEN jsonb_build_object('poi_id', poi_id, 'poi_name', poi_name) ||
                   CASE WHEN comment_id IS NOT NULL THEN jsonb_build_object('comment_id', comment_id)
                     WHEN kind = 'poi_author_first_publication' THEN jsonb_build_object('author_user_id', organizer_user_id)
                     ELSE '{}'::jsonb END
                 ELSE jsonb_build_object('trip_id', trip_id, 'trip_title', trip_title) ||
                   CASE kind WHEN 'trip_meeting_reminder' THEN jsonb_build_object('lead_hours', lead_hours, 'meeting', meeting)
                     WHEN 'trip_application_created' THEN jsonb_build_object('applicant_user_id', applicant_user_id)
                     WHEN 'trip_friend_invitation' THEN jsonb_build_object('invitation_id', invitation_id, 'organizer_user_id', organizer_user_id)
                     WHEN 'trip_departure_cancelled' THEN departure_change_details
                     WHEN 'trip_departure_rescheduled' THEN departure_change_details
                     ELSE '{}'::jsonb END
                 END AS data
               FROM accessible
               WHERE (NOT $10::boolean OR read_at IS NULL)
                 AND ($11::timestamptz IS NULL OR (created_at, id) < ($11::timestamptz, $12::uuid))
               ORDER BY created_at DESC, id DESC LIMIT $13
             ) item), '[]') AS items`,
        [...notificationAccessParameters(recipient, access), unreadOnly, after?.created_at ?? null, after?.id ?? null, limit + 1],
      );
      return page!;
    });
    const page = items.slice(0, limit);
    return { items: page, unread_count, next_cursor: items.length > limit ? notificationCursor(page.at(-1)!, input) : null };
  }

  async markRead(recipient: string, id: string | null, scope: ReturnType<typeof notificationReadInput>, confirmSession: () => Promise<unknown>) {
    const targets = await this.targets(recipient, scope, id, scope.expectedInvitationId);
    const access = await this.accessible(recipient, targets);
    await confirmSession();
    await this.database.transaction(async (client) => {
      const { rows: [result] } = await client.query<{ updated: boolean }>(
        `WITH accessible AS MATERIALIZED (${accessibleNotifications}),
         travel_updates AS (
           UPDATE notification.notifications n SET read_at = COALESCE(n.read_at, greatest(n.created_at, statement_timestamp()))
           FROM accessible WHERE n.id = accessible.id AND accessible.poi_id IS NULL
             AND (($10::uuid IS NULL AND n.read_at IS NULL) OR n.id = $10::uuid) RETURNING n.id
         ), poi_updates AS (
           UPDATE notification.poi_notifications n SET read_at = COALESCE(n.read_at, greatest(n.created_at, statement_timestamp()))
           FROM accessible WHERE n.id = accessible.id AND accessible.poi_id IS NOT NULL
             AND (n.author_user_id IS NULL OR notification.lock_poi_author_notification_target(n.poi_id, n.author_user_id, n.public_epoch))
             AND (($10::uuid IS NULL AND n.read_at IS NULL) OR n.id = $10::uuid) RETURNING n.id
         )
         SELECT EXISTS (SELECT FROM travel_updates) OR EXISTS (SELECT FROM poi_updates) AS updated`,
        [...notificationAccessParameters(recipient, access), id],
      );
      if (id !== null && !result?.updated) {
        throw new BffProblem('NOT_FOUND');
      }
    });
  }
}
