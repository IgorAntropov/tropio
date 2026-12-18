import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type {
  GeoManifest,
  GeoPublicationService,
} from '../geo/publication/geo-publication.service.js';
import { BffProblem } from '../http/bff-problem.js';
import {
  currentDepartureSnapshot,
  departureChangeDigest,
} from './departure-changes.js';
import type { DepartureChangeScope } from './departure-changes.js';
import { organizationDepartureDatesOccupied } from './organization-departure-schedule.js';
import { publishedMeeting } from './publication.service.js';
import {
  manifestColumns,
  publicationEvent,
} from './publication-state.js';

export type VerifiedReschedule = Awaited<ReturnType<GeoPublicationService['verify']>>;
type ExactSchedule = NonNullable<VerifiedReschedule['startSchedule']>;
type Meeting = Awaited<ReturnType<typeof publishedMeeting>>;
interface Calendar {
  operationId: string;
  timeZone: string;
  calendarDays: number;
  new_end_date: string;
  unpublished_changes: boolean;
  invalid_dates: boolean;
  shifted_meeting_date: string | null;
  meeting_time: string | null;
  meeting_timezone: string | null;
  first_day_date: string | null;
}

export const unpublishedDepartureChangesSql = (except: '$3' | 'NULL') => `(NOT EXISTS (
  SELECT FROM travel.route_operations published WHERE published.id = v.operation_id
    AND published.result_trip_revision_id = t.trip_revision_id
  ) OR EXISTS (
  SELECT FROM travel.route_operations pending WHERE pending.trip_id = t.id
    AND pending.status = 'pending' AND pending.kind = 'publish'
    AND (${except}::uuid IS NULL OR pending.id <> ${except}::uuid)
  ) OR EXISTS (
  SELECT FROM travel.trip_departure_reschedules adopted
    WHERE adopted.operation_id = v.operation_id AND adopted.adopted_at IS NULL
  ))`;

export function operationManifest(client: PoolClient, tripId: string, operationId: string) {
  return client.query<GeoManifest>(
    `SELECT o.id AS "operationId", o.trip_id AS "tripId", ${manifestColumns('o.id')}
     FROM travel.route_operations o WHERE (o.trip_id, o.id) = ($1, $2) AND o.manifest_sealed_at IS NOT NULL`, [tripId, operationId],
  ).then(({ rows: [manifest] }) => manifest);
}

export async function readRescheduleState(
  client: PoolClient, scope: DepartureChangeScope, newStartDate: string, operationId: string | null = null,
) {
  const { departureId, organizationId, templateId } = scope;
  const state = await currentDepartureSnapshot(client, departureId);
  if (!state) {
    throw new BffProblem('PUBLICATION_PRECONDITION_FAILED');
  }
  const { rows: [calendar] } = await client.query<Calendar>(
    `SELECT v.operation_id AS "operationId", v.snapshot->>'timezone' AS "timeZone", day_shift.days AS "calendarDays",
       ($2::date + ((v.snapshot->>'end_date')::date - (v.snapshot->>'start_date')::date))::text AS new_end_date,
       ${unpublishedDepartureChangesSql('$3')} AS unpublished_changes,
       ($2::date = (v.snapshot->>'start_date')::date OR $2::date < COALESCE(t.sales_end_date, $2::date)
         OR $2::date + ((v.snapshot->>'end_date')::date - (v.snapshot->>'start_date')::date) > date '9999-12-31') AS invalid_dates,
       ((v.meeting_at AT TIME ZONE v.meeting_timezone)::date + day_shift.days)::text AS shifted_meeting_date,
       (v.meeting_at AT TIME ZONE v.meeting_timezone)::time::text AS meeting_time,
       v.meeting_timezone,
       ((v.snapshot->'days'->0->>'local_date')::date + day_shift.days)::text AS first_day_date
     FROM travel.trips t JOIN travel.trip_versions v ON (t.id, t.publication_id) = (v.trip_id, v.publication_id)
     CROSS JOIN LATERAL (SELECT $2::date - (v.snapshot->>'start_date')::date AS days) day_shift
     WHERE t.id = $1`, [departureId, newStartDate, operationId],
  );
  if (!calendar || calendar.unpublished_changes) {
    throw new BffProblem('TRIP_REVISION_CONFLICT');
  }
  if (calendar.invalid_dates) {
    throw new BffProblem('INVALID_TRIP_DATES');
  }
  const newEndDate = calendar.new_end_date;
  if (await organizationDepartureDatesOccupied(client, organizationId, templateId, newStartDate, newEndDate, departureId)) {
    throw new BffProblem('TRIP_DEPARTURE_DATES_CONFLICT');
  }
  const schedule: ExactSchedule | undefined = calendar.meeting_timezone && calendar.meeting_time
    ? { local_date: calendar.shifted_meeting_date, local_time: calendar.meeting_time, timezone: calendar.meeting_timezone }
    : undefined;
  const meeting = schedule ? await publishedMeeting(client, schedule, calendar.first_day_date) : undefined;
  const { rows: [future] } = await client.query<{ future: boolean }>(
    `SELECT lower(travel.trip_calendar_window($1::date, $2::date, $3, $4::timestamptz)) > clock_timestamp() AS future`,
    [newStartDate, newEndDate, calendar.timeZone, meeting?.at ?? null],
  );
  if ((schedule && !meeting) || !future?.future) {
    throw new BffProblem('INVALID_TRIP_DATES');
  }
  const source = await operationManifest(client, departureId, calendar.operationId);
  if (!source) {
    throw new BffProblem('PUBLICATION_PRECONDITION_FAILED');
  }
  const snapshotHash = departureChangeDigest(JSON.stringify([state, newStartDate, newEndDate]));
  return {
    ...state,
    source,
    newStartDate,
    newEndDate,
    snapshotHash,
    calendar,
    meeting,
  };
}

export async function verifyRescheduleTarget(
  client: PoolClient, source: GeoManifest, target: GeoManifest, operationId: string, verified: VerifiedReschedule,
  expected: Meeting, firstDayDate: string | null,
) {
  if (target.operationId !== operationId || target.tripId !== source.tripId
    || JSON.stringify(target.poiIds) !== JSON.stringify(source.poiIds)
    || target.routes.length !== source.routes.length
    || target.routes.some((route, index) => route.day_id !== source.routes[index]?.day_id || route.route_id !== source.routes[index]?.route_id)) {
    throw new BffProblem('INVALID_PUBLICATION_MANIFEST');
  }
  const meeting = await publishedMeeting(client, verified.startSchedule, firstDayDate);
  if (meeting?.at.getTime() !== expected?.at.getTime() || meeting?.timezone !== expected?.timezone) {
    throw new BffProblem('PUBLICATION_PRECONDITION_FAILED');
  }
}

export async function switchDeparturePublication(
  client: PoolClient, operationId: string, actor: string, state: Awaited<ReturnType<typeof readRescheduleState>>, target: GeoManifest,
) {
  const { tripId, routes, poiIds } = target;
  const { calendar, newStartDate, newEndDate, meeting } = state;
  const revision = randomUUID();
  const publicationId = randomUUID();
  await client.query(
    `INSERT INTO travel.route_operation_routes (trip_id, operation_id, day_id, route_id, route_revision_id, day_position)
     SELECT $1,$2,r.day_id,r.route_id,r.route_revision_id,original.day_position
     FROM jsonb_to_recordset($3::jsonb) AS r(day_id uuid, route_id uuid, route_revision_id uuid)
     JOIN travel.route_operation_routes original ON original.operation_id = $4
       AND (original.day_id, original.route_id) = (r.day_id, r.route_id)`,
    [tripId, operationId, JSON.stringify(routes), state.source.operationId],
  );
  await client.query(
    `INSERT INTO travel.route_operation_pois (trip_id, operation_id, poi_id)
     SELECT $1,$2,unnest($3::uuid[])`, [tripId, operationId, poiIds],
  );
  const { rowCount } = await client.query(
    `WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS at)
     UPDATE travel.route_operations SET status = 'succeeded', finished_at = instant.at,
       manifest_sealed_at = instant.at, result_trip_revision_id = $2
     FROM instant WHERE id = $1 AND instant.at < deadline_at AND status = 'pending'
       AND instant.at < (SELECT lower(travel.trip_calendar_window((v.snapshot->>'start_date')::date,
         (v.snapshot->>'end_date')::date, v.snapshot->>'timezone', v.meeting_at))
         FROM travel.trip_versions v WHERE v.publication_id = $3)
       AND instant.at < lower(travel.trip_calendar_window($4::date, $5::date, $6, $7))`,
    [operationId, revision, state.publication_id, newStartDate, newEndDate, calendar.timeZone, meeting?.at ?? null],
  );
  if (!rowCount) {
    throw new BffProblem('PUBLICATION_PRECONDITION_FAILED');
  }
  await client.query(
    `INSERT INTO travel.trip_versions (publication_id, trip_id, trip_version, operation_id, snapshot, cover_id, meeting_at, meeting_timezone)
     SELECT $1,t.id,t.version + 1,$2, v.snapshot || jsonb_build_object('start_date', $3::text, 'end_date', $4::text,
       'days', (SELECT jsonb_agg(CASE WHEN day.value->>'local_date' IS NULL THEN day.value ELSE
         jsonb_set(day.value, '{local_date}', to_jsonb(((day.value->>'local_date')::date + $5::integer)::text)) END ORDER BY day.position)
       FROM jsonb_array_elements(v.snapshot->'days') WITH ORDINALITY AS day(value, position))),
       v.cover_id,$6,$7
     FROM travel.trips t JOIN travel.trip_versions v ON (v.trip_id, v.publication_id) = (t.id, t.publication_id)
     WHERE t.id = $8`,
    [publicationId, operationId, newStartDate, newEndDate, calendar.calendarDays, meeting?.at ?? null, meeting?.timezone ?? null, tripId],
  );
  await client.query(
    `UPDATE travel.trip_days SET local_date = local_date + $2::integer
     WHERE trip_id = $1 AND archived_at IS NULL AND local_date IS NOT NULL`, [tripId, calendar.calendarDays],
  );
  await client.query(
    `UPDATE travel.trips SET publication_id = $2, trip_revision_id = $3, start_date = $4, end_date = $5,
       version = version + 1, access_generation = access_generation + 1, updated_at = greatest(updated_at, clock_timestamp())
     WHERE id = $1`, [tripId, publicationId, revision, newStartDate, newEndDate],
  );
  await client.query(
    'UPDATE travel.trip_catalog_entries SET publication_id = $2, first_local_date = $3 WHERE trip_id = $1',
    [tripId, publicationId, newStartDate],
  );
  await publicationEvent(client, tripId, actor, operationId, 'trip.published', publicationId);
  await client.query(
    `INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
     VALUES ($1,$2,'trip.departure.reschedule',$3)`, [tripId, actor, operationId],
  );
  await client.query(
    `INSERT INTO travel.trip_departure_reschedule_facts (operation_id, recipient_user_id)
     SELECT $1,unnest($2::uuid[])`, [operationId, [...new Set([...state.confirmed, ...state.pending])]],
  );
}
