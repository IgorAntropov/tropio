import { randomUUID } from 'node:crypto';
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { CommerceDatabase } from '../src/commerce/commerce-database.js';
import { DepartureOrders } from '../src/commerce/departure-orders.js';
import { BffProblem } from '../src/http/bff-problem.js';
import { requireSession } from '../src/identity/identity-session.js';
import { IdentityService } from '../src/identity/identity.service.js';
import {
  actor,
  owner,
  server,
  visitor,
} from './geo-http-fixture.js';
import type { Actor } from './geo-http-fixture.js';

const initialTime = '2027-06-05T10:00:00.000Z';
const reserveUntil = '2027-06-05T10:15:00.000Z';
const salesEnd = '2027-06-05T11:00:00.000Z';
const composeSqlPath = '../migrations/compose-sql.mjs';
const fixtureUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

function buyerSession(account: Actor) {
  const identity = server.app.get(IdentityService);
  const token = requireSession({ headers: { cookie: account.cookie } });
  return {
    userId: account.id,
    confirmSession: async () => {
      if (await identity.authenticate(token) !== account.id) {
        throw new BffProblem('SESSION_REQUIRED');
      }
    },
  };
}

function acceptedOrder(result: Awaited<ReturnType<DepartureOrders['create']>>) {
  if ('code' in result) {
    throw new Error(`Unexpected Commerce rejection: ${result.code}`);
  }
  return result;
}

export function registerCommerceOrderScenarios(createOrganization: () => Promise<string>) {
  describe('COM-02 one-seat departure orders', () => {
    let database: CommerceDatabase;
    let organizationId: string;
    let orders: DepartureOrders;
    let currentTime: string;

    beforeAll(async () => {
      database = server.app.get(CommerceDatabase);
      organizationId = await createOrganization();
    });

    beforeEach(() => {
      currentTime = initialTime;
      orders = new DepartureOrders(database, async () => currentTime);
    });

    async function offer(salesUntil = salesEnd, salesFrom = initialTime) {
      const id = randomUUID();
      const tripId = randomUUID();
      const revision = randomUUID();
      await database.transaction(client => client.query(
        `INSERT INTO commerce.departure_inventory
            (id, organization_id, trip_id, offer_revision_id, capacity, price_minor, currency, sales_from, sales_until, active)
         VALUES ($1, $2, $3, $4, 1, 890000, 'RUB', $5, $6, true)`,
        [id, organizationId, tripId, revision, salesFrom, salesUntil],
      ));
      return { id, tripId, body: { offer_revision_id: revision, quantity: 1 } };
    }

    async function storedOrders(inventoryId: string) {
      return database.transaction(async (client) => {
        const { rows } = await client.query<{ order_state: string; reserve_state: string; buyer_user_id: string }>(
          `SELECT o.state AS order_state, r.state AS reserve_state, o.buyer_user_id
           FROM commerce.departure_orders o JOIN commerce.seat_reservations r ON r.id = o.reservation_id
           WHERE o.inventory_id = $1 ORDER BY o.created_at, o.id`,
          [inventoryId],
        );
        return rows;
      });
    }

    async function replaceOfferFixture(inventoryId: string, revision: string) {
      const { rows: [current] } = await database.transaction(client => client.query<{ name: string }>(
        'SELECT current_database() AS name',
      ));
      if (!current || !/^tropio_commerce_test_[0-9a-f]{16}$/u.test(current.name)
        || !fixtureUuid.test(inventoryId) || !fixtureUuid.test(revision)) {
        throw new Error('Offer fixture setup requires the temporary Commerce test database and valid UUIDs');
      }
      const { composeSql } = await import(composeSqlPath) as {
        composeSql(sql: string, options: { database: string; transaction: boolean }): string;
      };
      composeSql(
        `UPDATE commerce.departure_inventory SET offer_revision_id = '${revision}', price_minor = 910000 WHERE id = '${inventoryId}';`,
        { database: current.name, transaction: true },
      );
    }

    async function expectBlockedBy(pid: number, waiters: number) {
      await expect.poll(() => database.transaction(async (client) => {
        const { rows: [lock] } = await client.query<{ waiting: number }>(
          `WITH RECURSIVE blocked(pid) AS (
             SELECT $1::integer
             UNION
             SELECT activity.pid FROM pg_stat_activity activity JOIN blocked
               ON blocked.pid = ANY(pg_blocking_pids(activity.pid))
             WHERE activity.datname = current_database()
           )
           SELECT count(*)::int - 1 AS waiting FROM blocked`,
          [pid],
        );
        return lock?.waiting;
      }), { timeout: 2_500, interval: 25 }).toBe(waiters);
    }

    async function afterWaitingForStock<Result>(
      inventoryId: string,
      operation: () => Promise<Result>,
      options: { waiters?: number; beforeRelease?: () => Promise<void> | void } = {},
    ): Promise<Result> {
      let outcome: Promise<[PromiseSettledResult<Result>]> | undefined;
      try {
        await database.transaction(async (client) => {
          const { rows: [blocker] } = await client.query<{ pid: number }>(
            'SELECT pg_backend_pid() AS pid FROM commerce.departure_inventory WHERE id = $1 FOR UPDATE',
            [inventoryId],
          );
          expect(blocker?.pid).toBeTypeOf('number');
          outcome = Promise.allSettled([operation()] as const);
          await expectBlockedBy(blocker!.pid, options.waiters ?? 1);
          await options.beforeRelease?.();
        });
        const [result] = await outcome!;
        if (result.status === 'fulfilled') {
          return result.value;
        }
        if (result.reason instanceof Error) {
          throw result.reason;
        }
        throw new Error('Commerce checkout failed', { cause: result.reason });
      }
      finally {
        await outcome;
      }
    }

    it('reserves the last seat once', async () => {
      const { id, tripId, body } = await offer();
      const accounts = [owner, visitor];
      const keys = [randomUUID(), randomUUID()];
      const results = await afterWaitingForStock(id, () => Promise.allSettled(accounts.map((account, index) =>
        orders.create(buyerSession(account), tripId, keys[index]!, body))), { waiters: 2 });
      expect(results.every(result => result.status === 'fulfilled')).toBe(true);
      const replies = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
      const winnerIndex = replies.findIndex(result => !('code' in result));
      expect(winnerIndex).toBeGreaterThanOrEqual(0);
      const winner = acceptedOrder(replies[winnerIndex]!);
      expect(replies[1 - winnerIndex]).toEqual({ code: 'SOLD_OUT' });
      expect(winner).toMatchObject({
        trip_id: tripId,
        offer_revision_id: body.offer_revision_id,
        quantity: 1,
        amount_minor: 890000,
        currency: 'RUB',
        status: 'awaiting_payment',
        expires_at: reserveUntil,
      });
      expect(await orders.create(buyerSession(accounts[winnerIndex]!), tripId, keys[winnerIndex]!, body)).toEqual(winner);
      expect(await storedOrders(id)).toEqual([{
        order_state: 'awaiting_payment',
        reserve_state: 'held',
        buyer_user_id: accounts[winnerIndex]!.id,
      }]);
    });

    it('uses the PostgreSQL clock and the fifteen-minute hold from the registered service', async () => {
      const { rows: [window] } = await database.transaction(client => client.query<{
        sales_from: Date;
        sales_until: Date;
      }>(`SELECT clock_timestamp() - interval '1 minute' AS sales_from,
                clock_timestamp() + interval '30 minutes' AS sales_until`));
      const { tripId, body } = await offer(window!.sales_until.toISOString(), window!.sales_from.toISOString());
      const service = server.app.get(DepartureOrders);
      const buyer = buyerSession(owner);
      const order = acceptedOrder(await service.create(buyer, tripId, randomUUID(), body));

      const { rows: [hold] } = await database.transaction(client => client.query<{ seconds: number; in_window: boolean }>(
        `SELECT extract(epoch FROM expires_at - created_at)::int AS seconds,
           created_at BETWEEN $2 AND clock_timestamp() AS in_window
         FROM commerce.seat_reservations WHERE id = $1`,
        [order.reservation_id, window!.sales_from],
      ));
      expect(hold).toEqual({ seconds: 900, in_window: true });
      expect(await service.read(buyer, order.id)).toEqual(order);
    });

    it('replays the same key across concurrent calls, offer changes and closed sales', async () => {
      const { id, tripId, body } = await offer();
      const buyer = buyerSession(owner);
      const key = randomUUID();
      const [created, repeated] = await Promise.all([
        orders.create(buyer, tripId, key, body),
        orders.create(buyer, tripId, key, { quantity: 1, offer_revision_id: body.offer_revision_id }),
      ]);
      const original = acceptedOrder(created);
      expect(repeated).toEqual(original);
      const currentVersion = randomUUID();
      await expect(database.transaction(client => client.query(
        'UPDATE commerce.departure_inventory SET price_minor = 910000 WHERE id = $1', [id],
      ))).rejects.toMatchObject({ code: '42501' });
      await replaceOfferFixture(id, currentVersion);
      expect(await orders.create(buyer, tripId, key, body)).toEqual(original);
      await expect(orders.create(buyer, tripId, key, { ...body, quantity: 2 })).rejects.toMatchObject({
        code: 'IDEMPOTENCY_KEY_REUSED',
      });
      expect(await orders.create(buyerSession(visitor), tripId, randomUUID(), body)).toEqual({ code: 'OFFER_VERSION_CHANGED' });
      expect(await orders.read(buyer, original.id)).toMatchObject({ amount_minor: 890000, currency: 'RUB' });

      currentTime = salesEnd;
      expect(await orders.create(buyer, tripId, key, body)).toEqual({ ...original, status: 'expired' });
      expect(await orders.create(buyerSession(visitor), tripId, randomUUID(), {
        ...body,
        offer_revision_id: currentVersion,
      })).toEqual({ code: 'OFFER_UNAVAILABLE' });
      expect(await storedOrders(id)).toHaveLength(1);
    });

    it('rejects invalid quantities and client amounts without creating a reservation', async () => {
      const { id, tripId, body } = await offer();
      const buyer = buyerSession(owner);
      for (const quantity of [0, -1, 1.5, 2, '1', Number.NaN, Number.POSITIVE_INFINITY]) {
        await expect(orders.create(buyer, tripId, randomUUID(), { ...body, quantity })).rejects.toMatchObject({
          code: 'INVALID_REQUEST',
        });
      }
      await expect(orders.create(buyer, tripId, randomUUID(), {
        ...body,
        amount_minor: 1,
        currency: 'USD',
      })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
      const { rows: [counts] } = await database.transaction(client => client.query<{ orders: number; reservations: number; commands: number }>(
        `SELECT
           (SELECT count(*)::int FROM commerce.departure_orders WHERE inventory_id = $1) AS orders,
           (SELECT count(*)::int FROM commerce.seat_reservations WHERE inventory_id = $1) AS reservations,
           (SELECT count(*)::int FROM commerce.departure_order_commands WHERE inventory_id = $1) AS commands`,
        [id],
      ));
      expect(counts).toEqual({ orders: 0, reservations: 0, commands: 0 });
      expect(acceptedOrder(await orders.create(buyer, tripId, randomUUID(), body))).toMatchObject({
        quantity: 1,
        amount_minor: 890000,
        currency: 'RUB',
      });
    });

    it('returns the active order reference for a second key', async () => {
      const { id, tripId, body } = await offer();
      const buyer = buyerSession(owner);
      const active = acceptedOrder(await orders.create(buyer, tripId, randomUUID(), body));
      expect(await orders.create(buyer, tripId, randomUUID(), body)).toEqual({
        code: 'ORDER_ALREADY_PENDING',
        order_id: active.id,
      });
      expect(await storedOrders(id)).toHaveLength(1);
    });

    it('keeps a committed seat unavailable after the original hold expires', async () => {
      const { id, tripId, body } = await offer();
      await database.transaction(client => client.query(
        `INSERT INTO commerce.seat_reservations
           (inventory_id, buyer_user_id, state, created_at, expires_at, closed_at)
         VALUES ($1, $2, 'committed', $3, $4, $3)`,
        [id, owner.id, initialTime, reserveUntil],
      ));
      currentTime = reserveUntil;
      expect(await orders.create(buyerSession(owner), tripId, randomUUID(), body)).toEqual({ code: 'SEAT_ALREADY_COMMITTED' });
      expect(await orders.create(buyerSession(visitor), tripId, randomUUID(), body)).toEqual({ code: 'SOLD_OUT' });
      expect(await storedOrders(id)).toEqual([]);
    });

    it('releases the last seat exactly at the expiry boundary even when checkout waited for its lock', async () => {
      const { id, tripId, body } = await offer();
      const buyer = buyerSession(owner);
      const key = randomUUID();
      const original = acceptedOrder(await orders.create(buyer, tripId, key, body));
      currentTime = '2027-06-05T10:14:59.999Z';
      expect(await orders.read(buyer, original.id)).toMatchObject({ status: 'awaiting_payment' });
      const next = acceptedOrder(await afterWaitingForStock(
        id,
        () => orders.create(buyerSession(visitor), tripId, randomUUID(), body),
        {
          beforeRelease: () => {
            currentTime = reserveUntil;
          },
        },
      ));
      expect(next.id).not.toBe(original.id);
      expect(next.expires_at).toBe('2027-06-05T10:30:00.000Z');
      expect(await orders.read(buyer, original.id)).toEqual({ ...original, status: 'expired' });
      expect(await orders.create(buyer, tripId, key, body)).toEqual({ ...original, status: 'expired' });
      expect(await storedOrders(id)).toEqual([
        { order_state: 'expired', reserve_state: 'expired', buyer_user_id: owner.id },
        { order_state: 'awaiting_payment', reserve_state: 'held', buyer_user_id: visitor.id },
      ]);
    });

    it('allows the same buyer a second attempt after expiry', async () => {
      const { id, tripId, body } = await offer();
      const buyer = buyerSession(owner);
      const first = acceptedOrder(await orders.create(buyer, tripId, randomUUID(), body));
      currentTime = reserveUntil;
      expect(await orders.read(buyer, first.id)).toEqual({ ...first, status: 'expired' });
      const second = acceptedOrder(await orders.create(buyer, tripId, randomUUID(), body));
      expect(second.id).not.toBe(first.id);
      expect(second.reservation_id).not.toBe(first.reservation_id);
      expect(await storedOrders(id)).toEqual([
        { order_state: 'expired', reserve_state: 'expired', buyer_user_id: owner.id },
        { order_state: 'awaiting_payment', reserve_state: 'held', buyer_user_id: owner.id },
      ]);
    });

    it('caps the hold at sales closing and treats cancellation at closing as expiry', async () => {
      const closing = '2027-06-05T10:05:00.000Z';
      const { id, tripId, body } = await offer(closing);
      const buyer = buyerSession(owner);
      const key = randomUUID();
      const original = acceptedOrder(await orders.create(buyer, tripId, key, body));
      expect(original.expires_at).toBe(closing);
      currentTime = closing;
      expect(await orders.cancel(buyer, original.id, randomUUID())).toEqual({ ...original, status: 'expired' });
      expect(await orders.create(buyer, tripId, key, body)).toEqual({ ...original, status: 'expired' });
      expect(await orders.create(buyerSession(visitor), tripId, randomUUID(), body)).toEqual({ code: 'OFFER_UNAVAILABLE' });
      expect(await storedOrders(id)).toEqual([{ order_state: 'expired', reserve_state: 'expired', buyer_user_id: owner.id }]);
    });

    it('cancels once and keeps the outcome after a second buyer reserves the place', async () => {
      const { id, tripId, body } = await offer();
      const buyer = buyerSession(owner);
      const first = acceptedOrder(await orders.create(buyer, tripId, randomUUID(), body));
      currentTime = '2027-06-05T10:01:00.000Z';
      const key = randomUUID();
      const [cancelled, repeated] = await Promise.all([
        orders.cancel(buyer, first.id, key),
        orders.cancel(buyer, first.id, key),
      ]);
      expect(cancelled).toEqual({ ...first, status: 'cancelled' });
      expect(repeated).toEqual(cancelled);
      const second = acceptedOrder(await orders.create(buyerSession(visitor), tripId, randomUUID(), body));
      expect(second.status).toBe('awaiting_payment');
      currentTime = reserveUntil;
      expect(await orders.cancel(buyer, first.id, key)).toEqual(cancelled);
      expect(await storedOrders(id)).toEqual([
        { order_state: 'cancelled', reserve_state: 'released', buyer_user_id: owner.id },
        { order_state: 'awaiting_payment', reserve_state: 'held', buyer_user_id: visitor.id },
      ]);
    });

    it('rejects another buyer and a revoked session on all order operations', async () => {
      const { id, tripId, body } = await offer();
      const account = await actor();
      const buyer = buyerSession(account);
      const other = buyerSession(visitor);
      const key = randomUUID();
      const original = acceptedOrder(await orders.create(buyer, tripId, key, body));
      await expect(orders.read(other, original.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(orders.cancel(other, original.id, randomUUID())).rejects.toMatchObject({ code: 'NOT_FOUND' });
      const token = requireSession({ headers: { cookie: account.cookie } });
      await server.app.get(IdentityService).logout(token);
      await expect(orders.read(buyer, original.id)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
      await expect(orders.cancel(buyer, original.id, randomUUID())).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
      await expect(orders.create(buyer, tripId, key, body)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
      expect(await storedOrders(id)).toEqual([{
        order_state: 'awaiting_payment',
        reserve_state: 'held',
        buyer_user_id: account.id,
      }]);
    });

    it('rechecks the session after waiting for a stock lock', async () => {
      const { id, tripId, body } = await offer();
      const account = await actor();
      const token = requireSession({ headers: { cookie: account.cookie } });
      await expect(afterWaitingForStock(
        id,
        () => orders.create(buyerSession(account), tripId, randomUUID(), body),
        { beforeRelease: () => server.app.get(IdentityService).logout(token) },
      )).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
      expect(await storedOrders(id)).toEqual([]);
      expect(acceptedOrder(await orders.create(buyerSession(owner), tripId, randomUUID(), body))).toMatchObject({
        status: 'awaiting_payment',
      });
    });
  });
}
