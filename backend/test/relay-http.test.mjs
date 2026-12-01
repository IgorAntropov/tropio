import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import pg from 'pg';
import {
  afterAll,
  beforeAll,
  expect,
  it,
} from 'vitest';
import {
  outboxBacklog,
  pruneOutbox,
  relayNext,
} from '../events/relay.mjs';

let pool;
const owner = 'travel';

beforeAll(() => {
  const connectionString = process.env.TROPIO_TRAVEL_TEST_DATABASE_URL;
  if (!connectionString) {
    throw new Error('A dedicated Travel test database is required');
  }
  pool = new pg.Pool({ connectionString });
});
afterAll(async () => pool?.end());

async function newTrip() {
  const { rows: [trip] } = await pool.query(`
    INSERT INTO travel.trips (owner_user_id, created_by_user_id, title)
    VALUES (gen_random_uuid(), gen_random_uuid(), 'Relay test') RETURNING id
  `);
  return trip.id;
}

async function record(trip, version, daysAgo = 0) {
  const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  const id = randomUUID();
  const correlation = randomUUID();
  const value = Buffer.from(JSON.stringify({
    event_id: id,
    aggregate_id: trip,
    aggregate_version: version,
    event_type: 'trip.published',
    event_version: 1,
    producer: 'travel',
    occurred_at: at,
    correlation_id: correlation,
    payload: { publication_id: randomUUID() },
  }, null, 2));
  await pool.query(`
    INSERT INTO travel.outbox_events (event_id, aggregate_id, aggregate_version, event_type, correlation_id, occurred_at, envelope)
    VALUES ($1, $2, $3, 'trip.published', $4, $5, $6)
  `, [id, trip, version, correlation, at, value]);
  return { id, value };
}

async function recordCompletion(trip, daysAgo = 0) {
  const { rows: [completion] } = await pool.query(`
    WITH participant AS (
      INSERT INTO travel.trip_participants (trip_id, user_id)
      SELECT id, owner_user_id FROM travel.trips WHERE id = $1
      RETURNING id, trip_id, user_id
    )
    INSERT INTO travel.trip_completions (trip_id, participant_id, participant_entry_id, organizer_id)
    SELECT trip_id, user_id, id, user_id FROM participant
    RETURNING id, participant_id, organizer_id
  `, [trip]);
  const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  const id = randomUUID();
  const correlation = randomUUID();
  const value = Buffer.from(JSON.stringify({
    event_id: id,
    aggregate_id: completion.id,
    aggregate_version: 1,
    event_type: 'trip.completion.confirmed',
    event_version: 1,
    producer: 'travel',
    occurred_at: at,
    correlation_id: correlation,
    payload: { trip_id: trip, participant_id: completion.participant_id, organizer_id: completion.organizer_id },
  }, null, 2));
  await pool.query(`
    INSERT INTO travel.completion_outbox_events (event_id, aggregate_id, aggregate_version, event_type, correlation_id, occurred_at, envelope)
    VALUES ($1, $2, 1, 'trip.completion.confirmed', $3, $4, $5)
  `, [id, completion.id, correlation, at, value]);
  return { id, key: completion.id, value };
}

it('rejects a completion stream for a different outbox owner before opening a database connection', async () => {
  const unexpectedPool = { connect: () => Promise.reject(new Error('Unexpected database connection')) };
  await expect(relayNext({ pool: unexpectedPool, owner: 'geo', stream: 'completions' })).rejects.toThrow('Unknown outbox stream');
});

it('orders each aggregate across workers and retries the exact bytes after a Kafka ACK', async () => {
  const trip = await newTrip();
  const first = await record(trip, 3);
  const second = await record(trip, 7);
  const otherTrip = await newTrip();
  const other = await record(otherTrip, 2);
  const messages = [];
  const producer = { send: async request => messages.push(request) };
  const send = afterAck => relayNext({
    pool,
    owner,
    producer,
    afterAck,
  });
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const interrupted = send(async () => {
    entered.resolve();
    await release.promise;
    throw new Error('Relay stopped after ACK');
  });
  try {
    await Promise.race([entered.promise, interrupted]);
    expect(await send()).toBe(true);
    expect(await send()).toBe(false);
  }
  finally {
    release.resolve();
    await expect(interrupted).rejects.toThrow('Relay stopped after ACK');
  }
  expect(await send()).toBe(true);
  expect(await send()).toBe(true);
  expect(await send()).toBe(false);
  const expected = [[trip, first.value], [otherTrip, other.value], [trip, first.value], [trip, second.value]];
  expect(messages).toEqual(expected.map(([key, value]) => ({
    topic: 'tropio.travel.domain',
    acks: -1,
    messages: [{ key, value }],
  })));
});

it('keeps a failed first send ahead of later versions during backoff', async () => {
  const trip = await newTrip();
  const first = await record(trip, 1);
  const second = await record(trip, 4);
  const offline = { send: async () => {
    throw new Error('Temporary Kafka failure');
  } };
  await expect(relayNext({ pool, owner, producer: offline })).rejects.toThrow('Temporary Kafka failure');
  const { rows: [state] } = await pool.query(`
    SELECT published_at, attempt_count, next_attempt_at > occurred_at AS delayed
    FROM travel.outbox_events WHERE event_id = $1
  `, [first.id]);
  expect(state).toEqual({ published_at: null, attempt_count: 1, delayed: true });
  await pool.query('UPDATE travel.outbox_events SET next_attempt_at = now() + interval \'1 hour\' WHERE event_id = $1', [first.id]);
  const delivered = [];
  const producer = { send: async request => delivered.push(request.messages[0].value) };
  expect(await relayNext({ pool, owner, producer })).toBe(false);
  await pool.query('UPDATE travel.outbox_events SET next_attempt_at = now() WHERE event_id = $1', [first.id]);
  expect(await relayNext({ pool, owner, producer })).toBe(true);
  expect(await relayNext({ pool, owner, producer })).toBe(true);
  expect(delivered).toEqual([first.value, second.value]);
});

it('expires overdue pending events and only purges retained deliveries through the owner', async () => {
  const trip = await newTrip();
  const sent = await record(trip, 1, 38);
  const missed = await record(trip, 2, 38);
  const fresh = await record(trip, 3);
  await pool.query('UPDATE travel.outbox_events SET published_at = now() WHERE event_id = $1', [sent.id]);
  await expect(pool.query('DELETE FROM travel.outbox_events WHERE event_id = $1', [fresh.id])).rejects.toMatchObject({ code: '42501' });
  expect(await pruneOutbox({ pool, owner })).toEqual({ expired: 1, removed: 1 });
  expect(await pruneOutbox({ pool, owner })).toEqual({ expired: 0, removed: 0 });
  const { rows } = await pool.query(`
    SELECT event_id, delivery_error FROM travel.outbox_events WHERE aggregate_id = $1 ORDER BY aggregate_version
  `, [trip]);
  expect(rows).toEqual([
    { event_id: missed.id, delivery_error: 'retention_expired' },
    { event_id: fresh.id, delivery_error: null },
  ]);
  const deliveries = [];
  const producer = { send: async request => deliveries.push(request.messages[0].value) };
  expect(await relayNext({ pool, owner, producer })).toBe(true);
  expect(deliveries).toEqual([fresh.value]);
});

it('keeps confirmations out of the domain relay and retries the exact bytes on the closed topic', async () => {
  const trip = await newTrip();
  const publication = await record(trip, 1);
  const completion = await recordCompletion(trip);
  const messages = [];
  const producer = { send: async request => messages.push(request) };
  const domain = { pool, owner, producer };
  const privateStream = { ...domain, stream: 'completions' };

  expect(await outboxBacklog(privateStream)).toMatchObject({ pending: 1 });
  await expect(relayNext({
    ...privateStream,
    afterAck: (id) => {
      expect(id).toBe(completion.id);
      throw new Error('Relay stopped after ACK');
    },
  })).rejects.toThrow('Relay stopped after ACK');
  expect(await relayNext(domain)).toBe(true);
  expect(await relayNext(domain)).toBe(false);
  expect(await outboxBacklog(privateStream)).toMatchObject({ pending: 1 });
  expect(await relayNext(privateStream)).toBe(true);
  expect(await relayNext(privateStream)).toBe(false);
  expect(await outboxBacklog(privateStream)).toEqual({ pending: 0, oldest_seconds: null });
  const confirmed = {
    topic: 'tropio.travel.completions',
    acks: -1,
    messages: [{ key: completion.key, value: completion.value }],
  };
  expect(messages).toEqual([confirmed, {
    topic: 'tropio.travel.domain',
    acks: -1,
    messages: [{ key: trip, value: publication.value }],
  }, confirmed]);
  const { rows: [delivery] } = await pool.query(`
    SELECT published_at, attempt_count FROM travel.completion_outbox_events WHERE event_id = $1
  `, [completion.id]);
  expect(delivery).toEqual({ published_at: expect.any(Date), attempt_count: 1 });
});

it('prunes completion deliveries independently and keeps the original completion fact', async () => {
  const sent = await recordCompletion(await newTrip(), 38);
  const missed = await recordCompletion(await newTrip(), 38);
  const publication = await record(await newTrip(), 1, 38);
  await pool.query('UPDATE travel.completion_outbox_events SET published_at = now() WHERE event_id = $1', [sent.id]);
  const privateStream = { pool, owner, stream: 'completions' };
  await expect(pool.query('DELETE FROM travel.completion_outbox_events WHERE event_id = $1', [sent.id])).rejects.toMatchObject({ code: '42501' });
  expect(await pruneOutbox(privateStream)).toEqual({ expired: 1, removed: 1 });
  expect(await pruneOutbox(privateStream)).toEqual({ expired: 0, removed: 0 });
  const { rows } = await pool.query(`
    SELECT fact.id, delivery.event_id, delivery.delivery_error
    FROM travel.trip_completions fact
    LEFT JOIN travel.completion_outbox_events delivery ON delivery.aggregate_id = fact.id
    WHERE fact.id = ANY($1)
  `, [[sent.key, missed.key]]);
  expect(rows).toHaveLength(2);
  expect(rows).toEqual(expect.arrayContaining([
    { id: sent.key, event_id: null, delivery_error: null },
    { id: missed.key, event_id: missed.id, delivery_error: 'retention_expired' },
  ]));
  const { rows: [publicDelivery] } = await pool.query('SELECT expired_at FROM travel.outbox_events WHERE event_id = $1', [publication.id]);
  expect(publicDelivery).toEqual({ expired_at: null });
});
