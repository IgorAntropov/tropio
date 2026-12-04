import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { CommerceDatabase } from './commerce-database.js';
import { organizationUuid } from './organization-input.js';

export type OrderClock = (client: PoolClient) => Promise<string>;
type OrderStatus = 'awaiting_payment' | 'expired' | 'cancelled' | 'paid' | 'needs_reconciliation';
type CommandAction = 'create' | 'cancel';
type CommandScope = [inventoryId: string, buyerId: string, action: CommandAction, key: string];

export interface BuyerSession {
  userId: string;
  confirmSession(): Promise<void>;
}

export interface OrderView {
  id: string;
  reservation_id: string;
  trip_id: string;
  publication_id?: string;
  offer_revision_id: string;
  quantity: 1;
  amount_minor: number;
  currency: 'RUB' | 'EUR' | 'USD';
  status: OrderStatus;
  expires_at: string;
}

export type CreateDepartureOrderResult = OrderView
  | { code: 'SOLD_OUT' | 'OFFER_VERSION_CHANGED' | 'OFFER_UNAVAILABLE' | 'SEAT_ALREADY_COMMITTED' }
  | { code: 'ORDER_ALREADY_PENDING'; order_id: string };

const DEPARTURE_ORDER_CLOCK = Symbol('departure order clock');
const holdMinutes = 15;

export async function databaseTime(client: PoolClient) {
  const { rows: [result] } = await client.query<{ now: string }>('SELECT clock_timestamp()::text AS now');
  if (!result) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return result.now;
}

function orderInput(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => key !== 'offer_revision_id' && key !== 'publication_id' && key !== 'quantity')) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const { offer_revision_id, publication_id, quantity } = body as Record<string, unknown>;
  if (typeof quantity !== 'number' || !Number.isFinite(quantity)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    offer_revision_id: organizationUuid(offer_revision_id),
    quantity,
    ...(publication_id === undefined ? {} : { publication_id: organizationUuid(publication_id) }),
  };
}

function fingerprint(input: object | string) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

async function commandOrder(client: PoolClient, command: CommandScope, expected: string) {
  const { rows: [receipt] } = await client.query<{ order_id: string; request_fingerprint: string }>(
    `SELECT order_id, request_fingerprint FROM commerce.departure_order_commands
     WHERE (inventory_id, buyer_user_id, action, idempotency_key) = ($1, $2, $3, $4)`,
    command,
  );
  if (receipt && receipt.request_fingerprint !== expected) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  return receipt?.order_id;
}

async function saveCommand(client: PoolClient, command: CommandScope, inputFingerprint: string, orderId: string) {
  await client.query(
    `INSERT INTO commerce.departure_order_commands
       (inventory_id, buyer_user_id, action, idempotency_key, request_fingerprint, order_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [...command, inputFingerprint, orderId],
  );
}

export async function lockOrderInventory(client: PoolClient, orderId: string, buyerId?: string) {
  const { rows: [inventory] } = await client.query<{ id: string; organization_id: string; trip_id: string; sales_closed: boolean }>(
    `SELECT inventory.id, inventory.organization_id, inventory.trip_id, inventory.sales_closed_at IS NOT NULL AS sales_closed
     FROM commerce.departure_orders o JOIN commerce.departure_inventory inventory ON inventory.id = o.inventory_id
     WHERE o.id = $1 AND ($2::uuid IS NULL OR o.buyer_user_id = $2) FOR UPDATE OF inventory`,
    [orderId, buyerId ?? null],
  );
  return inventory;
}

export async function getOrder(client: PoolClient, buyerId: string, orderId: string, now: string): Promise<OrderView> {
  const { rows: [row] } = await client.query<Omit<OrderView, 'expires_at' | 'publication_id'> & { expires_at: Date; publication_id: string | null }>(
    `SELECT o.id, o.reservation_id, inventory.trip_id, o.publication_id, o.offer_revision_id, o.quantity,
       o.amount_minor::float8 AS amount_minor, o.currency, r.expires_at,
       CASE WHEN o.state = 'awaiting_payment' AND r.state = 'held' AND r.expires_at <= $3::timestamptz
         THEN 'expired' ELSE o.state END AS status
     FROM commerce.departure_orders o JOIN commerce.seat_reservations r ON r.id = o.reservation_id
     JOIN commerce.departure_inventory inventory ON inventory.id = o.inventory_id
     WHERE (o.id, o.buyer_user_id) = ($1, $2)`,
    [orderId, buyerId, now],
  );
  if (!row) {
    throw new BffProblem('NOT_FOUND');
  }
  const { publication_id, expires_at, ...order } = row;
  return { ...order, expires_at: expires_at.toISOString(), ...(publication_id ? { publication_id } : {}) };
}

export async function expireHolds(client: PoolClient, inventoryId: string, now: string) {
  await client.query(
    `WITH expired AS (
       UPDATE commerce.seat_reservations SET state = 'expired', closed_at = expires_at
       WHERE inventory_id = $1 AND state = 'held' AND expires_at <= $2::timestamptz
       RETURNING id, closed_at
     )
     UPDATE commerce.departure_orders o SET state = 'expired', closed_at = expired.closed_at
     FROM expired WHERE o.reservation_id = expired.id AND o.state = 'awaiting_payment'`,
    [inventoryId, now],
  );
}

async function insertOrder(client: PoolClient, inventoryId: string, buyerId: string, now: string) {
  const { rows: [order] } = await client.query<{ id: string }>(
    `WITH held AS (
       INSERT INTO commerce.seat_reservations (inventory_id, buyer_user_id, created_at, expires_at)
       SELECT id, $2, $3::timestamptz, LEAST($3::timestamptz + make_interval(mins => $4::int), sales_until)
       FROM commerce.departure_inventory WHERE id = $1 RETURNING id
     )
     INSERT INTO commerce.departure_orders (inventory_id, buyer_user_id, reservation_id, publication_id, offer_revision_id, amount_minor, currency, created_at)
     SELECT inventory.id, $2, held.id, inventory.publication_id, inventory.offer_revision_id, inventory.price_minor, inventory.currency, $3::timestamptz
     FROM commerce.departure_inventory inventory CROSS JOIN held WHERE inventory.id = $1 RETURNING id`,
    [inventoryId, buyerId, now, holdMinutes],
  );
  if (!order) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return order.id;
}

async function releaseUnpaidOrder(client: PoolClient, orderId: string, now: string) {
  const result = await client.query(
    `WITH released AS (
       UPDATE commerce.seat_reservations r SET state = 'released', closed_at = $2::timestamptz
       FROM commerce.departure_orders o WHERE o.id = $1 AND o.state = 'awaiting_payment'
         AND r.id = o.reservation_id AND r.state = 'held'
       RETURNING r.id
     )
     UPDATE commerce.departure_orders o SET state = 'cancelled', closed_at = $2::timestamptz
     FROM released WHERE o.id = $1 AND o.reservation_id = released.id`,
    [orderId, now],
  );
  if (!result.rowCount) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
}

@Injectable()
export class DepartureOrders {
  constructor(
    @Inject(CommerceDatabase) private readonly database: CommerceDatabase,
    @Optional() @Inject(DEPARTURE_ORDER_CLOCK) private readonly clock: OrderClock = databaseTime,
  ) {}

  async create(
    buyer: BuyerSession, offerTripId: string, key: string, body: unknown,
    confirmOffer?: (publicationId: string, offerRevisionId: string) => Promise<boolean>,
  ): Promise<CreateDepartureOrderResult> {
    await buyer.confirmSession();
    const buyerId = organizationUuid(buyer.userId);
    const tripId = organizationUuid(offerTripId);
    const commandKey = organizationUuid(key);
    const input = orderInput(body);
    const inputFingerprint = fingerprint(input);

    return this.database.transaction(async (client) => {
      const { rows: [inventory] } = await client.query<{ id: string; offer_revision_id: string; publication_id: string | null; active: boolean }>(
        'SELECT id, offer_revision_id, publication_id, active FROM commerce.departure_inventory WHERE trip_id = $1 FOR UPDATE',
        [tripId],
      );
      await buyer.confirmSession();
      if (!inventory) {
        return { code: 'OFFER_UNAVAILABLE' };
      }

      const command: CommandScope = [inventory.id, buyerId, 'create', commandKey];
      const previous = await commandOrder(client, command, inputFingerprint);
      if (previous) {
        return getOrder(client, buyerId, previous, await this.clock(client));
      }
      if (input.quantity !== 1) {
        throw new BffProblem('INVALID_REQUEST');
      }
      if (!inventory.active) {
        return { code: 'OFFER_UNAVAILABLE' };
      }
      if (input.offer_revision_id !== inventory.offer_revision_id || (input.publication_id ?? null) !== inventory.publication_id) {
        return { code: 'OFFER_VERSION_CHANGED' };
      }
      if (confirmOffer && (!inventory.publication_id || !await confirmOffer(inventory.publication_id, inventory.offer_revision_id))) {
        return { code: 'OFFER_UNAVAILABLE' };
      }

      const now = await this.clock(client);
      const { rows: [offer] } = await client.query<{ available: boolean }>(
        `SELECT inventory.active AND organization.status = 'active'
           AND inventory.sales_from <= $2::timestamptz AND $2::timestamptz < inventory.sales_until AS available
         FROM commerce.departure_inventory inventory JOIN commerce.organizations organization ON organization.id = inventory.organization_id
         WHERE inventory.id = $1`,
        [inventory.id, now],
      );
      if (!offer?.available) {
        return { code: 'OFFER_UNAVAILABLE' };
      }

      await expireHolds(client, inventory.id, now);
      const { rows: [existing] } = await client.query<{ state: 'held' | 'committed'; order_id: string | null }>(
        `SELECT r.state, o.id AS order_id FROM commerce.seat_reservations r
         LEFT JOIN commerce.departure_orders o ON o.reservation_id = r.id
         WHERE (r.inventory_id, r.buyer_user_id) = ($1, $2) AND r.state IN ('held', 'committed')`,
        [inventory.id, buyerId],
      );
      if (existing?.state === 'committed') {
        return { code: 'SEAT_ALREADY_COMMITTED' };
      }
      if (existing?.order_id) {
        if (confirmOffer) {
          await buyer.confirmSession();
          await saveCommand(client, command, inputFingerprint, existing.order_id);
          return getOrder(client, buyerId, existing.order_id, now);
        }
        return { code: 'ORDER_ALREADY_PENDING', order_id: existing.order_id };
      }
      if (existing) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }

      const { rows: [count] } = await client.query<{ free: boolean }>(
        `SELECT capacity > (SELECT count(*) FROM commerce.seat_reservations
           WHERE inventory_id = $1 AND state IN ('held', 'committed')) AS free
         FROM commerce.departure_inventory WHERE id = $1`,
        [inventory.id],
      );
      if (!count?.free) {
        return { code: 'SOLD_OUT' };
      }

      await buyer.confirmSession();
      const orderId = await insertOrder(client, inventory.id, buyerId, now);
      await saveCommand(client, command, inputFingerprint, orderId);
      return getOrder(client, buyerId, orderId, now);
    });
  }

  async latestPublishedOrder(buyer: BuyerSession, offerTripId: string) {
    await buyer.confirmSession();
    const buyerId = organizationUuid(buyer.userId);
    const tripId = organizationUuid(offerTripId);
    return this.database.transaction(async (client) => {
      const { rows: [order] } = await client.query<{ id: string }>(
        `SELECT o.id FROM commerce.departure_orders o JOIN commerce.departure_inventory i ON i.id = o.inventory_id
         WHERE i.trip_id = $1 AND o.buyer_user_id = $2 AND o.publication_id IS NOT NULL
         ORDER BY o.created_at DESC, o.id DESC LIMIT 1`,
        [tripId, buyerId],
      );
      await buyer.confirmSession();
      return order?.id ?? null;
    });
  }

  async read(buyer: BuyerSession, orderId: string): Promise<OrderView> {
    await buyer.confirmSession();
    const buyerId = organizationUuid(buyer.userId);
    const id = organizationUuid(orderId);
    return this.database.transaction(async (client) => {
      const order = await getOrder(client, buyerId, id, await this.clock(client));
      await buyer.confirmSession();
      return order;
    });
  }

  async cancel(buyer: BuyerSession, orderId: string, key: string, publishedOnly = false): Promise<OrderView> {
    await buyer.confirmSession();
    const buyerId = organizationUuid(buyer.userId);
    const id = organizationUuid(orderId);
    const commandKey = organizationUuid(key);
    const inputFingerprint = fingerprint(id);

    return this.database.transaction(async (client) => {
      const inventory = await lockOrderInventory(client, id, buyerId);
      await buyer.confirmSession();
      if (!inventory) {
        throw new BffProblem('NOT_FOUND');
      }

      const now = await this.clock(client);
      if (publishedOnly && !(await getOrder(client, buyerId, id, now)).publication_id) {
        throw new BffProblem('NOT_FOUND');
      }
      const command: CommandScope = [inventory.id, buyerId, 'cancel', commandKey];
      const previous = await commandOrder(client, command, inputFingerprint);
      if (previous) {
        return getOrder(client, buyerId, previous, now);
      }

      await expireHolds(client, inventory.id, now);
      const order = await getOrder(client, buyerId, id, now);
      await buyer.confirmSession();
      if (order.status === 'awaiting_payment') {
        await releaseUnpaidOrder(client, id, now);
        order.status = 'cancelled';
      }
      await saveCommand(client, command, inputFingerprint, id);
      return order;
    });
  }
}
