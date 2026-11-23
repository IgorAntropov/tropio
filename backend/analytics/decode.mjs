import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import schema from './events.schema.json' with { type: 'json' };

const validator = new Ajv2020({ strict: true });
addFormats(validator);
const validEvent = validator.compile(schema);
const validId = validator.compile(schema.$defs.uuid);
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const sourceByType = new Map([
  ['trip.published', 'travel'],
  ['trip.unpublished', 'travel'],
  ['route.track.split', 'geo'],
]);

export function decodeDomainRecord({ topic, key, value }) {
  if (!Buffer.isBuffer(value) || value.length > 65536) {
    return { reason: 'invalid_size' };
  }
  let event;
  try {
    event = JSON.parse(decoder.decode(value));
  }
  catch {
    return { reason: 'invalid_json' };
  }
  const producer = sourceByType.get(event?.event_type);
  if (!producer || event.producer !== producer || topic !== `tropio.${producer}.domain`) {
    return { reason: 'invalid_source' };
  }
  if (!validId(event.aggregate_id) || !Buffer.isBuffer(key) || !key.equals(Buffer.from(event.aggregate_id))) {
    return { reason: 'invalid_key' };
  }
  if (Number.isSafeInteger(event.event_version) && event.event_version > 1) {
    return { reason: 'unsupported_version' };
  }
  if (!validEvent(event)) {
    return { reason: 'invalid_schema' };
  }
  return {
    event: {
      event_id: event.event_id,
      event_type: event.event_type,
      event_version: 1,
      occurred_at: event.occurred_at,
      source: producer,
    },
  };
}
