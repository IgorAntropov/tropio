import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import type {
  PaidParticipationResult,
  SeatReservationConfirmed,
} from '../contracts/seat-reservation-confirmed.js';
import { parseSeatReservationConfirmed } from '../contracts/seat-reservation-confirmed.js';
import { TravelDatabase } from './travel-database.js';

type Receipt = PaidParticipationResult & { fingerprint: string };

async function confirmParticipant(client: PoolClient, event: SeatReservationConfirmed): Promise<PaidParticipationResult> {
  const { trip_id, organization_id, buyer_user_id } = event.payload;
  const publicationId = event.event_version === 2 ? event.payload.publication_id : null;
  const offerRevisionId = event.event_version === 2 ? event.payload.offer_revision_id : null;
  const { rows: [trip] } = await client.query<{ available: boolean }>(
    `SELECT organization_id = $2 AND archived_at IS NULL AND departure_series_ready
       AND CASE WHEN $3::uuid IS NULL THEN lifecycle = 'planned' AND visibility = 'private' AND departure_price_minor > 0
           AND NOT EXISTS (SELECT FROM travel.paid_departure_publications paid WHERE paid.trip_id = $1)
         ELSE lifecycle IN ('planned', 'in_progress') AND EXISTS (SELECT FROM travel.paid_departure_publications paid
           WHERE (paid.publication_id, paid.offer_revision_id, paid.trip_id, paid.organization_id) = ($3, $4, $1, $2)
             AND paid.activated_at IS NOT NULL)
       END AS available
     FROM travel.trips WHERE id = $1 FOR UPDATE`,
    [trip_id, organization_id, publicationId, offerRevisionId],
  );
  if (!trip?.available) {
    return { status: 'needs_reconciliation', reason: 'TRIP_UNAVAILABLE' };
  }
  const { rows: [participant] } = await client.query<{ id: string }>(
    `WITH joined AS (
       INSERT INTO travel.trip_participants (trip_id, user_id) VALUES ($1, $2)
       ON CONFLICT (trip_id, user_id) WHERE status = 'confirmed' DO NOTHING RETURNING id
     ), confirmation AS (
       INSERT INTO travel.trip_participant_confirmation_facts (participant_entry_id, recipient_user_id)
       SELECT id, $2 FROM joined
     ), audited AS (
       INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
       SELECT $1, $2, 'trip.participant.join', id FROM joined
     ) SELECT id FROM joined`,
    [trip_id, buyer_user_id],
  );
  return participant
    ? { status: 'confirmed', participant_id: participant.id }
    : { status: 'needs_reconciliation', reason: 'PARTICIPATION_EXISTS' };
}

@Injectable()
export class PaidParticipation {
  constructor(@Inject(TravelDatabase) private readonly database: TravelDatabase) {}

  async confirm(input: unknown): Promise<PaidParticipationResult> {
    const event = parseSeatReservationConfirmed(input);
    const { event_id, payload: { reservation_id, order_id, trip_id, organization_id, buyer_user_id } } = event;
    const fingerprint = createHash('sha256').update(JSON.stringify(event)).digest('hex');
    return this.database.transaction(async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('travel.paid_participation.event'), hashtext($1))`, [event_id]);
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('travel.paid_participation.reservation'), hashtext($1))`, [reservation_id]);
      const { rows } = await client.query<Receipt>(
        `SELECT fingerprint, status, participant_id, reason FROM travel.paid_participation_receipts
         WHERE reservation_id = $1 OR event_id = $2`,
        [reservation_id, event_id],
      );
      const [existing] = rows;
      if (existing) {
        if (rows.length !== 1 || existing.fingerprint !== fingerprint) {
          return { status: 'needs_reconciliation', reason: 'EVENT_CONFLICT' };
        }
        return existing.status === 'confirmed'
          ? { status: existing.status, participant_id: existing.participant_id }
          : { status: existing.status, reason: existing.reason };
      }

      const result = await confirmParticipant(client, event);
      await client.query(
        `INSERT INTO travel.paid_participation_receipts
           (reservation_id, event_id, order_id, trip_id, organization_id, buyer_user_id, fingerprint, status, participant_id, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [reservation_id, event_id, order_id, trip_id, organization_id, buyer_user_id, fingerprint, result.status,
          result.status === 'confirmed' ? result.participant_id : null,
          result.status === 'needs_reconciliation' ? result.reason : null],
      );
      if (result.status === 'confirmed') {
        this.database.afterCommit(client, () => this.database.chatAccessChanged.emit('changed', trip_id));
      }
      return result;
    });
  }
}
