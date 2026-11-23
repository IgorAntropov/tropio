import { warn } from 'node:console';
import { setTimeout } from 'node:timers';
import { decodeDomainRecord } from './decode.mjs';
import { receiveAnalyticsRecord } from './inbox.mjs';
import { analyticsTopics } from './metrics.mjs';

export { decodeDomainRecord } from './decode.mjs';
export {
  cleanAnalyticsHistory,
  exportAnalyticsBatch,
  receiveAnalyticsRecord,
} from './inbox.mjs';
export {
  createAnalyticsMetrics,
  readAnalyticsMetrics,
} from './metrics.mjs';

export async function startAnalyticsConsumer({ consumer, pool, groupId, decode = decodeDomainRecord, metrics }) {
  await consumer.connect();
  await consumer.subscribe({ topics: analyticsTopics, fromBeginning: true });
  await consumer.run({
    autoCommit: false,
    eachBatchAutoResolve: false,
    partitionsConsumedConcurrently: 4,
    eachBatch: async ({ batch, heartbeat, isRunning, isStale, pause, resolveOffset }) => {
      const { topic, partition } = batch;
      const stream = `${topic}/${partition}`;
      for (const { key, value, offset, timestamp } of batch.messages) {
        if (!isRunning() || isStale()) {
          return;
        }
        metrics?.unread.set(stream, { offset, timestamp: Number(timestamp) });
        const record = {
          topic,
          partition,
          offset,
          groupId,
          key,
          value,
        };
        try {
          const status = await receiveAnalyticsRecord(pool, record, decode, metrics);
          if (!isRunning() || isStale()) {
            return;
          }
          if (status === 'unsupported_version') {
            pause();
            consumer.seek({ topic, partition, offset });
            warn('Analytics partition paused for unsupported event version', { topic, partition, offset });
            return;
          }
          await consumer.commitOffsets([{ topic, partition, offset: String(BigInt(offset) + 1n) }]);
          resolveOffset(offset);
          metrics?.unread.delete(stream);
        }
        catch {
          if (!isRunning() || isStale()) {
            return;
          }
          const resume = pause();
          consumer.seek({ topic, partition, offset });
          warn('Analytics partition awaits durable processing', { topic, partition, offset });
          setTimeout(() => {
            if (isRunning()) {
              resume();
            }
          }, 2000).unref();
          return;
        }
        await heartbeat();
      }
    },
  });
}
