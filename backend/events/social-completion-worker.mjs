import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { TextDecoder } from 'node:util';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { CompletionProjectionConflict } from './social-completion-store.mjs';
import schema from './trip-completion.schema.json' with { type: 'json' };

export const completionTopic = 'tropio.travel.completions';
export const completionConsumerGroup = 'tropio.social.completions';

const pageSize = 200;
const validator = new Ajv2020({ strict: true });
addFormats(validator);
const validEvent = validator.compile(schema);
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export class SocialCompletionConsumerBlocked extends Error {
  constructor({ partition, offset, reason }) {
    super('Social completion stream blocked: ' + reason);
    this.name = 'SocialCompletionConsumerBlocked';
    this.partition = partition;
    this.offset = offset;
    this.reason = reason;
  }
}

function decode({ key, value, offset }, partition) {
  const reject = reason => new SocialCompletionConsumerBlocked({ partition, offset, reason });
  if (!Buffer.isBuffer(value) || value.length === 0 || value.length > 65536) {
    throw reject('invalid_size');
  }
  let event;
  try {
    event = JSON.parse(decoder.decode(value));
  }
  catch {
    throw reject('invalid_json');
  }
  if (Number.isSafeInteger(event?.event_version) && event.event_version > 1) {
    throw reject('unsupported_version');
  }
  if (!validEvent(event)) {
    throw reject('invalid_schema');
  }
  if (!Buffer.isBuffer(key) || !key.equals(Buffer.from(event.aggregate_id))) {
    throw reject('invalid_key');
  }
  return event;
}

async function initialOffsets(admin) {
  const window = await admin.fetchTopicOffsets(completionTopic);
  const stored = await admin.fetchOffsets({ groupId: completionConsumerGroup, topics: [completionTopic] });
  const checkpoints = new Map(stored.find(entry => entry.topic === completionTopic)?.partitions
    .map(({ partition, offset }) => [partition, BigInt(offset)]));
  return new Map(window.map(({ partition, high, low }) => {
    const offset = checkpoints.get(partition);
    return [partition, offset !== undefined && offset >= BigInt(low) && offset <= BigInt(high) ? offset : BigInt(high)];
  }));
}

async function verifyOffsetWindow(admin, offsets) {
  const observed = new Map(offsets);
  const window = await admin.fetchTopicOffsets(completionTopic);
  if (!window.length || window.length !== offsets.size || window.some(({ partition, low, high }) => {
    const offset = offsets.get(partition);
    return offset === undefined || offset < BigInt(low) || observed.get(partition) > BigInt(high);
  })) {
    throw new Error('Social completion offset window changed; reload snapshot');
  }
}

async function loadSnapshot(source, store, signal) {
  let after = null;
  for (;;) {
    signal.throwIfAborted();
    const rows = await source.page(after, pageSize);
    for (const row of rows) {
      signal.throwIfAborted();
      await store.applySnapshot(row);
    }
    if (rows.length < pageSize) {
      return;
    }
    after = rows.at(-1).completion_id;
  }
}

async function monitorOffsets(admin, offsets, signal) {
  for (;;) {
    await sleep(30_000, undefined, { signal, ref: false });
    await verifyOffsetWindow(admin, offsets);
  }
}

async function applyRecord({ source, store, partition, message, active }) {
  const event = decode(message, partition);
  const fact = await source.find(event.aggregate_id);
  if (!active()) {
    return;
  }
  const reject = reason => new SocialCompletionConsumerBlocked({ partition, offset: message.offset, reason });
  if (!fact) {
    throw reject('source_missing');
  }
  if (fact.fact_version < event.aggregate_version) {
    throw reject('source_version_mismatch');
  }
  if (fact.completion_id !== event.aggregate_id
    || fact.trip_id !== event.payload.trip_id
    || fact.participant_id !== event.payload.participant_id
    || fact.organizer_id !== event.payload.organizer_id) {
    throw reject('source_mismatch');
  }
  try {
    await store.applyEvent(event, createHash('sha256').update(message.value).digest('hex'), fact);
  }
  catch (error) {
    if (error instanceof CompletionProjectionConflict) {
      throw reject(error.code);
    }
    throw error;
  }
}

function consumeBatches({ consumer, source, store, offsets, lifetime }) {
  return async ({ batch, heartbeat, isRunning, isStale, resolveOffset }) => {
    const active = () => !lifetime.signal.aborted && isRunning() && !isStale();
    const { topic, partition, messages } = batch;
    try {
      for (const message of messages) {
        if (!active()) {
          return;
        }
        const offset = BigInt(message.offset);
        if (topic !== completionTopic || offsets.get(partition) !== offset) {
          throw new Error('Social completion offset gap; reload snapshot');
        }
        await applyRecord({
          source,
          store,
          partition,
          message,
          active,
        });
        if (!active()) {
          return;
        }
        const nextOffset = offset + 1n;
        await consumer.commitOffsets([{ topic, partition, offset: String(nextOffset) }]);
        offsets.set(partition, nextOffset);
        resolveOffset(message.offset);
        await heartbeat();
      }
    }
    catch (error) {
      if (error instanceof SocialCompletionConsumerBlocked) {
        try {
          const { partition, offset, reason } = error;
          await store.recordConflict({ partition, offset, reason });
        }
        catch (diagnosticError) {
          lifetime.abort(diagnosticError);
          return;
        }
      }
      lifetime.abort(error);
    }
  };
}

export async function runSocialCompletionConsumer({ consumer, admin, pool, source, store, signal }) {
  if (signal.aborted) {
    return;
  }
  const lifetime = new globalThis.AbortController();
  const stopped = new Promise((resolve) => {
    lifetime.signal.addEventListener('abort', resolve, { once: true });
  });
  const stop = () => lifetime.abort();
  const loseLease = () => lifetime.abort(new Error('Social completion lease lost'));
  signal.addEventListener('abort', stop, { once: true });
  let lease;
  let removeCrashListener;
  let removeJoinListener;
  let monitor;
  try {
    lease = await pool.connect();
    lease.on('error', loseLease);
    lease.once('end', loseLease);
    lifetime.signal.throwIfAborted();
    const { rows: [{ acquired }] } = await lease.query(
      'SELECT pg_try_advisory_lock(hashtextextended(\'social.trip_completion_consumer\', 0)) AS acquired',
    );
    if (!acquired) {
      throw new Error('Social completion consumer already active');
    }
    lifetime.signal.throwIfAborted();
    const conflict = await store.firstConflict();
    if (conflict) {
      throw new SocialCompletionConsumerBlocked({ partition: conflict.partition, offset: conflict.message_offset, reason: conflict.reason });
    }
    lifetime.signal.throwIfAborted();
    await admin.connect();
    const offsets = await initialOffsets(admin);
    await loadSnapshot(source, store, lifetime.signal);
    await verifyOffsetWindow(admin, offsets);
    lifetime.signal.throwIfAborted();

    const subscription = [{ topic: completionTopic }];
    const positions = [...offsets].map(([partition, offset]) => ({ topic: completionTopic, partition, offset: String(offset) }));
    let joined = false;
    let bootstrapped = false;
    removeJoinListener = consumer.on(consumer.events.GROUP_JOIN, ({ payload }) => {
      try {
        consumer.pause(subscription);
        lifetime.signal.throwIfAborted();
        const partitions = payload.memberAssignment[completionTopic];
        if (joined || partitions?.length !== offsets.size || partitions.some(partition => !offsets.has(partition))) {
          throw new Error('Social completion group assignment changed; reload snapshot');
        }
        for (const position of positions) {
          consumer.seek(position);
        }
        joined = true;
      }
      catch (error) {
        lifetime.abort(error);
      }
    });
    removeCrashListener = consumer.on(consumer.events.CRASH, ({ payload }) => lifetime.abort(payload.error));
    await consumer.connect();
    lifetime.signal.throwIfAborted();
    await consumer.subscribe({ topics: [completionTopic], fromBeginning: true });
    lifetime.signal.throwIfAborted();
    const eachBatch = consumeBatches({
      consumer,
      source,
      store,
      offsets,
      lifetime,
    });
    await consumer.run({
      autoCommit: false,
      eachBatchAutoResolve: false,
      eachBatch: async (batch) => {
        if (bootstrapped) {
          await eachBatch(batch);
        }
      },
    });
    lifetime.signal.throwIfAborted();
    if (!joined) {
      throw new Error('Social completion consumer did not join the group');
    }
    await consumer.commitOffsets(positions);
    lifetime.signal.throwIfAborted();
    bootstrapped = true;
    consumer.resume(subscription);
    monitor = monitorOffsets(admin, offsets, lifetime.signal).catch((error) => {
      if (!lifetime.signal.aborted) {
        lifetime.abort(error);
      }
    });
    await stopped;
    lifetime.signal.throwIfAborted();
  }
  catch (error) {
    if (!signal.aborted) {
      throw error;
    }
  }
  finally {
    signal.removeEventListener('abort', stop);
    lifetime.abort();
    removeCrashListener?.();
    removeJoinListener?.();
    await Promise.allSettled([consumer.disconnect(), admin.disconnect(), monitor]);
    if (lease) {
      lease.off('error', loseLease);
      lease.off('end', loseLease);
      lease.release(true);
    }
  }
}
