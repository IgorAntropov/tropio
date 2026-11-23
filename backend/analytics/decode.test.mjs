import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import {
  describe,
  expect,
  it,
} from 'vitest';
import { decodeDomainRecord } from './decode.mjs';

const event = {
  event_id: randomUUID(),
  event_type: 'trip.published',
  event_version: 1,
  occurred_at: '2024-02-29T17:40:31.276Z',
  producer: 'travel',
  aggregate_id: randomUUID(),
  aggregate_version: Number.MAX_SAFE_INTEGER,
  correlation_id: randomUUID(),
  payload: { publication_id: randomUUID() },
};

function record(envelope) {
  return {
    topic: `tropio.${envelope.producer}.domain`,
    key: Buffer.from(envelope.aggregate_id),
    value: Buffer.from(JSON.stringify(envelope)),
  };
}

describe('analytics event contract', () => {
  it.each([
    ['travel', 'trip.published', 'publication_id'],
    ['travel', 'trip.unpublished', 'previous_publication_id'],
    ['geo', 'route.track.split', 'route_revision_id'],
  ])('minimizes the %s %s event at ingestion', (producer, eventType, reference) => {
    const result = decodeDomainRecord(record({
      ...event,
      producer,
      event_type: eventType,
      payload: { [reference]: randomUUID() },
    }));
    expect(result).toEqual({
      event: {
        event_id: event.event_id,
        event_type: eventType,
        event_version: 1,
        occurred_at: event.occurred_at,
        source: producer,
      },
    });
  });

  it.each([
    { occurred_at: '2025-02-29T00:00:00.000Z' },
    { occurred_at: '2024-02-29T00:00:00+01:00' },
    { event_id: 'A17E3F31-6C0B-40D3-BE56-0CA294B785EF' },
    { event_version: 0 },
    { event_version: '2' },
    { aggregate_version: Number.MAX_SAFE_INTEGER + 1 },
    { correlation_id: '123' },
    { new_field: true },
    { payload: { publication_id: randomUUID(), geometry: {} } },
    { payload: { previous_publication_id: randomUUID() } },
  ])('rejects a malformed envelope %#', (overrides) => {
    expect(decodeDomainRecord(record({ ...event, ...overrides }))).toEqual({ reason: 'invalid_schema' });
  });

  it('checks exact producer and key before classifying the version as unsupported', () => {
    const v2 = record({ ...event, event_version: 2 });
    expect(decodeDomainRecord(v2)).toEqual({ reason: 'unsupported_version' });
    expect(decodeDomainRecord({ ...v2, key: Buffer.from(event.aggregate_id + '\n') })).toEqual({ reason: 'invalid_key' });
    expect(decodeDomainRecord({ ...v2, topic: 'tropio.geo.domain' })).toEqual({ reason: 'invalid_source' });
    expect(decodeDomainRecord(record({ ...event, producer: 'geo', event_version: 2 }))).toEqual({ reason: 'invalid_source' });
  });

  it('checks original UTF-8 and the byte limit', () => {
    const message = record(event);
    const padding = Buffer.alloc(65536 - message.value.length, 32);
    const limit = Buffer.concat([message.value, padding]);
    expect(decodeDomainRecord({ ...message, value: limit }).event).toBeDefined();
    expect(decodeDomainRecord({ ...message, value: Buffer.concat([limit, Buffer.from(' ')]) })).toEqual({ reason: 'invalid_size' });
    const malformed = Buffer.from('{"test":"X"}');
    malformed[malformed.indexOf('X')] = 255;
    expect(decodeDomainRecord({ ...message, value: malformed })).toEqual({ reason: 'invalid_json' });
    expect(decodeDomainRecord({ ...message, value: null })).toEqual({ reason: 'invalid_size' });
  });
});
