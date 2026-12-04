import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { CompletionFact } from './profile-trips.js';

type CompletionEventType = 'trip.completion.confirmed' | 'trip.completion.revoked';

export async function publishCompletionEvent(
  client: PoolClient, completionId: string, completion: CompletionFact,
  type: CompletionEventType, occurredAt: Date, correlationId: string,
) {
  const { trip_id, participant_id, organizer_id, organization_id } = completion;
  const envelope = {
    event_id: randomUUID(),
    event_type: type,
    event_version: organization_id === null ? 1 : 2,
    occurred_at: occurredAt.toISOString(),
    producer: 'travel',
    aggregate_id: completionId,
    aggregate_version: type === 'trip.completion.confirmed' ? 1 : 2,
    correlation_id: correlationId,
    payload: organization_id === null
      ? { trip_id, participant_id, organizer_id }
      : { trip_id, participant_id, organization_id },
  };
  await client.query(
    `INSERT INTO travel.completion_outbox_events
       (event_id, aggregate_id, aggregate_version, event_type, event_version, correlation_id, occurred_at, envelope)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [envelope.event_id, completionId, envelope.aggregate_version, type, envelope.event_version,
      correlationId, occurredAt, Buffer.from(JSON.stringify(envelope))],
  );
}
