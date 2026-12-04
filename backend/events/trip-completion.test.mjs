import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {
  expect,
  it,
} from 'vitest';
import schema from './trip-completion.schema.json' with { type: 'json' };

const completion = {
  event_id: '00000000-0000-4000-8000-000000000101',
  event_type: 'trip.completion.confirmed',
  event_version: 1,
  occurred_at: '2026-12-01T10:00:00.001Z',
  producer: 'travel',
  aggregate_id: '00000000-0000-4000-8000-000000000001',
  aggregate_version: 1,
  correlation_id: '00000000-0000-4000-8000-000000000201',
  payload: {
    trip_id: '00000000-0000-4000-8000-000000000002',
    participant_id: '00000000-0000-4000-8000-000000000003',
    organizer_id: '00000000-0000-4000-8000-000000000004',
  },
};

const validator = new Ajv2020({ strict: true });
addFormats(validator);
const validate = validator.compile(schema);

it('accepts the first completion event and rejects other stream and fact versions', () => {
  expect(validate(completion)).toBe(true);
  expect(validate({ ...completion, event_type: 'trip.completion.revoked' })).toBe(false);
  expect(validate({ ...completion, event_type: 'trip.published' })).toBe(false);
  expect(validate({ ...completion, event_version: 2 })).toBe(false);
  expect(validate({ ...completion, aggregate_version: 2 })).toBe(false);
  expect(validate({ ...completion, producer: 'analytics' })).toBe(false);
});

it('accepts revocation as the second fact version with the same envelope version and minimal payload', () => {
  const revoked = {
    ...completion,
    event_id: '00000000-0000-4000-8000-000000000102',
    event_type: 'trip.completion.revoked',
    occurred_at: '2026-12-01T10:05:00.002Z',
    aggregate_version: 2,
  };
  expect(validate(revoked)).toBe(true);
  expect(validate({ ...revoked, event_version: 2 })).toBe(false);
  expect(validate({ ...revoked, aggregate_version: 3 })).toBe(false);
  expect(validate({ ...revoked, payload: { ...revoked.payload, reason_code: 'incorrect_confirmation' } })).toBe(false);
});

it('limits completion messages to UUIDs and a valid UTC time without disclosing source access or audit', () => {
  expect(validate({ ...completion, aggregate_id: 'completion' })).toBe(false);
  expect(validate({ ...completion, occurred_at: '2026-02-31T10:00:00.001Z' })).toBe(false);
  expect(validate({ ...completion, occurred_at: '2026-12-01T10:00:00Z' })).toBe(false);
  expect(validate({ ...completion, payload: { trip_id: completion.payload.trip_id } })).toBe(false);
  expect(validate({ ...completion, payload: { ...completion.payload, source_scope: 'closed' } })).toBe(false);
  expect(validate({ ...completion, reason_code: 'incorrect_confirmation' })).toBe(false);
});

it('accepts organization confirmations and revocations only with a v2 organization payload', () => {
  const { organizer_id: organization_id, ...participants } = completion.payload;
  const organizationCompletion = {
    ...completion,
    event_version: 2,
    payload: { ...participants, organization_id },
  };
  expect(validate(organizationCompletion)).toBe(true);
  expect(validate({
    ...organizationCompletion,
    event_type: 'trip.completion.revoked',
    aggregate_version: 2,
  })).toBe(true);
  expect(validate({ ...organizationCompletion, event_version: 1 })).toBe(false);
  expect(validate({ ...organizationCompletion, aggregate_version: 2 })).toBe(false);
  expect(validate({
    ...organizationCompletion,
    payload: { ...organizationCompletion.payload, organizer_id: organization_id },
  })).toBe(false);
});
