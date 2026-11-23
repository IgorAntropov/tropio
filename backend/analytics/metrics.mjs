import { readInboxBacklog } from './inbox.mjs';

export const analyticsTopics = ['tropio.travel.domain', 'tropio.geo.domain'];

export function createAnalyticsMetrics() {
  const deliveries = {};
  const ingestionDelay = {};
  const exportDelay = {};
  const unread = new Map();
  let insertErrors = 0;

  function latency(series, type, milliseconds) {
    const sample = series[type] ??= { count: 0, sumMs: 0, maxMs: 0 };
    sample.count++;
    sample.sumMs += milliseconds;
    sample.maxMs = Math.max(milliseconds, sample.maxMs);
  }

  return {
    deliveries,
    ingestionDelay,
    exportDelay,
    unread,
    get insertErrors() {
      return insertErrors;
    },
    received(status, reason, event, receivedAt) {
      const key = `${event?.event_type ?? 'unclassified'}/${reason ?? status}`;
      deliveries[key] = (deliveries[key] ?? 0) + 1;
      if (receivedAt) {
        latency(ingestionDelay, event.event_type, receivedAt.getTime() - Date.parse(event.occurred_at));
      }
    },
    inserted(rows) {
      const now = Date.now();
      for (const row of rows) {
        latency(exportDelay, row.event_type, now - Date.parse(row.received_at));
      }
    },
    insertFailed() {
      insertErrors++;
    },
  };
}

export async function readAnalyticsMetrics({ metrics, pool, admin, groupId }) {
  const [inbox, offsets] = await Promise.all([
    readInboxBacklog(pool),
    admin.fetchOffsets({ groupId, topics: analyticsTopics }),
  ]);
  const partitions = await Promise.all(offsets.map(async ({ topic, partitions: commits }) => {
    const ends = await admin.fetchTopicOffsets(topic);
    return ends.map(({ partition, high, low }) => {
      const committed = commits.find(commit => commit.partition === partition)?.offset;
      const next = !committed || committed === '-1' ? BigInt(low) : BigInt(committed);
      const waiting = metrics.unread.get(`${topic}/${partition}`);
      const unreadAge = waiting && BigInt(waiting.offset) >= next ? Date.now() - waiting.timestamp : null;
      return {
        topic,
        partition,
        lag: Number(BigInt(high) - next),
        unreadAgeMs: unreadAge,
        offsetExpired: next < BigInt(low),
      };
    });
  }));
  return {
    inbox,
    partitions: partitions.flat(),
    deliveries: metrics.deliveries,
    occurrenceToReceipt: metrics.ingestionDelay,
    receiptToInsert: metrics.exportDelay,
    insertErrors: metrics.insertErrors,
  };
}
