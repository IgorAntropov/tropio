import { EventEmitter } from 'node:events';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { createTravelCompletionSnapshot } from './travel-completion-snapshot.mjs';

const completionId = '00000000-0000-4000-8000-000000000001';

function source(rows = []) {
  const client = Object.assign(new EventEmitter(), {
    query: vi.fn().mockResolvedValue({ rows }),
    release: vi.fn(),
  });
  const pool = { connect: vi.fn().mockResolvedValue(client) };
  return { client, pool, snapshot: createTravelCompletionSnapshot(pool) };
}

it('pages the complete history in UUID order in a scoped read-only transaction', async () => {
  const row = {
    completion_id: completionId,
    fact_version: 2,
    status: 'revoked',
    confirmed_at: '2026-12-01T10:00:00.123456Z',
  };
  const { client, snapshot } = source([row]);
  expect(await snapshot.page(completionId, 500)).toEqual([row]);
  expect(client.query).toHaveBeenNthCalledWith(1, 'BEGIN READ ONLY');
  expect(client.query).toHaveBeenNthCalledWith(2, expect.stringContaining('SET LOCAL ROLE tropio_travel_runtime'));
  expect(client.query).toHaveBeenNthCalledWith(3, expect.stringContaining('ORDER BY f.id'), [completionId, 500]);
  expect(client.query).toHaveBeenLastCalledWith('COMMIT');
  expect(client.release).toHaveBeenCalledWith(false);
  expect(client.listenerCount('error')).toBe(0);
});

it('rejects invalid limits before connecting and returns undefined for a missing UUID', async () => {
  const { pool, snapshot } = source();
  for (const limit of [0, 501, 1.5, '2']) {
    await expect(snapshot.page(null, limit)).rejects.toBeInstanceOf(RangeError);
  }
  expect(pool.connect).not.toHaveBeenCalled();
  expect(await snapshot.find(completionId)).toBeUndefined();
});

it('includes the persisted organization owner for a point lookup', async () => {
  const row = {
    completion_id: completionId,
    organizer_id: null,
    organization_id: '00000000-0000-4000-8000-000000000003',
  };
  const { client, snapshot } = source([row]);
  expect(await snapshot.find(completionId)).toEqual(row);
  expect(client.query).toHaveBeenNthCalledWith(3, expect.stringContaining('f.organization_id'), [completionId]);
});

it('rolls back a read failure and discards a connection that cannot roll back', async () => {
  const { client, snapshot } = source();
  const readFailure = new Error('read failed');
  client.query.mockImplementation(async (sql) => {
    if (sql.includes('LEFT JOIN')) {
      throw readFailure;
    }
    if (sql === 'ROLLBACK') {
      throw new Error('rollback failed');
    }
    return { rows: [] };
  });
  await expect(snapshot.find(completionId)).rejects.toBe(readFailure);
  expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
  expect(client.release).toHaveBeenCalledWith(true);
});
