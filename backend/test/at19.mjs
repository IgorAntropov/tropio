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
  const env = { ...process.env, TROPIO_KAFKA_PORT: String(port), TROPIO_KAFKA_BROKERS: `127.0.0.1:${port}` };
  const compose = args => execFileSync('docker', ['compose', '-p', project, ...args], { env, stdio: 'inherit' });
  execFileSync(process.execPath, ['infra/kafka/prepare.mjs'], { env, stdio: 'inherit' });
  try {
    compose(['up', '-d', '--wait', '--wait-timeout', '180', 'kafka']);
    await run(env);
  }
  finally {
    compose(['down', '--volumes']);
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

async function exercise(env, brokers, writerEnv) {
  const pools = Object.fromEntries([...owners, 'analytics'].map(owner => [owner,
    new pg.Pool({ connectionString: env[`TROPIO_${owner.toUpperCase()}_TEST_DATABASE_URL`] })]));
  const kafka = {};
  for (const owner of [...owners, 'analytics']) {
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

    const completionTopic = 'tropio.travel.completions';
    const completions = await pools.travel.query(
      'SELECT envelope FROM travel.completion_outbox_events WHERE published_at IS NULL ORDER BY aggregate_version',
    );
    assert.equal(completions.rowCount, 2);
    const completionEvents = completions.rows.map(row => JSON.parse(row.envelope));
    const [confirmed, revoked] = completionEvents;
    const validator = new Ajv2020({ strict: true });
    addFormats(validator);
    const validateCompletion = validator.compile(completionSchema);
    for (const event of completionEvents) {
      assert(validateCompletion(event), JSON.stringify(validateCompletion.errors));
    }
    assert.equal(confirmed.event_type, 'trip.completion.confirmed');
    assert.equal(revoked.event_type, 'trip.completion.revoked');
    assert.equal(confirmed.aggregate_id, revoked.aggregate_id);
    assert.deepEqual(confirmed.payload, revoked.payload);
    const completionProducer = await producerFor('travel');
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
    await close(completionProducer);
    const travelAdmin = kafka.travel.admin();
    clients.add(travelAdmin);
    await travelAdmin.connect();
    const completionOffsets = await travelAdmin.fetchTopicOffsets(completionTopic);
    const populatedPartitions = completionOffsets.map(({ high, low }) => BigInt(high) - BigInt(low)).filter(count => count > 0n);
    assert.deepEqual(populatedPartitions, [2n]);
    await close(travelAdmin);
    const analyticsAdmin = kafka.analytics.admin({ retry: { retries: 0 } });
    clients.add(analyticsAdmin);
    await analyticsAdmin.connect();
    await assert.rejects(analyticsAdmin.fetchTopicOffsets(completionTopic), { type: 'TOPIC_AUTHORIZATION_FAILED' });
    await close(analyticsAdmin);
    log('SOC-01: Travel доставил подтверждение и отзыв по порядку в закрытый поток. Analytics не видит топик.');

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
      await withDatabaseRoles(database, ['identity', 'travel', 'geo', 'social', 'analytics'], true, async (env) => {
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
