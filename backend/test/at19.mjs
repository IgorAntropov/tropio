import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { log } from 'node:console';
import {
  randomBytes,
  randomUUID,
} from 'node:crypto';
import {
  copyFileSync,
  mkdtempSync,
  rmSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  pathToFileURL,
  URL,
} from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import kafkaJs from 'kafkajs';
import pg from 'pg';
import { createClickHouseWriter } from '../analytics/clickhouse.mjs';
import {
  decodeDomainRecord,
  exportAnalyticsBatch,
  startAnalyticsConsumer,
} from '../analytics/worker.mjs';
import { kafkaConfig } from '../events/kafka.mjs';
import { relayNext } from '../events/relay.mjs';
import { createSocialCompletionStore } from '../events/social-completion-store.mjs';
import {
  completionConsumerGroup,
  completionTopic,
  runSocialCompletionConsumer,
  SocialCompletionConsumerBlocked,
} from '../events/social-completion-worker.mjs';
import { createTravelCompletionSnapshot } from '../events/travel-completion-snapshot.mjs';
import completionSchema from '../events/trip-completion.schema.json' with { type: 'json' };
import {
  applyClickHouseMigrations,
  clickHouseSql,
  withClickHouseWriter,
} from '../migrations/clickhouse.mjs';
import { composeSql } from '../migrations/compose-sql.mjs';
import { withDatabaseRoles } from '../migrations/local-runtime.mjs';
import { applyMigrations } from '../migrations/migrate.mjs';

const groupId = 'tropio.analytics.ingestion';
const database = `at19_${randomBytes(8).toString('hex')}`;
const project = database.replace('_', '-');
const owners = ['travel', 'geo'];
const ch = sql => clickHouseSql(database, sql);

async function poll(check, label) {
  const deadline = Date.now() + 30000;
  do {
    if (await check()) {
      return;
    }
    await sleep(100);
  } while (Date.now() < deadline);
  throw new Error(`AT-19 timed out: ${label}`);
}

async function withBroker(run) {
  const socket = createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const certificates = mkdtempSync(join(tmpdir(), 'at19-kafka-'));
  const env = {
    ...process.env,
    TROPIO_KAFKA_PORT: String(port),
    TROPIO_KAFKA_BROKERS: `127.0.0.1:${port}`,
    TROPIO_KAFKA_TLS_DIR: join(certificates, 'tls'),
    TROPIO_SOCIAL_COMPLETION_CONSUMER_ENABLED: 'true',
  };
  const compose = args => execFileSync('docker', ['compose', '-p', project, ...args], { env, stdio: 'inherit' });
  try {
    execFileSync(process.execPath, ['infra/kafka/prepare.mjs'], { env, stdio: 'inherit' });
    compose(['up', '-d', '--wait', '--wait-timeout', '180', 'kafka']);
    await run(env);
  }
  finally {
    try {
      compose(['down', '--volumes']);
    }
    finally {
      rmSync(certificates, { recursive: true, force: true });
    }
  }
}

async function verifyClickHouseUpgrade() {
  const first = '0001_events_raw.sql';
  const temp = mkdtempSync(join(tmpdir(), 'at19-clickhouse-'));
  try {
    copyFileSync(new URL('../migrations/clickhouse/' + first, import.meta.url), join(temp, first));
    await applyClickHouseMigrations(database, pathToFileURL(temp + '/'));
    await ch('INSERT INTO events_raw SELECT generateUUIDv4(), \'trip.published\', 1, now(\'UTC\') - INTERVAL 10 DAY, now(\'UTC\'), \'travel\'');
  }
  finally {
    rmSync(temp, { recursive: true, force: true });
  }
  await applyClickHouseMigrations(database);
  await applyClickHouseMigrations(database);
  assert.equal(await ch('SELECT sum(metric) FROM events_daily'), '1');
  assert.equal(await ch('SELECT count() FROM analytics_migrations'), '2');
}

async function seedCompletion(pool, organizerId, participantId, revoked = false) {
  const { rows: [fact] } = await pool.query(`
    WITH trip AS (
      INSERT INTO travel.trips (owner_user_id, created_by_user_id, title, lifecycle)
      VALUES ($1, $1, 'Completion replay fixture', 'completed') RETURNING id
    ), entry AS (
      INSERT INTO travel.trip_participants (trip_id, user_id)
      SELECT id, $2 FROM trip RETURNING id, trip_id, user_id
    )
    INSERT INTO travel.trip_completions (trip_id, participant_id, participant_entry_id, organizer_id, confirmed_at)
    SELECT trip_id, user_id, id, $1, '2026-01-03T02:03:04.123456Z' FROM entry RETURNING id, trip_id
  `, [organizerId, participantId]);
  if (revoked) {
    await pool.query(`
      WITH audit AS (
        INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
        VALUES ($1, $2, 'trip.participant.completion.revoke', $3) RETURNING id
      )
      INSERT INTO travel.trip_completion_revocations (completion_id, actor_user_id, reason_code, audit_event_id)
      SELECT $3, $2, 'incorrect_confirmation', id FROM audit
    `, [fact.trip_id, organizerId, fact.id]);
  }
  return fact;
}

async function exerciseCompletionConsumer(pools, kafka, producerFor, clients, close, env) {
  const organizer = randomUUID();
  const participant = randomUUID();
  const historical = await seedCompletion(pools.travel, organizer, participant);
  const store = createSocialCompletionStore(pools.social);
  const source = createTravelCompletionSnapshot(pools.travel);
  let controller = new globalThis.AbortController();
  const socialAdmin = kafka.social.admin({ retry: { retries: 0 } });
  clients.add(socialAdmin);
  await socialAdmin.connect();
  await assert.rejects(socialAdmin.fetchTopicOffsets('tropio.travel.domain'), { type: 'TOPIC_AUTHORIZATION_FAILED' });
  const pending = await pools.travel.query(
    'SELECT envelope FROM travel.completion_outbox_events WHERE published_at IS NULL ORDER BY aggregate_version',
  );
  assert.equal(pending.rowCount, 2);
  const completionEvents = pending.rows.map(row => JSON.parse(row.envelope));
  const [confirmed, revoked] = completionEvents;
  const completionProducer = await producerFor('travel');
  const send = async event => completionProducer.send({
    topic: completionTopic,
    acks: -1,
    messages: [{ key: event.aggregate_id, value: Buffer.from(JSON.stringify(event)) }],
  });
  const beforeSnapshot = { ...confirmed, event_id: randomUUID() };
  await send(beforeSnapshot);
  const start = () => runSocialCompletionConsumer({
    consumer: kafka.social.consumer({
      groupId: completionConsumerGroup,
      retry: { restartOnFailure: async () => false },
    }),
    admin: kafka.social.admin(),
    pool: pools.social,
    source,
    store,
    signal: controller.signal,
  });
  let running = start().then(() => null, failure => failure);
  const applied = async (label, check) => Promise.race([
    poll(check, label),
    running.then((failure) => {
      throw failure ?? new Error('Social completion worker stopped early');
    }),
  ]);
  const socialRows = async (sql, params = []) => (await pools.social.query(sql, params)).rows;
  const inbox = async events => Number((await socialRows(
    'SELECT count(*) FROM social.trip_completion_inbox WHERE event_id = ANY($1::uuid[])', [events.map(event => event.event_id)],
  ))[0].count);

  try {
    await applied('Travel snapshot reaches Social', async () => (await socialRows(
      'SELECT 1 FROM social.trip_completion_facts WHERE completion_id = $1 AND fact_version = 1', [historical.id],
    )).length === 1);
    assert.deepEqual(await socialRows(`
      SELECT source_scope, to_char(confirmed_at AT TIME ZONE 'UTC', 'US') AS microseconds
      FROM social.trip_completion_facts WHERE completion_id = $1
    `, [historical.id]), [{ source_scope: 'unknown', microseconds: '123456' }]);

    const validator = new Ajv2020({ strict: true });
    addFormats(validator);
    const validEvent = validator.compile(completionSchema);
    for (const event of completionEvents) {
      assert(validEvent(event), JSON.stringify(validEvent.errors));
    }
    assert.equal(confirmed.event_type, 'trip.completion.confirmed');
    assert.equal(revoked.event_type, 'trip.completion.revoked');
    assert.equal(confirmed.aggregate_id, revoked.aggregate_id);
    assert.deepEqual(confirmed.payload, revoked.payload);

    const relayCompletion = () => relayNext({
      owner: 'travel',
      stream: 'completions',
      pool: pools.travel,
      producer: completionProducer,
    });
    for (const [index, event] of completionEvents.entries()) {
      assert.equal(await relayCompletion(), true);
      const { rows } = await pools.travel.query(
        'SELECT event_id FROM travel.completion_outbox_events WHERE published_at IS NOT NULL ORDER BY aggregate_version',
      );
      assert.equal(rows.length, index + 1);
      assert.equal(rows[index].event_id, event.event_id);
    }
    assert.equal(await relayCompletion(), false);
    await applied('confirmation and revocation are processed', async () => await inbox(completionEvents) === 2);
    assert.equal(await inbox([beforeSnapshot]), 0);
    const completionOffsets = await socialAdmin.fetchTopicOffsets(completionTopic);
    assert.deepEqual(completionOffsets.map(({ high, low }) => BigInt(high) - BigInt(low)).filter(count => count > 0n), [3n]);
    const analyticsAdmin = kafka.analytics.admin({ retry: { retries: 0 } });
    clients.add(analyticsAdmin);
    await analyticsAdmin.connect();
    await assert.rejects(analyticsAdmin.fetchTopicOffsets(completionTopic), { type: 'TOPIC_AUTHORIZATION_FAILED' });
    await close(analyticsAdmin);

    execFileSync('pnpm', ['--filter', '@tropio/backend', 'exec', 'vitest', 'run',
      'test/organization-achievements-http.test.mjs', '-t', 'publishes the AT-25 broker fixture'], {
      env: {
        ...process.env,
        ...env,
        TROPIO_MESSAGING_DATABASE_URL: env.TROPIO_MESSAGING_TEST_DATABASE_URL,
        TROPIO_COMMERCE_DATABASE_URL: env.TROPIO_COMMERCE_TEST_DATABASE_URL,
        TROPIO_ORGANIZATION_ACHIEVEMENTS_BROKER_FIXTURE: '1',
      },
      stdio: 'inherit',
    });
    const { rows: organizationEnvelopes } = await pools.travel.query(`
      SELECT envelope FROM travel.completion_outbox_events WHERE published_at IS NULL AND event_version = 2
    `);
    const orgEvents = organizationEnvelopes.map(({ envelope }) => JSON.parse(envelope));
    assert.equal(orgEvents.length, 2);
    for (const event of orgEvents) {
      assert(validEvent(event), JSON.stringify(validEvent.errors));
      assert.equal(event.event_type, 'trip.completion.confirmed');
      assert.equal(await relayCompletion(), true);
    }
    assert.equal(await relayCompletion(), false);
    await applied('AT-25 completion events reach Social', async () => await inbox(orgEvents) === 2);
    const organizationId = orgEvents[0].payload.organization_id;
    assert.equal(new Set(orgEvents.map(event => event.payload.organization_id)).size, 1);
    assert.equal(new Set(orgEvents.map(event => event.payload.participant_id)).size, 1);
    assert.equal(new Set(orgEvents.map(event => event.payload.trip_id)).size, 2);
    const organizationProgress = () => socialRows(`
      SELECT trip_count, participant_count FROM social.organization_achievement_progress WHERE organization_id = $1
    `, [organizationId]);
    const organizationGrants = () => socialRows(`
      SELECT id, code, active, state_version FROM social.organization_achievement_grants WHERE organization_id = $1
    `, [organizationId]);
    assert.deepEqual(await organizationProgress(), [{ trip_count: 2, participant_count: 1 }]);
    const grants = await organizationGrants();
    assert.equal(grants.length, 1);
    assert.equal(grants[0].code, 'organization_departures_1');
    assert.equal(grants[0].active, true);
    assert.equal(grants[0].state_version, 1);
    const duplicateFact = { ...orgEvents[0], event_id: randomUUID() };
    await send(duplicateFact);
    await applied('AT-25 repeated fact is processed', async () => await inbox([duplicateFact]) === 1);
    assert.deepEqual(await organizationProgress(), [{ trip_count: 2, participant_count: 1 }]);
    assert.deepEqual(await organizationGrants(), grants);
    log('AT-25: два подтверждения организации прошли через Kafka, зачтены два выезда, один участник и одна выдача.');

    const tail = await seedCompletion(pools.travel, organizer, participant, true);
    const firstRevocation = {
      ...revoked,
      event_id: randomUUID(),
      aggregate_id: tail.id,
      payload: { trip_id: tail.trip_id, participant_id: participant, organizer_id: organizer },
    };
    const staleConfirmation = {
      ...firstRevocation,
      event_id: randomUUID(),
      event_type: 'trip.completion.confirmed',
      aggregate_version: 1,
    };
    await send(firstRevocation);
    await send(firstRevocation);
    await send(staleConfirmation);
    await applied('version 2 arrives first and remains authoritative', async () => await inbox([firstRevocation, staleConfirmation]) === 2);
    assert.deepEqual(await socialRows('SELECT fact_version FROM social.trip_completion_facts WHERE completion_id = $1', [tail.id]), [
      { fact_version: 2 },
    ]);
    assert.deepEqual(await socialRows('SELECT travel_count FROM social.trip_completion_progress WHERE user_id = $1', [participant]), [
      { travel_count: 1 },
    ]);
    assert.deepEqual(await socialRows('SELECT organizing_count FROM social.trip_completion_progress WHERE user_id = $1', [organizer]), [
      { organizing_count: 1 },
    ]);

    controller.abort();
    assert.equal(await running, null);
    const queued = { ...staleConfirmation, event_id: randomUUID() };
    await send(queued);
    controller = new globalThis.AbortController();
    running = start().then(() => null, failure => failure);
    await applied('restart replays from the existing group checkpoint', async () => await inbox([queued]) === 1);
    assert.deepEqual(await socialRows('SELECT fact_version FROM social.trip_completion_facts WHERE completion_id = $1', [tail.id]), [
      { fact_version: 2 },
    ]);

    const [collision] = await send({ ...firstRevocation, correlation_id: randomUUID() });
    await poll(async () => Boolean(await store.firstConflict()), 'durable Social conflict');
    assert((await running) instanceof SocialCompletionConsumerBlocked);
    const conflict = await store.firstConflict();
    assert.equal(conflict.partition, collision.partition);
    assert.equal(String(conflict.message_offset), collision.baseOffset);
    const [group] = await socialAdmin.fetchOffsets({ groupId: completionConsumerGroup, topics: [completionTopic] });
    assert.equal(group.partitions.find(entry => entry.partition === collision.partition).offset, collision.baseOffset);
    await assert.rejects(start(), SocialCompletionConsumerBlocked);
    await close(completionProducer);
    log('SOC-01: снимок, повторы, восстановление позиции и остановка Social на конфликте проверены.');
  }
  finally {
    controller.abort();
    await running;
    await close(socialAdmin);
  }
}

async function exercise(env, brokers, writerEnv) {
  const pools = Object.fromEntries([...owners, 'analytics', 'social'].map(owner => [owner,
    new pg.Pool({ connectionString: env[`TROPIO_${owner.toUpperCase()}_TEST_DATABASE_URL`] })]));
  const kafka = {};
  for (const owner of [...owners, 'analytics', 'social']) {
    kafka[owner] = new kafkaJs.Kafka({ ...await kafkaConfig(owner, brokers), logLevel: kafkaJs.logLevel.ERROR });
  }
  const write = createClickHouseWriter({
    url: writerEnv.TROPIO_ANALYTICS_CLICKHOUSE_URL,
    user: writerEnv.TROPIO_ANALYTICS_CLICKHOUSE_USER,
    password: writerEnv.TROPIO_ANALYTICS_CLICKHOUSE_PASSWORD,
    database,
  });
  const clients = new Set();
  const producerFor = async (owner) => {
    const producer = kafka[owner].producer({ idempotent: true, maxInFlightRequests: 1 });
    clients.add(producer);
    await producer.connect();
    return producer;
  };
  const startConsumer = async (beforeCommit, decode) => {
    const consumer = kafka.analytics.consumer({ groupId, retry: { retries: 5 } });
    clients.add(consumer);
    const commit = consumer.commitOffsets.bind(consumer);
    consumer.commitOffsets = async (offsets) => {
      beforeCommit?.(offsets);
      await commit(offsets);
    };
    await startAnalyticsConsumer({
      consumer,
      groupId,
      pool: pools.analytics,
      decode,
    });
    return consumer;
  };
  const close = async (client) => {
    await client.disconnect();
    clients.delete(client);
  };
  const query = async (sql, params) => (await pools.analytics.query(sql, params)).rows;
  const inboxSize = async () => (await query('SELECT count(*)::int AS count FROM analytics.inbox'))[0].count;
  const report = async () => JSON.parse(await ch(`SELECT event_type, toUInt32(sum(metric)) AS metric FROM events_daily
    WHERE day >= toDate(now('UTC')) - 1 GROUP BY event_type ORDER BY event_type FORMAT JSON`)).data;
  const baseline = ['route.track.split', 'trip.published', 'trip.unpublished'].map(event_type => ({ event_type, metric: 1 }));
  try {
    const facts = [];
    for (const owner of owners) {
      const pending = await pools[owner].query(`SELECT envelope FROM ${owner}.outbox_events ORDER BY aggregate_version`);
      const before = await producerFor(owner);
      const fail = () => {
        throw new Error('interrupted after Kafka ACK');
      };
      await assert.rejects(relayNext({
        owner,
        pool: pools[owner],
        producer: before,
        afterAck: fail,
      }), /interrupted after Kafka ACK/);
      await close(before);
      const restarted = await producerFor(owner);
      for (const { envelope } of pending.rows) {
        const event = JSON.parse(envelope);
        assert.equal(await relayNext({ owner, pool: pools[owner], producer: restarted }), true);
        facts.push(event);
        await restarted.send({ topic: `tropio.${owner}.domain`, messages: [{ key: event.aggregate_id, value: envelope }], acks: -1 });
      }
      assert.equal(await relayNext({ owner, pool: pools[owner], producer: restarted }), false);
      await close(restarted);
    }
    assert.equal(facts.length, 3);

    await exerciseCompletionConsumer(pools, kafka, producerFor, clients, close, env);

    const stoppedOffsets = new Set();
    const interrupted = await startConsumer(([{ topic, partition, offset }]) => {
      stoppedOffsets.add([topic, partition, offset].join('/'));
      throw new Error('interrupted after inbox commit');
    });
    await poll(() => stoppedOffsets.size === 2, 'first durable record of both topics');
    await close(interrupted);
    const replayed = new Set();
    const reader = await startConsumer(offsets => offsets.forEach(({ topic, partition, offset }) =>
      replayed.add([topic, partition, offset].join('/'))));
    await poll(async () => await inboxSize() === 3 && [...stoppedOffsets].every(position => replayed.has(position)), 'redelivery after restart');
    assert.deepEqual(await report(), []);
    await ch(`SYSTEM STOP MERGES ${database}.events_raw`);
    await assert.rejects(exportAnalyticsBatch(pools.analytics, async (rows) => {
      await write(rows);
      throw new Error('interrupted after ClickHouse ACK');
    }), /interrupted after ClickHouse ACK/);
    assert.deepEqual(await report(), baseline);
    assert.equal(await exportAnalyticsBatch(pools.analytics, write), 3);
    assert.deepEqual(await report(), baseline);
    assert.equal(await ch(`SELECT count() FROM events_raw WHERE event_id IN (${facts.map(f => `'${f.event_id}'`).join(',')})`), '6');
    assert.equal(await ch(`SELECT max(n) FROM (SELECT uniqExact(received_at) AS n FROM events_raw GROUP BY event_id)`), '1');
    log('AT-19: три факта дошли, шесть физических строк дают три единичных метрики до merge.');

    const origin = facts.find(f => f.event_type === 'trip.published');
    const writer = await producerFor('travel');
    const send = async (fact, key = fact.aggregate_id) => writer.send({
      topic: 'tropio.travel.domain',
      acks: -1,
      messages: [{ key, value: Buffer.from(JSON.stringify(fact)) }],
    });
    const next = { ...origin, event_id: randomUUID() };
    await send(next, randomUUID());
    await send({ ...origin, correlation_id: randomUUID() });
    await poll(async () => (await query('SELECT count(*)::int AS n FROM analytics.quarantine'))[0].n === 2, 'durable quarantine');
    assert.deepEqual((await query('SELECT reason FROM analytics.quarantine ORDER BY reason')).map(row => row.reason), ['conflicting_event_id', 'invalid_key']);
    assert.equal(await inboxSize(), 3);
    assert.deepEqual(await report(), baseline);
    const future = { ...next, event_version: 2 };
    const older = { ...origin, event_id: randomUUID(), aggregate_version: 1 };
    await send(future);
    await send(older);
    await poll(async () => (await query('SELECT reason FROM analytics.quarantine WHERE reason=\'unsupported_version\'')).length === 1, 'partition paused');
    assert.equal(await inboxSize(), 3);
    await close(reader);
    const updated = await startConsumer(undefined, (record) => {
      const fact = JSON.parse(record.value);
      return fact.event_version === 2
        ? decodeDomainRecord({ ...record, value: Buffer.from(JSON.stringify({ ...fact, event_version: 1 })) })
        : decodeDomainRecord(record);
    });
    await poll(async () => await inboxSize() === 5, 'updated reader accepts same position and late independent fact');
    assert.equal(await exportAnalyticsBatch(pools.analytics, write), 2);
    assert.deepEqual(await report(), baseline.map(row => ({ ...row, metric: row.event_type === 'trip.published' ? 3 : 1 })));
    await close(updated);
    log('AT-19: карантин не резервирует ID, новая версия возобновляет партицию, поздний факт учтён.');
  }
  finally {
    await Promise.allSettled([...clients].map(client => client.disconnect()));
    await Promise.all(Object.values(pools).map(pool => pool.end()));
  }
}

await withBroker(async (brokers) => {
  composeSql(`CREATE DATABASE ${database} TEMPLATE template0;`);
  try {
    applyMigrations({ database });
    await clickHouseSql('default', `CREATE DATABASE ${database}`);
    try {
      await verifyClickHouseUpgrade();
      const services = ['identity', 'travel', 'geo', 'social', 'notification', 'messaging', 'commerce', 'analytics'];
      await withDatabaseRoles(database, services, true, async (env) => {
        execFileSync('pnpm', ['--filter', '@tropio/backend', 'exec', 'vitest', 'run', 'test/event-sources-http.test.ts'], {
          env: { ...process.env, ...env, TROPIO_TRAVEL_COMPLETION_REVOCATION_ENABLED: 'true' },
          stdio: 'inherit',
        });
        await withClickHouseWriter(database, writer => exercise(env, brokers, writer));
      });
    }
    finally {
      await clickHouseSql('default', `DROP DATABASE ${database} SYNC`);
    }
  }
  finally {
    composeSql(`DROP DATABASE ${database};`);
  }
});
