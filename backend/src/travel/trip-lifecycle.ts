import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import {
  checkRevision,
  closeActiveTripInvitations,
  publicationTrip,
  tripOrganizerSql,
} from './publication-state.js';
import type { TravelDatabase } from './travel-database.js';
import type { TravelEditor } from './travel.service.js';

export type TripLifecycle = 'planned' | 'in_progress' | 'completed' | 'cancelled';
type ActiveTransition = Exclude<TripLifecycle, 'planned'>;
type LifecycleTransition = { trip_id: string; trip_revision_id: string; lifecycle: ActiveTransition };

const lifecycleBatchSize = 24;
const dueTransitionsSql = `SELECT t.id AS trip_id, t.trip_revision_id,
  CASE WHEN schedule.ends_at <= tick.at THEN 'completed' ELSE 'in_progress' END AS lifecycle
  FROM travel.trips t JOIN travel.automatic_trip_schedule schedule
    ON (schedule.trip_id, schedule.publication_id) = (t.id, t.publication_id)
  CROSS JOIN (SELECT COALESCE($1::timestamptz, transaction_timestamp()) AS at) tick
  WHERE t.visibility = 'public' AND t.archived_at IS NULL
    AND ((t.lifecycle = 'planned' AND schedule.starts_at <= tick.at)
      OR (t.lifecycle = 'in_progress' AND schedule.ends_at <= tick.at))`;

export async function applyLifecycle(
  client: PoolClient, transition: LifecycleTransition, actor: string | null, key: string | null,
) {
  const { trip_id: tripId, trip_revision_id: revision, lifecycle } = transition;
  await client.query(
    `UPDATE travel.trips SET lifecycle = $2, trip_revision_id = gen_random_uuid(), version = version + 1,
     updated_at = greatest(updated_at, clock_timestamp()) WHERE id = $1`,
    [tripId, lifecycle],
  );
  await closeActiveTripInvitations(client, tripId);
  await client.query(
    `WITH audited AS (
       INSERT INTO travel.trip_audit_events (command_key, trip_id, actor_user_id, action, object_id, occurred_at)
       VALUES ($1, $2, $3, $4, $5, clock_timestamp())
       RETURNING id, trip_id, action
     ), snapshot AS (
       INSERT INTO travel.trip_chat_roster_snapshots (trip_id, audit_event_id, organizer_user_id)
       SELECT t.id, audit.id, ${tripOrganizerSql} FROM audited audit JOIN travel.trips t ON t.id = audit.trip_id
       WHERE audit.action IN ('trip.lifecycle.completed', 'trip.lifecycle.cancelled')
       RETURNING trip_id
     )
     INSERT INTO travel.trip_chat_roster_members (trip_id, user_id, participant_entry_id)
     SELECT p.trip_id, p.user_id, p.id FROM snapshot s JOIN travel.trip_participants p ON p.trip_id = s.trip_id
     WHERE p.status = 'confirmed'`,
    [key, tripId, actor, 'trip.lifecycle.' + lifecycle, revision],
  );
}

export async function runTripLifecycleTick(database: TravelDatabase, at?: Date): Promise<number> {
  return database.transaction(async (client) => {
    const { rows: claimed } = await client.query<Pick<LifecycleTransition, 'trip_id'>>(
      `${dueTransitionsSql}
       ORDER BY CASE WHEN t.lifecycle = 'planned' THEN schedule.starts_at ELSE schedule.ends_at END, t.id
       LIMIT $2 FOR UPDATE OF t SKIP LOCKED`,
      [at ?? null, lifecycleBatchSize],
    );
    if (!claimed.length) {
      return 0;
    }
    const { rows: transitions } = await client.query<LifecycleTransition>(
      `${dueTransitionsSql} AND t.id = ANY($2::uuid[])`, [at ?? null, claimed.map(trip => trip.trip_id)],
    );
    for (const transition of transitions) {
      await applyLifecycle(client, transition, null, null);
      if (transition.lifecycle === 'completed') {
        database.afterCommit(client, () => database.chatAccessChanged.emit('changed', transition.trip_id));
      }
    }
    return transitions.length;
  });
}

export async function recordLifecycle(
  database: TravelDatabase, editor: TravelEditor, tripId: string, key: string,
  expectedRevision: string, lifecycle: ActiveTransition,
) {
  return database.transaction(async (client) => {
    const trip = await publicationTrip(client, tripId, editor.userId);
    await editor.confirmSession();
    const action = 'trip.lifecycle.' + lifecycle;
    const { rows: [previous] } = await client.query<{ matches: boolean }>(
      `SELECT object_id = $5 AS matches FROM travel.trip_audit_events
       WHERE (trip_id, actor_user_id, action) = ($2, $3, $4)
         AND (command_key = $1 OR (command_key IS NULL AND id = $1))`,
      [key, tripId, editor.userId, action, expectedRevision],
    );
    if (previous) {
      if (!previous.matches) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      return;
    }
    if (!trip.publication_id || trip.archived_at) {
      throw new BffProblem('NOT_FOUND');
    }
    checkRevision(trip, expectedRevision);
    const { rows: [current] } = await client.query<{ lifecycle: TripLifecycle }>('SELECT lifecycle FROM travel.trips WHERE id = $1', [tripId]);
    const canTransition = current?.lifecycle === 'planned'
      || (current?.lifecycle === 'in_progress' && lifecycle !== 'in_progress');
    if (!canTransition) {
      throw new BffProblem('PUBLICATION_PRECONDITION_FAILED');
    }
    await applyLifecycle(client, { trip_id: tripId, trip_revision_id: expectedRevision, lifecycle }, editor.userId, key);
    if (lifecycle !== 'in_progress') {
      database.afterCommit(client, () => database.chatAccessChanged.emit('changed', tripId));
    }
  });
}
