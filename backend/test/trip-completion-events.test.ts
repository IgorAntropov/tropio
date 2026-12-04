import type { PoolClient } from 'pg';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { publishCompletionEvent } from '../src/travel/trip-completion-events.js';

const completionId = '1c2a43d5-2ce7-4157-a8c7-e9f85438b9bc';
const correlationId = '4c111895-e674-4d15-aa6f-b75c3a445b2a';
const tripId = 'ef9d4db1-233d-42b9-b04d-7eddcbf0be4e';
const participantId = '16619162-7743-4650-ae61-baf3ef17f0d7';
const organizationId = '6b2ac837-e35d-44f2-bcc6-a2a5c807a851';
const organizerId = 'a778645a-f021-4db4-b6ef-49fd4d18c729';
const occurredAt = new Date('2026-12-04T07:00:00.001Z');

it.each([
  ['trip.completion.confirmed', 1],
  ['trip.completion.revoked', 2],
] as const)('writes a v2 organization envelope for %s using the same fact id', async (type, factVersion) => {
  const query = vi.fn<(sql: string, values: unknown[]) => Promise<void>>().mockResolvedValue();
  const client = { query } as unknown as PoolClient;
  const payload = { trip_id: tripId, participant_id: participantId, organization_id: organizationId };
  await publishCompletionEvent(client, completionId, { ...payload, organizer_id: null }, type, occurredAt, correlationId);
  expect(query).toHaveBeenCalledTimes(1);
  const [eventId, aggregateId, version, eventType, envelopeVersion, requestId, timestamp, bytes] = query.mock.calls[0]![1];
  expect([aggregateId, version, eventType, envelopeVersion, requestId, timestamp])
    .toEqual([completionId, factVersion, type, 2, correlationId, occurredAt]);
  expect(JSON.parse((bytes as Buffer).toString('utf8'))).toEqual({
    event_id: eventId,
    event_type: type,
    event_version: 2,
    occurred_at: occurredAt.toISOString(),
    producer: 'travel',
    aggregate_id: completionId,
    aggregate_version: factVersion,
    correlation_id: correlationId,
    payload,
  });
});

it('retains the original v1 payload for personal completions', async () => {
  const query = vi.fn<(sql: string, values: unknown[]) => Promise<void>>().mockResolvedValue();
  const client = { query } as unknown as PoolClient;
  const payload = { trip_id: tripId, participant_id: participantId, organizer_id: organizerId };
  await publishCompletionEvent(client, completionId, { ...payload, organization_id: null }, 'trip.completion.confirmed', occurredAt, correlationId);
  const values = query.mock.calls[0]![1];
  expect(values[4]).toBe(1);
  expect(JSON.parse((values[7] as Buffer).toString('utf8'))).toMatchObject({ event_version: 1, payload });
  expect(JSON.parse((values[7] as Buffer).toString('utf8')).payload).not.toHaveProperty('organization_id');
});
