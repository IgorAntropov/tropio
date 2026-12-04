import { Injectable } from '@nestjs/common';
import type { PaidParticipationResult } from '../contracts/seat-reservation-confirmed.js';
import { parseSeatReservationConfirmed } from '../contracts/seat-reservation-confirmed.js';
import { CommerceDatabase } from './commerce-database.js';

@Injectable()
export class SeatConfirmationOutbox {
  constructor(private readonly database: CommerceDatabase) {}

  async pending(limit: number) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ envelope: unknown }>(
        `SELECT envelope FROM commerce.seat_confirmation_outbox
         WHERE state = 'pending' AND next_attempt_at <= clock_timestamp()
         ORDER BY next_attempt_at, event_id LIMIT $1`,
        [limit],
      );
      return rows.map(({ envelope }) => parseSeatReservationConfirmed(envelope));
    });
  }

  async finish(eventId: string, result: PaidParticipationResult): Promise<void> {
    const [state, participantId, reason] = result.status === 'confirmed'
      ? ['delivered', result.participant_id, null]
      : ['needs_reconciliation', null, result.reason];
    await this.database.transaction(async (client) => {
      await client.query(
        `UPDATE commerce.seat_confirmation_outbox
         SET state = $2, participant_id = $3, reason = $4
         WHERE event_id = $1 AND state = 'pending'`,
        [eventId, state, participantId, reason],
      );
    });
  }

  async retry(eventId: string): Promise<void> {
    await this.database.transaction(async (client) => {
      await client.query(
        `UPDATE commerce.seat_confirmation_outbox
         SET attempts = attempts + 1, next_attempt_at = clock_timestamp() + interval '1 second'
         WHERE event_id = $1 AND state = 'pending'`,
        [eventId],
      );
    });
  }
}
