import {
  createHash,
  randomUUID,
} from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { Organizations } from '../commerce/organizations.js';
import { BffProblem } from '../http/bff-problem.js';
import { equalSecret } from '../identity/identity-crypto.js';
import {
  failPending,
  organizationPublicationSql,
  tripOrganizerSql,
} from './publication-state.js';
import { TravelDatabase } from './travel-database.js';
import type { TravelEditor } from './travel.service.js';
import { applyLifecycle } from './trip-lifecycle.js';

export interface DepartureChangeScope {
  organizationId: string;
  templateId: string;
  departureId: string;
}

interface Snapshot {
  trip_revision_id: string;
  publication_id: string;
  departure_title: string;
  start_date: string;
  end_date: string;
  confirmed: string[];
  pending: string[];
}

interface CancellationReceipt {
  fingerprint: string;
  start_date: string;
  end_date: string;
  notifications_queued: number;
}

interface CancellationFact {
  event_id: string;
  operation_id: string;
  recipient_user_id: string;
  trip_id: string;
  occurred_at: string;
  departure_title: string;
  start_date: string;
  end_date: string;
  explanation: string | null;
}

export const departureCancellationAvailableSql = `(t.visibility = 'public' AND t.archived_at IS NULL AND t.lifecycle = 'planned'
  AND ${organizationPublicationSql} AND v.snapshot->>'start_date' IS NOT NULL
  AND lower(travel.trip_calendar_window((v.snapshot->>'start_date')::date, (v.snapshot->>'end_date')::date,
    NULLIF(v.snapshot->>'timezone', ''), v.meeting_at)) > clock_timestamp())`;

export function departureChangeDigest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export async function lockDeparture(client: PoolClient, scope: DepartureChangeScope) {
  const { rowCount } = await client.query(
    `SELECT 1 FROM travel.trips WHERE (organization_id, template_id, id) = ($1, $2, $3)
     AND departure_series_ready FOR UPDATE`, [scope.organizationId, scope.templateId, scope.departureId],
  );
  if (!rowCount) {
    throw new BffProblem('NOT_FOUND');
  }
}

export async function currentDepartureSnapshot(client: PoolClient, departureId: string) {
  const { rows: [snapshot] } = await client.query<Snapshot>(
    `SELECT t.trip_revision_id, t.publication_id, v.snapshot->>'title' AS departure_title,
       v.snapshot->>'start_date' AS start_date, COALESCE(v.snapshot->>'end_date', v.snapshot->>'start_date') AS end_date,
       ARRAY(SELECT p.user_id FROM travel.trip_participants p WHERE p.trip_id = t.id AND p.status = 'confirmed'
         AND p.user_id IS DISTINCT FROM ${tripOrganizerSql} ORDER BY p.user_id) AS confirmed,
       ARRAY(SELECT a.applicant_user_id FROM travel.trip_applications a WHERE a.trip_id = t.id AND a.status = 'pending'
         ORDER BY a.applicant_user_id) AS pending
     FROM travel.trips t JOIN travel.trip_versions v ON (v.trip_id, v.publication_id) = (t.id, t.publication_id)
     WHERE t.id = $1 AND ${departureCancellationAvailableSql}`, [departureId],
  );
  return snapshot;
}

function cancellationResult(departureId: string, receipt: Omit<CancellationReceipt, 'fingerprint'>) {
  return {
    action: 'cancel' as const,
    departure_id: departureId,
    lifecycle: 'cancelled' as const,
    start_date: receipt.start_date,
    end_date: receipt.end_date,
    enrollment_closed: true as const,
    notifications_queued: receipt.notifications_queued,
  };
}

@Injectable()
export class DepartureChanges {
  constructor(
    @Inject(TravelDatabase) private readonly database: TravelDatabase,
    @Inject(Organizations) private readonly organizations: Organizations,
  ) {}

  preview(editor: TravelEditor, scope: DepartureChangeScope, explanation: string | null, session: string) {
    return this.organizations.withDepartureAccess(scope.organizationId, editor.userId, () => this.database.transaction(async (client) => {
      await lockDeparture(client, scope);
      await editor.confirmSession();
      const state = await currentDepartureSnapshot(client, scope.departureId);
      if (!state) {
        throw new BffProblem('PUBLICATION_PRECONDITION_FAILED');
      }
      const token = randomUUID();
      await client.query('DELETE FROM travel.trip_departure_cancel_previews WHERE trip_id = $1 AND expires_at <= clock_timestamp()', [scope.departureId]);
      await client.query(
        `INSERT INTO travel.trip_departure_cancel_previews
           (trip_id, actor_user_id, session_hash, token_hash, snapshot_hash, explanation, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp() + interval '15 minutes')`,
        [scope.departureId, editor.userId, departureChangeDigest(session), departureChangeDigest(token), departureChangeDigest(JSON.stringify(state)), explanation],
      );
      const dates = state.start_date === state.end_date ? state.start_date : `${state.start_date} — ${state.end_date}`;
      const text = `Выезд «${state.departure_title}» (${dates}) отменён.`;
      return {
        action: 'cancel' as const,
        departure_id: scope.departureId,
        start_date: state.start_date,
        end_date: state.end_date,
        closes_enrollment: true as const,
        recipients: { confirmed: state.confirmed.length, pending: state.pending.length },
        notification_text: explanation ? `${text}\n\n${explanation}` : text,
        preview_token: token,
      };
    }));
  }

  cancel(editor: TravelEditor, scope: DepartureChangeScope, key: string, previewToken: string, session: string) {
    return this.organizations.withDepartureAccess(scope.organizationId, editor.userId, () => this.database.transaction(async (client) => {
      const tripId = scope.departureId;
      await lockDeparture(client, scope);
      await editor.confirmSession();
      const fingerprint = departureChangeDigest(JSON.stringify([session, previewToken]));
      const { rowCount: reschedule } = await client.query(
        `SELECT FROM travel.trip_departure_reschedules r JOIN travel.route_operations o ON o.id = r.operation_id
         WHERE (r.trip_id, o.initiator_user_id, o.idempotency_key) = ($1, $2, $3)`, [tripId, editor.userId, key],
      );
      if (reschedule) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      const { rows: [previous] } = await client.query<CancellationReceipt>(
        `SELECT fingerprint, start_date::text, end_date::text, notifications_queued FROM travel.trip_departure_cancellations
         WHERE (trip_id, actor_user_id, command_key) = ($1, $2, $3)`, [tripId, editor.userId, key],
      );
      if (previous) {
        if (!equalSecret(previous.fingerprint, fingerprint)) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        return cancellationResult(tripId, previous);
      }
      const state = await currentDepartureSnapshot(client, tripId);
      if (!state) {
        throw new BffProblem('TRIP_REVISION_CONFLICT');
      }
      const { rows: [preview] } = await client.query<{ explanation: string | null; snapshot_hash: string }>(
        `SELECT explanation, snapshot_hash FROM travel.trip_departure_cancel_previews
         WHERE (trip_id, actor_user_id, session_hash, token_hash) = ($1, $2, $3, $4) AND expires_at > clock_timestamp()`,
        [tripId, editor.userId, departureChangeDigest(session), departureChangeDigest(previewToken)],
      );
      if (!preview || !equalSecret(preview.snapshot_hash, departureChangeDigest(JSON.stringify(state)))) {
        throw new BffProblem('TRIP_REVISION_CONFLICT');
      }

      const recipientIds = [...new Set([...state.confirmed, ...state.pending])];
      await failPending(client, tripId, 'PUBLICATION_CANCELLED');
      await applyLifecycle(client, { trip_id: tripId, trip_revision_id: state.trip_revision_id, lifecycle: 'cancelled' }, editor.userId, key);
      await client.query(
        `UPDATE travel.trip_applications SET status = 'cancelled', decided_at = clock_timestamp()
         WHERE trip_id = $1 AND status = 'pending'`, [tripId],
      );
      await client.query('DELETE FROM travel.trip_departure_cancel_previews WHERE trip_id = $1', [tripId]);
      await client.query('DELETE FROM travel.trip_departure_reschedule_previews WHERE trip_id = $1', [tripId]);
      await client.query(
        `WITH cancelled AS (
           INSERT INTO travel.trip_departure_cancellations
             (trip_id, actor_user_id, command_key, fingerprint, departure_title, start_date, end_date, explanation, notifications_queued)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, cardinality($9::uuid[])) RETURNING id
         ) INSERT INTO travel.trip_departure_cancellation_facts (operation_id, recipient_user_id)
         SELECT cancelled.id, recipient FROM cancelled CROSS JOIN unnest($9::uuid[]) AS receiver(recipient)`,
        [tripId, editor.userId, key, fingerprint, state.departure_title, state.start_date, state.end_date, preview.explanation, recipientIds],
      );
      this.database.afterCommit(client, () => this.database.chatAccessChanged.emit('changed', tripId));
      return cancellationResult(tripId, { ...state, notifications_queued: recipientIds.length });
    }));
  }

  pendingCancellationFacts() {
    return this.database.transaction(async client => (await client.query<CancellationFact>(
      `SELECT f.event_id, f.operation_id, f.recipient_user_id, c.trip_id, c.occurred_at::text AS occurred_at,
         c.departure_title, c.start_date::text, c.end_date::text, c.explanation
       FROM travel.trip_departure_cancellation_facts f JOIN travel.trip_departure_cancellations c ON c.id = f.operation_id
       ORDER BY c.occurred_at, f.event_id LIMIT 128`,
    )).rows);
  }

  async acknowledgeCancellationFacts(eventIds: string[]) {
    await this.database.transaction(async (client) => {
      await client.query('DELETE FROM travel.trip_departure_cancellation_facts WHERE event_id = ANY ($1::uuid[])', [eventIds]);
    });
  }
}
