import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { Organizations } from '../commerce/organizations.js';
import type { GeoManifest } from '../geo/publication/geo-publication.service.js';
import { BffProblem } from '../http/bff-problem.js';
import { equalSecret } from '../identity/identity-crypto.js';
import {
  departureChangeDigest,
  lockDeparture,
} from './departure-changes.js';
import type { DepartureChangeScope } from './departure-changes.js';
import {
  operationManifest,
  readRescheduleState,
  switchDeparturePublication,
  verifyRescheduleTarget,
} from './departure-reschedule-store.js';
import type { VerifiedReschedule } from './departure-reschedule-store.js';
import { lockOrganizationDepartureDates } from './organization-departure-schedule.js';
import type { Job } from './publication.service.js';
import { failPending } from './publication-state.js';
import { TravelDatabase } from './travel-database.js';
import type { TravelEditor } from './travel.service.js';

type SourceCheck = (source: GeoManifest) => Promise<void>;
type CheckSession = (userId: string, sessionId: string) => Promise<boolean>;
interface RescheduleOperation {
  id: string;
  trip_id: string;
  organization_id: string;
  template_id: string;
  session_id: string;
  status: 'pending' | 'succeeded' | 'failed';
  initiator_user_id: string;
  expected_publication_id: string;
  expected_trip_revision_id: string;
  request_fingerprint: string;
  snapshot_hash: string;
  new_start_date: string;
  new_end_date: string;
  notifications_queued: number;
  result_trip_revision_id: string | null;
  publication_id: string | null;
  error_code: string | null;
  adopted_at: Date | null;
  expired: boolean;
}
interface RescheduleFact {
  event_id: string;
  operation_id: string;
  recipient_user_id: string;
  trip_id: string;
  occurred_at: string;
  departure_title: string;
  start_date: string;
  end_date: string;
  new_start_date: string;
  new_end_date: string;
  explanation: string | null;
}
interface StoredPreview {
  explanation: string | null;
  snapshot_hash: string;
  new_start_date: string;
  expired: boolean;
}

const operationQuery = `SELECT o.id, o.trip_id, t.organization_id, t.template_id,
  o.status, o.initiator_user_id, o.expected_publication_id, o.expected_trip_revision_id, o.request_fingerprint,
  o.result_trip_revision_id, o.error_code, o.deadline_at <= clock_timestamp() AS expired,
  r.session_id, r.snapshot_hash, r.new_start_date::text, r.new_end_date::text, r.notifications_queued, r.adopted_at,
  (SELECT publication_id FROM travel.trip_versions v WHERE v.operation_id = o.id) AS publication_id
  FROM travel.route_operations o JOIN travel.trip_departure_reschedules r ON r.operation_id = o.id
  JOIN travel.trips t ON t.id = o.trip_id`;

function accepted(operationId: string) {
  return { action: 'reschedule' as const, operation_id: operationId, status: 'pending' as const };
}

function statusResult(op: RescheduleOperation) {
  if (op.status === 'pending') {
    return accepted(op.id);
  }
  if (op.status === 'failed') {
    return {
      action: 'reschedule' as const,
      operation_id: op.id,
      status: op.status,
      code: op.error_code!,
    };
  }
  return {
    action: 'reschedule' as const,
    operation_id: op.id,
    status: op.status,
    departure_id: op.trip_id,
    start_date: op.new_start_date,
    end_date: op.new_end_date,
    lifecycle: 'planned' as const,
    publication_id: op.publication_id!,
    trip_revision_id: op.result_trip_revision_id!,
    notifications_queued: op.notifications_queued,
  };
}

function scopeOf(op: RescheduleOperation): DepartureChangeScope {
  return { organizationId: op.organization_id, templateId: op.template_id, departureId: op.trip_id };
}

async function readOperation(client: PoolClient, job: Job, lock = false) {
  const { rows: [op] } = await client.query<RescheduleOperation>(
    `${operationQuery} WHERE (o.id, o.trip_id) = ($1, $2) ${lock ? 'FOR UPDATE OF o' : ''}`, [job.id, job.trip_id],
  );
  return op;
}

async function sourceManifest(client: PoolClient, op: RescheduleOperation) {
  const { rows: [source] } = await client.query<{ operation_id: string }>(
    'SELECT operation_id FROM travel.trip_versions WHERE (trip_id, publication_id) = ($1, $2)',
    [op.trip_id, op.expected_publication_id],
  );
  const manifest = source && await operationManifest(client, op.trip_id, source.operation_id);
  if (!manifest) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return manifest;
}

function targetMatches(expected: GeoManifest, actual: GeoManifest) {
  return expected.operationId === actual.operationId && expected.tripId === actual.tripId
    && JSON.stringify(expected.poiIds) === JSON.stringify(actual.poiIds)
    && expected.routes.length === actual.routes.length
    && expected.routes.every((route, index) => {
      const expectedRoute = actual.routes[index];
      return expectedRoute?.day_id === route.day_id && expectedRoute.route_id === route.route_id
        && expectedRoute.route_revision_id === route.route_revision_id;
    });
}

const staleCalendarCodes = new Set([
  'TRIP_REVISION_CONFLICT', 'PUBLICATION_PRECONDITION_FAILED', 'INVALID_TRIP_DATES', 'TRIP_DEPARTURE_DATES_CONFLICT',
]);

@Injectable()
export class DepartureReschedules {
  constructor(
    @Inject(TravelDatabase) private readonly database: TravelDatabase,
    @Inject(Organizations) private readonly organizations: Organizations,
  ) {}

  private authorized<T>(editor: TravelEditor, scope: DepartureChangeScope, work: (client: PoolClient) => Promise<T>, lockDates = true) {
    return this.organizations.withDepartureAccess(scope.organizationId, editor.userId, () => this.database.transaction(async (client) => {
      if (lockDates) {
        await lockOrganizationDepartureDates(client, scope.templateId);
      }
      await lockDeparture(client, scope);
      await editor.confirmSession();
      return work(client);
    }));
  }

  async preview(
    editor: TravelEditor, scope: DepartureChangeScope, newStartDate: string, explanation: string | null, sessionId: string,
    assertGeoSource?: SourceCheck,
  ) {
    const { state, token } = await this.authorized(editor, scope, async (client) => {
      const state = await readRescheduleState(client, scope, newStartDate);
      const token = randomUUID();
      await client.query(
        'DELETE FROM travel.trip_departure_reschedule_previews WHERE trip_id = $1 AND expires_at <= clock_timestamp()', [scope.departureId],
      );
      await client.query(
        `INSERT INTO travel.trip_departure_reschedule_previews
           (trip_id, actor_user_id, session_hash, token_hash, snapshot_hash, new_start_date, explanation, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp() + interval '15 minutes')`,
        [scope.departureId, editor.userId, departureChangeDigest(sessionId), departureChangeDigest(token), state.snapshotHash, newStartDate, explanation],
      );
      return { state, token };
    });
    await assertGeoSource?.(state.source);
    const original = state.start_date === state.end_date ? state.start_date : `${state.start_date} — ${state.end_date}`;
    const proposed = newStartDate === state.newEndDate ? newStartDate : `${newStartDate} — ${state.newEndDate}`;
    const text = `Выезд «${state.departure_title}» перенесён с ${original} на ${proposed}.`;
    return {
      action: 'reschedule' as const,
      departure_id: scope.departureId,
      start_date: state.start_date,
      end_date: state.end_date,
      new_start_date: newStartDate,
      new_end_date: state.newEndDate,
      closes_enrollment: false as const,
      recipients: { confirmed: state.confirmed.length, pending: state.pending.length },
      notification_text: explanation ? `${text}\n\n${explanation}` : text,
      preview_token: token,
    };
  }

  async confirm(
    editor: TravelEditor, scope: DepartureChangeScope, key: string, token: string, sessionId: string,
    assertGeoSource?: SourceCheck,
  ) {
    const sessionHash = departureChangeDigest(sessionId);
    const tokenHash = departureChangeDigest(token);
    const rescheduling = await this.database.transaction(async (client) => {
      const { rows: [choice] } = await client.query<{ found: boolean }>(
        `SELECT EXISTS (
           SELECT FROM travel.trip_departure_reschedule_previews
           WHERE (trip_id, actor_user_id, session_hash, token_hash) = ($1,$2,$3,$4)
           UNION ALL
           SELECT FROM travel.trip_departure_reschedules r JOIN travel.route_operations o ON o.id = r.operation_id
           WHERE (r.trip_id, o.initiator_user_id, o.idempotency_key) = ($1,$2,$5)
         ) AS found`, [scope.departureId, editor.userId, sessionHash, tokenHash, key],
      );
      return choice?.found;
    });
    if (!rescheduling) {
      return undefined;
    }
    const attempt = (preflight: boolean) => this.authorized(editor, scope, async (client) => {
      const fingerprint = departureChangeDigest(JSON.stringify([sessionId, token]));
      const { rows: [previous] } = await client.query<RescheduleOperation>(
        `${operationQuery} WHERE (o.trip_id, o.initiator_user_id, o.idempotency_key) = ($1, $2, $3)`,
        [scope.departureId, editor.userId, key],
      );
      if (previous) {
        if (!equalSecret(previous.request_fingerprint, fingerprint)) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        return accepted(previous.id);
      }
      const { rows: [preview] } = await client.query<StoredPreview>(
        `SELECT explanation, snapshot_hash, new_start_date::text, expires_at <= clock_timestamp() AS expired
         FROM travel.trip_departure_reschedule_previews WHERE (trip_id, actor_user_id, session_hash, token_hash) = ($1,$2,$3,$4)`,
        [scope.departureId, editor.userId, sessionHash, tokenHash],
      );
      if (!preview) {
        return undefined;
      }
      const { rows: [reuse] } = await client.query<{ found: boolean }>(
        `SELECT EXISTS (
           SELECT FROM travel.trip_departure_cancellations WHERE (trip_id, actor_user_id, command_key) = ($1,$2,$3)
           UNION ALL
           SELECT FROM travel.route_operations WHERE (trip_id, initiator_user_id, idempotency_key) = ($1,$2,$3) AND kind = 'publish'
         ) AS found`,
        [scope.departureId, editor.userId, key],
      );
      if (reuse?.found) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      if (preview.expired) {
        throw new BffProblem('TRIP_REVISION_CONFLICT');
      }
      const state = await readRescheduleState(client, scope, preview.new_start_date).catch((error: unknown) => {
        if (error instanceof BffProblem && staleCalendarCodes.has(error.code) && error.code !== 'TRIP_DEPARTURE_DATES_CONFLICT') {
          throw new BffProblem('TRIP_REVISION_CONFLICT');
        }
        throw error;
      });
      if (!equalSecret(preview.snapshot_hash, state.snapshotHash)) {
        throw new BffProblem('TRIP_REVISION_CONFLICT');
      }
      if (preflight) {
        return { source: state.source };
      }
      const id = randomUUID();
      await client.query(
        `INSERT INTO travel.route_operations (id, trip_id, initiator_user_id, kind, expected_trip_revision_id,
           expected_publication_id, idempotency_key, request_fingerprint, deadline_at)
         VALUES ($1,$2,$3,'publish',$4,$5,$6,$7,clock_timestamp() + interval '2 minutes')`,
        [id, scope.departureId, editor.userId, state.trip_revision_id, state.publication_id, key, fingerprint],
      );
      await client.query(
        `INSERT INTO travel.trip_departure_reschedules (operation_id, trip_id, session_id, snapshot_hash, departure_title,
           start_date, end_date, new_start_date, new_end_date, explanation, notifications_queued)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id, scope.departureId, sessionId, state.snapshotHash, state.departure_title, state.start_date, state.end_date,
          state.newStartDate, state.newEndDate, preview.explanation, new Set([...state.confirmed, ...state.pending]).size],
      );
      return accepted(id);
    });
    const first = await attempt(Boolean(assertGeoSource));
    if (first && 'source' in first) {
      await assertGeoSource?.(first.source);
      const result = await attempt(false);
      if (result && 'operation_id' in result) {
        return result;
      }
      throw new BffProblem('TRIP_REVISION_CONFLICT');
    }
    return first;
  }

  status(editor: TravelEditor, scope: DepartureChangeScope, operationId: string) {
    return this.authorized(editor, scope, async (client) => {
      const op = await readOperation(client, { id: operationId, trip_id: scope.departureId });
      if (!op) {
        throw new BffProblem('NOT_FOUND');
      }
      return statusResult(op);
    }, false);
  }

  claim(phase: 'prepare' | 'adopt' = 'prepare') {
    const condition = phase === 'prepare' ? 'o.status = \'pending\'' : 'o.status = \'succeeded\' AND r.adopted_at IS NULL';
    return this.database.transaction(async (client) => {
      const { rows: [job] } = await client.query<Job>(
        `WITH next_job AS (
           SELECT o.id FROM travel.route_operations o JOIN travel.trip_departure_reschedules r ON r.operation_id = o.id
           WHERE ${condition} AND o.prepare_next_attempt_at <= clock_timestamp()
           ORDER BY o.prepare_next_attempt_at, o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED
         ) UPDATE travel.route_operations o SET prepare_attempt_count = prepare_attempt_count + 1,
           prepare_next_attempt_at = clock_timestamp() + make_interval(secs => power(2, least(5, o.prepare_attempt_count))::int)
         FROM next_job WHERE o.id = next_job.id RETURNING o.id, o.trip_id`,
      );
      return job;
    });
  }

  async preparation(job: Job) {
    const op = await this.database.transaction(client => readOperation(client, job));
    if (op?.status !== 'pending') {
      return null;
    }
    if (op.expired) {
      await this.fail(job, 'PUBLICATION_TIMED_OUT');
      return null;
    }
    return this.database.transaction(async (client) => {
      const source = await sourceManifest(client, op);
      const { rows: [schedule] } = await client.query<{ calendarDays: number; timeZone: string }>(
        `SELECT $3::date - (snapshot->>'start_date')::date AS "calendarDays", snapshot->>'timezone' AS "timeZone"
         FROM travel.trip_versions WHERE (trip_id, publication_id) = ($1,$2)`, [op.trip_id, op.expected_publication_id, op.new_start_date],
      );
      if (!schedule) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return { source, ...schedule };
    });
  }

  async commit(job: Job, target: GeoManifest, verified: VerifiedReschedule, sessionActive: CheckSession, assertGeoHeld: () => Promise<void>) {
    const op = await this.database.transaction(client => readOperation(client, job));
    if (op?.status === 'succeeded') {
      return this.database.transaction(async (client) => {
        const manifest = await operationManifest(client, op.trip_id, op.id);
        return Boolean(manifest && targetMatches(manifest, target));
      });
    }
    if (op?.status !== 'pending') {
      return false;
    }
    try {
      return await this.organizations.withStableDepartureAccess(op.organization_id, op.initiator_user_id, assertRoleHeld => this.database.transaction(async (client) => {
        const scope = scopeOf(op);
        await lockOrganizationDepartureDates(client, scope.templateId);
        await lockDeparture(client, scope);
        const locked = await readOperation(client, job, true);
        if (locked?.status === 'succeeded') {
          const manifest = await operationManifest(client, op.trip_id, op.id);
          return Boolean(manifest && targetMatches(manifest, target));
        }
        if (locked?.status !== 'pending') {
          return false;
        }
        if (locked.expired) {
          await failPending(client, op.trip_id, 'PUBLICATION_TIMED_OUT', op.id);
          return false;
        }
        const state = await readRescheduleState(client, scope, locked.new_start_date, locked.id);
        if (state.publication_id !== locked.expected_publication_id || state.trip_revision_id !== locked.expected_trip_revision_id
          || !equalSecret(state.snapshotHash, locked.snapshot_hash)) {
          throw new BffProblem('TRIP_REVISION_CONFLICT');
        }
        await verifyRescheduleTarget(client, state.source, target, job.id, verified, state.meeting, state.calendar.first_day_date);
        if (!await sessionActive(locked.initiator_user_id, locked.session_id)) {
          throw new BffProblem('SESSION_REQUIRED');
        }
        await assertGeoHeld();
        await assertRoleHeld();
        await switchDeparturePublication(client, locked.id, locked.initiator_user_id, state, target);
        await assertRoleHeld();
        await assertGeoHeld();
        this.database.afterCommit(client, () => this.database.chatAccessChanged.emit('changed', op.trip_id));
        return true;
      }));
    }
    catch (error) {
      if (error instanceof BffProblem && (staleCalendarCodes.has(error.code)
        || error.code === 'NOT_FOUND' || error.code === 'SESSION_REQUIRED' || error.code === 'INVALID_PUBLICATION_MANIFEST')) {
        await this.fail(job, error.code);
        return false;
      }
      throw error;
    }
  }

  async fail(job: Job, code: string) {
    const op = await this.database.transaction(client => readOperation(client, job));
    if (op?.status !== 'pending') {
      return;
    }
    await this.database.transaction(async (client) => {
      await lockOrganizationDepartureDates(client, op.template_id);
      await lockDeparture(client, scopeOf(op));
      const current = await readOperation(client, job, true);
      if (current?.status === 'pending') {
        await failPending(client, op.trip_id, current.expired ? 'PUBLICATION_TIMED_OUT' : code, op.id);
      }
    });
  }

  adoption(job: Job) {
    return this.database.transaction(async (client) => {
      const op = await readOperation(client, job);
      if (op?.status !== 'succeeded' || op.adopted_at) {
        return null;
      }
      const target = await operationManifest(client, op.trip_id, op.id);
      if (!target) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return { source: await sourceManifest(client, op), target };
    });
  }

  acknowledgeAdoption(job: Job) {
    return this.database.transaction(client => client.query(
      `UPDATE travel.trip_departure_reschedules r SET adopted_at = clock_timestamp()
       FROM travel.route_operations o WHERE (r.operation_id, r.trip_id) = ($1, $2)
         AND o.id = r.operation_id AND o.status = 'succeeded' AND r.adopted_at IS NULL`, [job.id, job.trip_id],
    ));
  }

  pendingRescheduleFacts() {
    return this.database.transaction(async client => (await client.query<RescheduleFact>(
      `SELECT f.event_id, f.operation_id, f.recipient_user_id, r.trip_id, o.finished_at::text AS occurred_at, r.departure_title,
         r.start_date::text, r.end_date::text, r.new_start_date::text, r.new_end_date::text, r.explanation
       FROM travel.trip_departure_reschedule_facts f JOIN travel.trip_departure_reschedules r ON r.operation_id = f.operation_id
       JOIN travel.route_operations o ON o.id = r.operation_id
       ORDER BY o.finished_at, f.event_id LIMIT 128`,
    )).rows);
  }

  async acknowledgeRescheduleFacts(eventIds: string[]) {
    await this.database.transaction(async (client) => {
      await client.query('DELETE FROM travel.trip_departure_reschedule_facts WHERE event_id = ANY ($1::uuid[])', [eventIds]);
    });
  }
}
