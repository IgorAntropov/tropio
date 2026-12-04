import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  expect,
  it,
  vi,
} from 'vitest';
import {
  completionConsumerGroup,
  completionTopic,
  runSocialCompletionConsumer,
  SocialCompletionConsumerBlocked,
} from './social-completion-worker.mjs';

import {
  createSocialCompletionStore,
} from './social-completion-store.mjs';

vi.mock(import('node:timers/promises'), async (importOriginal) => {
  const timers = await importOriginal();
  return { ...timers, setTimeout: vi.fn(timers.setTimeout) };
});

const event = {
  event_id: '00000000-0000-4000-8000-000000000101',
  event_type: 'trip.completion.revoked',
  event_version: 1,
  occurred_at: '2026-12-01T10:00:00.001Z',
  producer: 'travel',
  aggregate_id: '00000000-0000-4000-8000-000000000001',
  aggregate_version: 2,
  correlation_id: '00000000-0000-4000-8000-000000000201',
  payload: {
    trip_id: '00000000-0000-4000-8000-000000000002',
    participant_id: '00000000-0000-4000-8000-000000000003',
    organizer_id: '00000000-0000-4000-8000-000000000004',
  },
};

const { organizer_id: organizationId, ...participants } = event.payload;
const organizationEvent = {
  ...event,
  event_version: 2,
  payload: { ...participants, organization_id: organizationId },
};

const row = {
  completion_id: event.aggregate_id,
  ...event.payload,
  fact_version: 2,
  status: 'revoked',
  confirmed_at: '2026-12-01T09:30:00.000123Z',
  source_scope: 'unknown',
  source_publication_id: null,
};

const partitions = [
  { partition: 0, low: '1', high: '8' },
  { partition: 1, low: '2', high: '12' },
  { partition: 2, low: '4', high: '19' },
];

function setup(projection) {
  const stop = new globalThis.AbortController();
  const lease = new EventEmitter();
  lease.query = vi.fn().mockResolvedValue({ rows: [{ acquired: true }] });
  lease.release = vi.fn();
  const pool = { connect: vi.fn().mockResolvedValue(lease) };
  const source = {
    page: vi.fn().mockResolvedValueOnce([row]).mockResolvedValue([]),
    find: vi.fn().mockResolvedValue(row),
  };
  const store = {
    firstConflict: vi.fn().mockResolvedValue(undefined),
    applySnapshot: vi.fn().mockResolvedValue(undefined),
    applyEvent: vi.fn().mockResolvedValue(undefined),
    recordConflict: vi.fn().mockResolvedValue(undefined),
  };
  const admin = {
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    fetchTopicOffsets: vi.fn().mockResolvedValue(partitions),
    fetchOffsets: vi.fn().mockResolvedValue([{
      topic: completionTopic,
      partitions: [
        { partition: 0, offset: '3' },
        { partition: 1, offset: '-1' },
        { partition: 2, offset: '2' },
      ],
    }]),
    setOffsets: vi.fn().mockResolvedValue(undefined),
  };
  const ready = Promise.withResolvers();
  const listeners = new EventEmitter();
  const emit = (event, payload) => listeners.emit(event, { payload });
  let handler;
  const consumer = {
    events: { CRASH: 'crash', GROUP_JOIN: 'groupJoin' },
    on: vi.fn((event, listener) => {
      listeners.on(event, listener);
      return () => listeners.off(event, listener);
    }),
    connect: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn().mockResolvedValue(undefined),
    commitOffsets: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn(),
    seek: vi.fn(),
    resume: vi.fn(() => ready.resolve(handler)),
    run: vi.fn(async ({ eachBatch }) => {
      handler = eachBatch;
      emit('groupJoin', { memberAssignment: { [completionTopic]: [0, 1, 2] } });
    }),
  };
  const run = () => runSocialCompletionConsumer({
    consumer,
    admin,
    pool,
    source,
    store: projection ?? store,
    signal: stop.signal,
  });
  return {
    stop,
    lease,
    source,
    store,
    admin,
    consumer,
    ready: ready.promise,
    emit,
    listeners,
    run,
  };
}

function message(options = {}) {
  return {
    key: Buffer.from(event.aggregate_id),
    value: Buffer.from(JSON.stringify(event)),
    offset: '3',
    ...options,
  };
}

function batch(...messages) {
  return {
    batch: { topic: completionTopic, partition: 0, messages },
    heartbeat: vi.fn().mockResolvedValue(undefined),
    isRunning: () => true,
    isStale: () => false,
    resolveOffset: vi.fn(),
  };
}

it('captures Kafka positions before the snapshot and commits only after applying a durable event', async () => {
  const {
    run,
    ready,
    stop,
    lease,
    source,
    store,
    admin,
    consumer,
    listeners,
  } = setup();
  const handling = run();
  const eachBatch = await ready;
  expect(admin.fetchTopicOffsets.mock.invocationCallOrder[0]).toBeLessThan(source.page.mock.invocationCallOrder[0]);
  expect(admin.fetchOffsets).toHaveBeenCalledWith({ groupId: completionConsumerGroup, topics: [completionTopic] });
  expect(store.applySnapshot).toHaveBeenCalledWith(row);
  const checkpoints = [
    { topic: completionTopic, partition: 0, offset: '3' },
    { topic: completionTopic, partition: 1, offset: '12' },
    { topic: completionTopic, partition: 2, offset: '19' },
  ];
  expect(admin.setOffsets).not.toHaveBeenCalled();
  expect(consumer.pause).toHaveBeenCalledWith([{ topic: completionTopic }]);
  expect(consumer.seek.mock.calls).toEqual(checkpoints.map(position => [position]));
  expect(consumer.commitOffsets).toHaveBeenCalledWith(checkpoints);
  expect(store.applySnapshot.mock.invocationCallOrder[0]).toBeLessThan(consumer.connect.mock.invocationCallOrder[0]);
  expect(consumer.pause.mock.invocationCallOrder[0]).toBeLessThan(consumer.seek.mock.invocationCallOrder[0]);
  expect(consumer.seek.mock.invocationCallOrder[2]).toBeLessThan(consumer.commitOffsets.mock.invocationCallOrder[0]);
  expect(consumer.commitOffsets.mock.invocationCallOrder[0]).toBeLessThan(consumer.resume.mock.invocationCallOrder[0]);

  const record = message();
  const work = batch(record);
  await eachBatch(work);
  expect(source.find).toHaveBeenCalledWith(event.aggregate_id);
  expect(store.applyEvent).toHaveBeenCalledWith(event, createHash('sha256').update(record.value).digest('hex'), row);
  expect(consumer.commitOffsets).toHaveBeenCalledWith([{ topic: completionTopic, partition: 0, offset: '4' }]);
  expect(store.applyEvent.mock.invocationCallOrder[0]).toBeLessThan(consumer.commitOffsets.mock.invocationCallOrder[1]);
  expect(work.resolveOffset).toHaveBeenCalledWith('3');

  stop.abort();
  await handling;
  expect(listeners.eventNames()).toEqual([]);
  expect(consumer.disconnect).toHaveBeenCalledOnce();
  expect(admin.disconnect).toHaveBeenCalledOnce();
  expect(lease.release).toHaveBeenCalledWith(true);
});

it('does not set offsets when the saved window expires during the snapshot', async () => {
  const { run, admin, consumer } = setup();
  admin.fetchTopicOffsets.mockResolvedValueOnce(partitions).mockResolvedValueOnce([
    { partition: 0, low: '4', high: '8' },
    ...partitions.slice(1),
  ]);
  await expect(run()).rejects.toThrow('offset window');
  expect(consumer.commitOffsets).not.toHaveBeenCalled();
  expect(consumer.connect).not.toHaveBeenCalled();
});

it('ignores a batch until its initial positions are durably installed', async () => {
  const { run, ready, stop, store, consumer } = setup();
  const committing = Promise.withResolvers();
  const committed = Promise.withResolvers();
  consumer.commitOffsets.mockImplementationOnce(async () => {
    committing.resolve();
    await committed.promise;
  });
  const handling = run();
  await committing.promise;
  const work = batch(message());
  await consumer.run.mock.calls[0][0].eachBatch(work);
  expect(store.applyEvent).not.toHaveBeenCalled();
  expect(work.resolveOffset).not.toHaveBeenCalled();
  expect(consumer.resume).not.toHaveBeenCalled();
  committed.resolve();
  await ready;
  stop.abort();
  await handling;
});

it('disconnects without installing positions if stopped during group join', async () => {
  const { run, stop, store, consumer, emit, listeners } = setup();
  const joining = Promise.withResolvers();
  const joined = Promise.withResolvers();
  consumer.run.mockImplementation(async () => {
    joining.resolve();
    await joined.promise;
    emit('groupJoin', { memberAssignment: { [completionTopic]: [0, 1, 2] } });
  });
  const handling = run();
  await joining.promise;
  stop.abort();
  joined.resolve();
  await handling;
  expect(consumer.pause).toHaveBeenCalledOnce();
  expect(consumer.seek).not.toHaveBeenCalled();
  expect(consumer.commitOffsets).not.toHaveBeenCalled();
  expect(consumer.resume).not.toHaveBeenCalled();
  expect(store.applyEvent).not.toHaveBeenCalled();
  expect(consumer.disconnect).toHaveBeenCalledOnce();
  expect(listeners.eventNames()).toEqual([]);
});

it('releases the lease when the managing Kafka consumer crashes during join', async () => {
  const { run, lease, consumer, emit, listeners } = setup();
  const failure = new Error('Kafka join failed');
  consumer.run.mockImplementation(async () => emit('crash', { error: failure }));
  await expect(run()).rejects.toBe(failure);
  expect(consumer.commitOffsets).not.toHaveBeenCalled();
  expect(consumer.resume).not.toHaveBeenCalled();
  expect(consumer.disconnect).toHaveBeenCalledOnce();
  expect(listeners.eventNames()).toEqual([]);
  expect(lease.release).toHaveBeenCalledWith(true);
});

it('requests a fresh snapshot after a silent broker offset reset', async () => {
  const { run, ready, store, consumer } = setup();
  const handling = expect(run()).rejects.toThrow('offset gap');
  const eachBatch = await ready;
  await eachBatch(batch(message({ offset: '7' })));
  await handling;
  expect(store.recordConflict).not.toHaveBeenCalled();
  expect(store.applyEvent).not.toHaveBeenCalled();
  expect(consumer.commitOffsets).toHaveBeenCalledOnce();
});

it('requests a fresh snapshot after retention even when Kafka delivers no batches', async () => {
  const { run, admin, consumer } = setup();
  vi.mocked(sleep).mockResolvedValueOnce(undefined);
  admin.fetchTopicOffsets.mockResolvedValueOnce(partitions).mockResolvedValueOnce(partitions).mockResolvedValueOnce([
    { partition: 0, low: '8', high: '8' },
    ...partitions.slice(1),
  ]);
  await expect(run()).rejects.toThrow('offset window');
  expect(consumer.commitOffsets).toHaveBeenCalledOnce();
});

it('requests a fresh snapshot if Kafka rejoins the group', async () => {
  const { run, ready, store, consumer, emit } = setup();
  const handling = expect(run()).rejects.toThrow('group assignment changed');
  const eachBatch = await ready;
  emit('groupJoin', { memberAssignment: { [completionTopic]: [0, 1, 2] } });
  await eachBatch(batch(message()));
  await handling;
  expect(consumer.pause).toHaveBeenCalledTimes(2);
  expect(consumer.resume).toHaveBeenCalledOnce();
  expect(consumer.commitOffsets).toHaveBeenCalledOnce();
  expect(store.applyEvent).not.toHaveBeenCalled();
});

it('records malformed bytes without advancing the offset and blocks a later startup', async () => {
  const { run, ready, store, consumer } = setup();
  const handling = expect(run()).rejects.toBeInstanceOf(SocialCompletionConsumerBlocked);
  const eachBatch = await ready;
  const work = batch(message({ value: Buffer.from([0xff]) }));
  await eachBatch(work);
  await handling;
  expect(store.recordConflict).toHaveBeenCalledWith({ partition: 0, offset: '3', reason: 'invalid_json' });
  expect(store.applyEvent).not.toHaveBeenCalled();
  expect(consumer.commitOffsets).toHaveBeenCalledOnce();
  expect(work.resolveOffset).not.toHaveBeenCalled();

  const next = setup();
  next.store.firstConflict.mockResolvedValue({ partition: 0, message_offset: '3', reason: 'invalid_json' });
  await expect(next.run()).rejects.toBeInstanceOf(SocialCompletionConsumerBlocked);
  expect(next.consumer.commitOffsets).not.toHaveBeenCalled();
  expect(next.source.page).not.toHaveBeenCalled();
});

it('does not advance an offset if leadership is lost while writing Social', async () => {
  const { run, ready, lease, store, consumer } = setup();
  const applying = Promise.withResolvers();
  const written = Promise.withResolvers();
  store.applyEvent.mockImplementation(async () => {
    applying.resolve();
    await written.promise;
  });
  const handling = expect(run()).rejects.toThrow('lease lost');
  const eachBatch = await ready;
  const finished = eachBatch(batch(message()));
  await applying.promise;
  lease.emit('error', new Error('socket lost'));
  lease.emit('error', new Error('connection terminated'));
  lease.emit('end');
  written.resolve();
  await finished;
  await handling;
  expect(consumer.commitOffsets).toHaveBeenCalledOnce();
});

it.each([
  [undefined, 'source_missing'],
  [{ ...row, fact_version: 1 }, 'source_version_mismatch'],
])('blocks an event when Travel cannot substantiate it (%#)', async (fact, reason) => {
  const { run, ready, source, store, consumer } = setup();
  source.find.mockResolvedValue(fact);
  const handling = expect(run()).rejects.toMatchObject({ name: 'SocialCompletionConsumerBlocked', reason });
  const eachBatch = await ready;
  await eachBatch(batch(message()));
  await handling;
  expect(store.recordConflict).toHaveBeenCalledWith({ partition: 0, offset: '3', reason });
  expect(store.applyEvent).not.toHaveBeenCalled();
  expect(consumer.commitOffsets).toHaveBeenCalledOnce();
});

it('keeps the offset for recovery if reading Travel fails', async () => {
  const { run, ready, source, store, consumer } = setup();
  const unavailable = new Error('Travel source unavailable');
  source.find.mockRejectedValue(unavailable);
  const handling = expect(run()).rejects.toBe(unavailable);
  const eachBatch = await ready;
  await eachBatch(batch(message()));
  await handling;
  expect(store.recordConflict).not.toHaveBeenCalled();
  expect(store.applyEvent).not.toHaveBeenCalled();
  expect(consumer.commitOffsets).toHaveBeenCalledOnce();
});

it('blocks immutable metadata that disagrees with Travel', async () => {
  const { run, ready, source, store, consumer } = setup();
  source.find.mockResolvedValue({ ...row, organizer_id: row.participant_id });
  const handling = expect(run()).rejects.toBeInstanceOf(SocialCompletionConsumerBlocked);
  const eachBatch = await ready;
  await eachBatch(batch(message()));
  await handling;
  expect(store.recordConflict).toHaveBeenCalledWith({ partition: 0, offset: '3', reason: 'source_mismatch' });
  expect(store.applyEvent).not.toHaveBeenCalled();
  expect(consumer.commitOffsets).toHaveBeenCalledOnce();
});

it('stores a revoked organization fact when its first delivered event is a late confirmation', async () => {
  const client = Object.assign(new EventEmitter(), {
    query: vi.fn().mockImplementation(async sql => ({
      rows: sql.includes('COUNT(DISTINCT') ? [{ trip_count: 0, participant_count: 0 }] : [],
      rowCount: sql.includes('INSERT INTO social.trip_completion_inbox') ? 1 : 0,
    })),
    release: vi.fn(),
  });
  const projection = createSocialCompletionStore({ connect: async () => client });
  const { run, ready, source, stop, consumer } = setup(projection);
  const confirmed = {
    ...organizationEvent,
    event_type: 'trip.completion.confirmed',
    aggregate_version: 1,
  };
  source.page.mockReset().mockResolvedValue([]);
  source.find.mockResolvedValue({ ...row, organizer_id: null, organization_id: organizationId });
  const handling = run();
  const outcome = handling.catch(error => error);
  try {
    const eachBatch = await ready;
    await eachBatch(batch(message({ value: Buffer.from(JSON.stringify(confirmed)) })));
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO social.trip_completion_facts'),
      expect.arrayContaining([organizationId, 2]),
    );
    expect(consumer.commitOffsets).toHaveBeenCalledWith([{ topic: completionTopic, partition: 0, offset: '4' }]);
  }
  finally {
    stop.abort();
    expect(await outcome).toBeUndefined();
  }
});

it('blocks a completion whose partition key differs from the fact UUID', async () => {
  const { run, ready, source, store } = setup();
  const handling = expect(run()).rejects.toMatchObject({ reason: 'invalid_key' });
  const eachBatch = await ready;
  await eachBatch(batch(message({ key: Buffer.from(event.payload.trip_id) })));
  await handling;
  expect(source.find).not.toHaveBeenCalled();
  expect(store.applyEvent).not.toHaveBeenCalled();
});

it('blocks an event that changes the organization of its completion fact', async () => {
  const { run, ready, source, store } = setup();
  source.find.mockResolvedValue({ ...row, organizer_id: null, organization_id: row.participant_id });
  const handling = expect(run()).rejects.toMatchObject({ reason: 'source_mismatch' });
  const eachBatch = await ready;
  await eachBatch(batch(message({ value: Buffer.from(JSON.stringify(organizationEvent)) })));
  await handling;
  expect(store.recordConflict).toHaveBeenCalledWith({ partition: 0, offset: '3', reason: 'source_mismatch' });
  expect(store.applyEvent).not.toHaveBeenCalled();
});

it('rejects a reused event UUID whose recorded fingerprint differs', async () => {
  const client = Object.assign(new EventEmitter(), {
    query: vi.fn().mockImplementation(async (sql) => {
      if (sql.includes('SELECT fingerprint')) {
        return { rows: [{ fingerprint: 'a'.repeat(64) }] };
      }
      if (sql.includes('AS same_identity')) {
        return { rows: [{ fact_version: 2, same_identity: true, same_context: true }] };
      }
      return { rows: [], rowCount: 0 };
    }),
    release: vi.fn(),
  });
  const projection = createSocialCompletionStore({ connect: async () => client });
  await expect(projection.applyEvent(event, 'a'.repeat(64), row)).resolves.toBe('duplicate');
  await expect(projection.applyEvent(event, 'b'.repeat(64), row)).rejects.toMatchObject({ code: 'conflicting_event_id' });
  expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
});

it('applies the newer Travel fact when the same confirmation envelope is delivered again', async () => {
  const fingerprint = 'a'.repeat(64);
  const client = Object.assign(new EventEmitter(), {
    query: vi.fn().mockImplementation(async (sql) => {
      if (sql.includes('SELECT fingerprint')) {
        return { rows: [{ fingerprint }] };
      }
      if (sql.includes('SELECT fact_version')) {
        return { rows: [{ fact_version: 1, same_identity: true, same_context: true }] };
      }
      return { rows: [], rowCount: 0 };
    }),
    release: vi.fn(),
  });
  const projection = createSocialCompletionStore({ connect: async () => client });
  const confirmed = {
    ...organizationEvent,
    event_type: 'trip.completion.confirmed',
    aggregate_version: 1,
  };
  const revokedFact = { ...row, organizer_id: null, organization_id: organizationId };
  await expect(projection.applyEvent(confirmed, fingerprint, revokedFact)).resolves.toBe('applied');
  expect(client.query).toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO social.trip_completion_facts'),
    expect.arrayContaining([organizationId, 2]),
  );
  expect(client.query).toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO social.organization_achievement_outbox_events'),
    [organizationId, [1, 10, 50, 100], [10, 50, 200, 1000]],
  );
  expect(client.query).toHaveBeenLastCalledWith('COMMIT');
});
