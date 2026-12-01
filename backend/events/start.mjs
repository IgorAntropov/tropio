import {
  error,
  info,
  warn,
} from 'node:console';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import kafkaJs from 'kafkajs';
import pg from 'pg';
import { createClickHouseWriter } from '../analytics/clickhouse.mjs';
import {
  cleanAnalyticsHistory,
  createAnalyticsMetrics,
  exportAnalyticsBatch,
  readAnalyticsMetrics,
  startAnalyticsConsumer,
} from '../analytics/worker.mjs';
import { kafkaConfig } from './kafka.mjs';
import { outboxProducer } from './producer.mjs';
import {
  outboxBacklog,
  pruneOutbox,
  relayNext,
} from './relay.mjs';

const groupId = 'tropio.analytics.ingestion';
const stop = new globalThis.AbortController();
const shutdown = () => stop.abort();
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

async function repeat(name, operation, interval) {
  while (!stop.signal.aborted) {
    let delay = interval;
    try {
      if (await operation()) {
        delay = 0;
      }
    }
    catch (failure) {
      warn('Event worker will retry', { worker: name, reason: failure.code || failure.name });
      delay = Math.max(1000, interval);
    }
    if (delay && !stop.signal.aborted) {
      try {
        await sleep(delay, undefined, { signal: stop.signal });
      }
      catch (failure) {
        if (!stop.signal.aborted) {
          throw failure;
        }
      }
    }
  }
}

function required(name) {
  if (!process.env[name]) {
    throw new Error(`Missing configuration ${name}`);
  }
  return process.env[name];
}

async function run(owner) {
  const connectionString = required(`TROPIO_${owner.toUpperCase()}_DATABASE_URL`);
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 5000, application_name: `events-${owner}` });
  pool.on('error', failure => warn('Event worker idle database connection failed', { owner, reason: failure.code }));
  const kafka = new kafkaJs.Kafka(await kafkaConfig(owner));
  const analytics = owner === 'analytics';
  const client = analytics
    ? kafka.consumer({ groupId, allowAutoTopicCreation: false })
    : outboxProducer(kafka);
  const completionProducer = owner === 'travel' ? outboxProducer(kafka) : undefined;
  const admin = analytics ? kafka.admin() : undefined;
  try {
    if (analytics) {
      const write = createClickHouseWriter({
        url: required('TROPIO_ANALYTICS_CLICKHOUSE_URL'),
        user: required('TROPIO_ANALYTICS_CLICKHOUSE_USER'),
        password: required('TROPIO_ANALYTICS_CLICKHOUSE_PASSWORD'),
        database: required('TROPIO_ANALYTICS_CLICKHOUSE_DATABASE'),
      });
      client.on(client.events.CRASH, ({ payload }) => {
        if (!payload.restart) {
          error('Analytics consumer stopped', { reason: payload.error.name });
          process.exitCode = 1;
          shutdown();
        }
      });
      const metrics = createAnalyticsMetrics();
      await admin.connect();
      await startAnalyticsConsumer({
        consumer: client,
        pool,
        groupId,
        metrics,
      });
      info('Analytics consumer ready');
      await Promise.all([
        repeat('analytics-export', () => exportAnalyticsBatch(pool, write, metrics), 500),
        repeat('analytics-metrics', async () => {
          info('Analytics metrics', await readAnalyticsMetrics({
            metrics,
            pool,
            admin,
            groupId,
          }));
        }, 60000),
        repeat('analytics-cleanup', () => cleanAnalyticsHistory(pool), 3600000),
      ]);
    }
    else {
      const streams = owner === 'travel' ? ['domain', 'completions'] : ['domain'];
      info('Outbox relay ready', { owner, streams });
      await Promise.all(streams.flatMap((stream) => {
        const name = stream === 'domain' ? owner : `${owner}-${stream}`;
        const outbox = { owner, stream, pool };
        const producer = stream === 'domain' ? client : completionProducer;
        return [
          repeat(name, () => relayNext({ ...outbox, producer }), 500),
          repeat(`${name}-metrics`, async () => {
            const backlog = await outboxBacklog(outbox);
            info('Outbox metrics', { owner, stream, ...backlog });
          }, 60000),
          repeat(`${name}-cleanup`, async () => {
            await pruneOutbox(outbox);
          }, 3600000),
        ];
      }));
    }
  }
  finally {
    await Promise.allSettled([client.disconnect(), completionProducer?.disconnect(), admin?.disconnect()]);
    await pool.end();
  }
}

const jobs = ['travel', 'geo', 'analytics'].map(run);
try {
  await Promise.all(jobs);
}
finally {
  shutdown();
  await Promise.allSettled(jobs);
}
