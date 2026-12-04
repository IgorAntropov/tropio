import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { tripOrganizerSql } from './publication-state.js';
import { TravelDatabase } from './travel-database.js';

export type MeetingReminderLead = 24 | 5 | 1;

export interface DueMeetingReminder {
  trip_id: string;
  recipient_user_id: string;
  participant_entry_id: string;
  meeting_at: Date;
  lead_hours: MeetingReminderLead;
}

@Injectable()
export class TripMeetingReminders {
  constructor(@Inject(TravelDatabase) private readonly database: TravelDatabase) {}

  due(at: Date, after: Pick<DueMeetingReminder, 'trip_id' | 'recipient_user_id'> | null) {
    return this.database.transaction(async client => (await client.query<DueMeetingReminder>(
      `SELECT t.id AS trip_id, p.user_id AS recipient_user_id, p.id AS participant_entry_id,
         v.meeting_at, lead.hours AS lead_hours
       FROM travel.trip_versions v
       JOIN travel.trips t ON (t.id, t.publication_id) = (v.trip_id, v.publication_id)
       JOIN travel.trip_participants p ON p.trip_id = t.id AND p.status = 'confirmed' AND p.user_id <> ${tripOrganizerSql}
       CROSS JOIN LATERAL (
         VALUES (24, interval '24 hours', interval '5 hours'),
                (5, interval '5 hours', interval '1 hour'),
                (1, interval '1 hour', interval '0 hours')
       ) lead(hours, before, next)
       CROSS JOIN LATERAL (
         SELECT min(version.created_at) AS since
         FROM travel.trip_versions version
         WHERE version.trip_id = t.id AND version.trip_version <= v.trip_version AND version.trip_version > COALESCE((
           SELECT prior.trip_version FROM travel.trip_versions prior
           WHERE prior.trip_id = t.id AND prior.trip_version < v.trip_version
             AND prior.meeting_at IS DISTINCT FROM v.meeting_at
           ORDER BY prior.trip_version DESC LIMIT 1
         ), 0)
       ) scheduled
       WHERE t.visibility = 'public' AND t.archived_at IS NULL AND t.lifecycle = 'planned'
         AND v.meeting_at > $1::timestamptz AND v.meeting_at <= $1::timestamptz + interval '24 hours'
         AND v.meeting_at - lead.before <= $1::timestamptz AND $1::timestamptz < v.meeting_at - lead.next
         AND p.joined_at <= v.meeting_at - lead.before
         AND scheduled.since <= v.meeting_at - lead.before
         AND NOT EXISTS (
           SELECT FROM travel.trip_audit_events audit
           WHERE audit.trip_id = t.id AND audit.action = 'trip.unpublished'
             AND audit.occurred_at > v.meeting_at - lead.before
         )
         AND ($2::uuid IS NULL OR (t.id, p.user_id) > ($2::uuid, $3::uuid))
       ORDER BY t.id, p.user_id LIMIT 256`,
      [at, after?.trip_id ?? null, after?.recipient_user_id ?? null],
    )).rows);
  }
}
