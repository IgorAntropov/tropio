import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import { CatalogService } from '../publication/catalog.service.js';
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
} from './notification-input.js';

interface MeetingNotification extends NotificationPosition {
  kind: 'trip_meeting_reminder';
  trip_id: string;
  trip_title: string;
  meeting: { at: string; timezone: string };
  lead_hours: MeetingReminderLead;
  read_at: string | null;
}

type ReminderTrip = Awaited<ReturnType<CatalogService['meetingReminderTrips']>>[number];

const authorizedTrips = `jsonb_to_recordset($2::jsonb) AS current_trip(
  trip_id uuid, trip_title text, participant_entry_id uuid, meeting_at timestamptz, meeting_timezone text
)`;
const currentReminder = `(n.trip_id, n.meeting_at, n.participant_entry_id) =
  (current_trip.trip_id, current_trip.meeting_at, current_trip.participant_entry_id)`;

function matchesTrips(previous: ReminderTrip[], current: ReminderTrip[]) {
  const byId = new Map(current.map(trip => [trip.trip_id, trip]));
  return previous.length === current.length && previous.every((trip) => {
    const next = byId.get(trip.trip_id);
    return next && next.participant_entry_id === trip.participant_entry_id && next.meeting_at === trip.meeting_at
      && next.meeting_timezone === trip.meeting_timezone && next.trip_title === trip.trip_title;
  });
}

@Injectable()
export class Notifications {
  constructor(
    @Inject(NotificationDatabase) private readonly database: NotificationDatabase,
    @Inject(TripMeetingReminders) private readonly travel: TripMeetingReminders,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(NotificationPush) private readonly push: NotificationPush,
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
             WHERE s.vapid_public_key = $3 AND s.created_at <= n.meeting_at - n.lead_hours * interval '1 hour'
             FOR KEY SHARE OF s
           ) SELECT count(*)::int AS created FROM reminder`,
          [JSON.stringify(due), at, this.push.publicKey],
        );
        return result!.created;
      });
      after = last;
    }
  }

  private async accessibleTrips(recipient: string) {
    const tripIds = await this.database.transaction(async client => (await client.query<{ trip_id: string }>(
      'SELECT DISTINCT trip_id FROM notification.notifications WHERE recipient_user_id = $1',
      [recipient],
    )).rows.map(({ trip_id }) => trip_id));
    return tripIds.length ? this.catalog.meetingReminderTrips(recipient, tripIds) : [];
  }

  async list(recipient: string, input: ReturnType<typeof notificationPageInput>) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const trips = await this.accessibleTrips(recipient);
      const page = await this.readPage(recipient, input, trips);
      if (!page.items.length && !page.unread_count) {
        return page;
      }
      const current = await this.catalog.meetingReminderTrips(recipient, trips.map(trip => trip.trip_id));
      if (matchesTrips(trips, current)) {
        return page;
      }
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  private async readPage(recipient: string, input: ReturnType<typeof notificationPageInput>, trips: ReminderTrip[]) {
    const { after, unreadOnly, limit } = input;
    const { items, unread_count } = await this.database.transaction(async (client) => {
      const { rows: [page] } = await client.query<{ items: MeetingNotification[]; unread_count: number }>(
        `WITH accessible AS MATERIALIZED (
           SELECT n.id, n.kind, n.trip_id, current_trip.trip_title, n.created_at, n.read_at, n.lead_hours, jsonb_build_object(
             'at', to_char(n.meeting_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
             'timezone', current_trip.meeting_timezone
           ) AS meeting
           FROM notification.notifications n JOIN ${authorizedTrips} ON ${currentReminder}
           WHERE n.recipient_user_id = $1
         ) SELECT (SELECT count(*)::int FROM accessible WHERE read_at IS NULL) AS unread_count,
             COALESCE((SELECT jsonb_agg(item ORDER BY item.created_at DESC, item.id DESC) FROM (
               SELECT id, kind, trip_id, trip_title, lead_hours, meeting,
                 to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
                 to_char(read_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS read_at
               FROM accessible
               WHERE (NOT $3::boolean OR read_at IS NULL)
                 AND ($4::timestamptz IS NULL OR (created_at, id) < ($4::timestamptz, $5::uuid))
               ORDER BY accessible.created_at DESC, id DESC LIMIT $6
             ) item), '[]') AS items`,
        [recipient, JSON.stringify(trips), unreadOnly, after?.created_at ?? null, after?.id ?? null, limit + 1],
      );
      return page!;
    });
    const page = items.slice(0, limit);
    return { items: page, unread_count, next_cursor: items.length > limit ? notificationCursor(page.at(-1)!) : null };
  }

  async markRead(recipient: string, id: string | null, confirmSession: () => Promise<unknown>) {
    const trips = await this.accessibleTrips(recipient);
    await confirmSession();
    await this.database.transaction(async (client) => {
      const { rowCount } = await client.query(
        `UPDATE notification.notifications n SET read_at = COALESCE(n.read_at, greatest(n.created_at, statement_timestamp()))
         FROM ${authorizedTrips}
         WHERE ${currentReminder} AND n.recipient_user_id = $1
           AND (($3::uuid IS NULL AND n.read_at IS NULL) OR n.id = $3::uuid)`,
        [recipient, JSON.stringify(trips), id],
      );
      if (id !== null && !rowCount) {
        throw new BffProblem('NOT_FOUND');
      }
    });
  }
}
