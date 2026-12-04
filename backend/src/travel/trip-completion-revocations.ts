import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import type { CompletionFact } from './profile-trips.js';
import { TravelDatabase } from './travel-database.js';
import { COMPLETION_REVOCATION_ENABLED } from './travel.config.js';
import type { TravelEditor } from './travel.service.js';
import { publishCompletionEvent } from './trip-completion-events.js';

export const completionRevocationReasons = ['incorrect_confirmation', 'invalid_eligibility'] as const;
export type CompletionRevocationReason = typeof completionRevocationReasons[number];

export interface CompletionRevocationCommand {
  expected_fact_version: number;
  reason_code: CompletionRevocationReason;
}

@Injectable()
export class TripCompletionRevocations {
  constructor(
    @Inject(TravelDatabase) private readonly database: TravelDatabase,
    @Inject(COMPLETION_REVOCATION_ENABLED) private readonly enabled: boolean,
  ) {}

  revoke(editor: TravelEditor, completionId: string, key: string, command: CompletionRevocationCommand, correlationId: string = randomUUID()) {
    return this.database.transaction(async (client) => {
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('travel.trip_completion_revocation_commands:' || $1::uuid::text || ':' || $2::uuid::text, 0))`,
        [editor.userId, key],
      );
      const { rows: [prior] } = await client.query<{ completion_id: string; reason_code: CompletionRevocationReason }>(
        'SELECT completion_id, reason_code FROM travel.trip_completion_revocations WHERE (actor_user_id, command_key) = ($1, $2)',
        [editor.userId, key],
      );
      if (!prior && !this.enabled) {
        await editor.confirmSession();
        throw new BffProblem('NOT_FOUND');
      }

      const { rows: [fact] } = await client.query<CompletionFact & { id: string }>(
        'SELECT id, trip_id, participant_id, organizer_id, organization_id FROM travel.trip_completions WHERE id = $1',
        [prior?.completion_id ?? completionId],
      );
      if (fact) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended(\'travel.trip_completions:\' || $1, 0))', [fact.participant_id]);
        await client.query('SELECT id FROM travel.trips WHERE id = $1 FOR UPDATE', [fact.trip_id]);
      }
      await editor.confirmSession();
      if (!fact) {
        throw new BffProblem('NOT_FOUND');
      }

      const result = { completion_id: fact.id, fact_version: 2 as const, status: 'revoked' as const };
      if (prior) {
        if (prior.completion_id !== completionId || prior.reason_code !== command.reason_code || command.expected_fact_version !== 1) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        return result;
      }

      const revoked = await client.query('SELECT completion_id FROM travel.trip_completion_revocations WHERE completion_id = $1', [fact.id]);
      if (command.expected_fact_version !== 1 || revoked.rowCount) {
        throw new BffProblem('TRIP_COMPLETION_VERSION_CONFLICT');
      }
      const { rows: [audit] } = await client.query<{ id: string; occurred_at: Date }>(
        `INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id, command_key, occurred_at)
         VALUES ($1, $2, 'trip.participant.completion.revoke', $3, $4, date_trunc('milliseconds', clock_timestamp()))
         RETURNING id, occurred_at`,
        [fact.trip_id, editor.userId, fact.id, key],
      );
      await client.query(
        `INSERT INTO travel.trip_completion_revocations (completion_id, actor_user_id, reason_code, revoked_at, audit_event_id, command_key)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [fact.id, editor.userId, command.reason_code, audit!.occurred_at, audit!.id, key],
      );
      await publishCompletionEvent(client, fact.id, fact, 'trip.completion.revoked', audit!.occurred_at, correlationId);
      return result;
    });
  }
}
