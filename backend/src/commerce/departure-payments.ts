import { Buffer } from 'node:buffer';
import {
  createHash,
  randomUUID,
} from 'node:crypto';
import type { PoolClient } from 'pg';
import type { SeatReservationConfirmed } from '../contracts/seat-reservation-confirmed.js';
import { BffProblem } from '../http/bff-problem.js';
import type { CommerceDatabase } from './commerce-database.js';
import {
  databaseTime,
  expireHolds,
  getOrder,
  lockOrderInventory,
} from './departure-orders.js';
import type {
  BuyerSession,
  OrderClock,
  OrderView,
} from './departure-orders.js';
import type {
  PaymentAdapter,
  ProviderPaymentRequest,
  ProviderPaymentSnapshot,
  ProviderPaymentState,
  SignedProviderEvent,
  VerifiedProviderEvent,
} from './departure-payment-adapter.js';
import { organizationUuid } from './organization-input.js';

export interface PaymentAttemptView {
  id: string;
  order_id: string;
  provider_request_key: string;
  provider_state: ProviderPaymentState;
  payment_url?: string;
  expires_at?: string;
}

export type StartDeparturePaymentResult = PaymentAttemptView
  | { code: 'ORDER_NOT_PAYABLE' }
  | { code: 'PAYMENT_ATTEMPT_PENDING'; attempt_id: string };

type ReconciliationReason = 'RESERVATION_EXPIRED' | 'ORDER_CANCELLED' | 'ADDITIONAL_PAYMENT' | 'SALES_CLOSED';
type VerificationReason = 'AWAITING_PAYMENT_ID' | 'CONTRADICTORY_SUCCESS';
type EventReason = ReconciliationReason | VerificationReason | 'PAYMENT_DETAILS_MISMATCH' | 'EVENT_CONFLICT';

export interface ProviderEventResult {
  status: 'awaiting_verification' | 'processed' | 'rejected' | 'needs_reconciliation';
  reason?: EventReason;
}

export interface PaymentOrderStatus {
  order: OrderView;
  participation: 'none' | 'pending' | 'confirmed' | 'needs_reconciliation';
  participant_id?: string;
}

export interface CheckoutStatus extends PaymentOrderStatus {
  viewer_id: string;
  order: OrderView & { publication_id: string };
  can_pay: boolean;
  can_cancel: boolean;
}

interface StoredAttempt extends ProviderPaymentRequest {
  idempotency_key: string;
  provider: string;
  provider_payment_id: string | null;
  provider_state: ProviderPaymentState;
  credit_state: 'uncredited' | 'credited' | 'needs_reconciliation';
  reconciliation_reason: ReconciliationReason | null;
  created_at: Date;
  requested_expires_at: Date | null;
  payment_link_url: string | null;
  payment_link_expires_at: Date | null;
}

interface StoredProviderEvent extends VerifiedProviderEvent {
  state: ProviderEventResult['status'];
  reason: EventReason | null;
}

interface EventProcessingOutcome {
  result: ProviderEventResult;
  requestKey?: string;
}

type Inventory = NonNullable<Awaited<ReturnType<typeof lockOrderInventory>>>;

const attemptColumns = `id AS attempt_id, order_id, idempotency_key, provider, provider_request_key,
  provider_payment_id, amount_minor::float8 AS amount_minor, currency, provider_state, credit_state, reconciliation_reason,
  recipient_id, created_at, requested_expires_at, payment_link_url, payment_link_expires_at`;

function paymentRequest(attempt: StoredAttempt): ProviderPaymentRequest {
  return {
    attempt_id: attempt.attempt_id,
    order_id: attempt.order_id,
    provider_request_key: attempt.provider_request_key,
    amount_minor: attempt.amount_minor,
    currency: attempt.currency,
    ...(attempt.recipient_id && attempt.requested_expires_at
      ? { recipient_id: attempt.recipient_id, expires_at: attempt.requested_expires_at.toISOString() }
      : {}),
  };
}

function attemptView(attempt: StoredAttempt): PaymentAttemptView {
  return {
    id: attempt.attempt_id,
    order_id: attempt.order_id,
    provider_request_key: attempt.provider_request_key,
    provider_state: attempt.provider_state,
  };
}

function matchesRequest(attempt: StoredAttempt, snapshot: ProviderPaymentRequest): boolean {
  return attempt.attempt_id === snapshot.attempt_id
    && attempt.order_id === snapshot.order_id
    && attempt.provider_request_key === snapshot.provider_request_key
    && attempt.amount_minor === snapshot.amount_minor
    && attempt.currency === snapshot.currency
    && (attempt.recipient_id ?? null) === (snapshot.recipient_id ?? null);
}

const providerStates = new Set<ProviderPaymentState>(['pending', 'succeeded', 'failed', 'cancelled']);

function eligibleAttempt(attempt: StoredAttempt, adapter: PaymentAdapter): boolean {
  return attempt.provider === adapter.provider && Boolean(attempt.recipient_id) === (adapter.method === 'sbp');
}

function paymentLink(attempt: StoredAttempt, snapshot: ProviderPaymentSnapshot) {
  if (!attempt.requested_expires_at || typeof snapshot.payment_url !== 'string' || typeof snapshot.expires_at !== 'string') {
    return;
  }
  const url = URL.parse(snapshot.payment_url);
  const expiresAt = new Date(snapshot.expires_at);
  if (url?.protocol !== 'https:' || url.username || url.password || !Number.isFinite(expiresAt.getTime())
    || expiresAt.toISOString() !== snapshot.expires_at || expiresAt <= attempt.created_at || expiresAt > attempt.requested_expires_at) {
    return;
  }
  return { url: url.href, expiresAt };
}

function declined(state: ProviderPaymentState | undefined): state is 'failed' | 'cancelled' {
  return state === 'failed' || state === 'cancelled';
}

function normalizeEvent(event: VerifiedProviderEvent, provider: string): VerifiedProviderEvent {
  if (event.provider !== provider || typeof event.provider_event_id !== 'string' || !event.provider_event_id
    || typeof event.provider_payment_id !== 'string' || !event.provider_payment_id
    || typeof event.occurred_at !== 'string' || !Number.isFinite(Date.parse(event.occurred_at))
    || !Number.isSafeInteger(event.amount_minor) || event.amount_minor < 0 || typeof event.currency !== 'string'
    || (event.recipient_id !== undefined && (typeof event.recipient_id !== 'string' || !event.recipient_id.trim()))
    || !providerStates.has(event.provider_state)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    ...event,
    attempt_id: organizationUuid(event.attempt_id),
    order_id: organizationUuid(event.order_id),
    provider_request_key: organizationUuid(event.provider_request_key),
  };
}

async function findAttempt(client: PoolClient, id: string): Promise<StoredAttempt | undefined> {
  const { rows: [attempt] } = await client.query<StoredAttempt>(
    `SELECT ${attemptColumns} FROM commerce.departure_payment_attempts WHERE id = $1`, [id],
  );
  return attempt;
}

async function bindSnapshot(client: PoolClient, attempt: StoredAttempt, snapshot: ProviderPaymentSnapshot, requireLink = false) {
  if (!matchesRequest(attempt, snapshot) || typeof snapshot.provider_payment_id !== 'string' || !snapshot.provider_payment_id
    || !providerStates.has(snapshot.provider_state)
    || (attempt.provider_payment_id && attempt.provider_payment_id !== snapshot.provider_payment_id)) {
    return;
  }
  const link = snapshot.provider_state === 'pending' ? paymentLink(attempt, snapshot) : undefined;
  if (requireLink && attempt.requested_expires_at && snapshot.provider_state === 'pending' && !link) {
    return;
  }
  if (!attempt.provider_payment_id) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [attempt.provider, snapshot.provider_payment_id]);
    const { rows: [owner] } = await client.query<{ id: string }>(
      'SELECT id FROM commerce.departure_payment_attempts WHERE (provider, provider_payment_id) = ($1, $2)',
      [attempt.provider, snapshot.provider_payment_id],
    );
    if (owner && owner.id !== attempt.attempt_id) {
      return;
    }
  }

  const knownDecline = declined(snapshot.provider_state) ? snapshot.provider_state : null;
  const { rows: [bound] } = await client.query<StoredAttempt>(
    `UPDATE commerce.departure_payment_attempts SET provider_payment_id = $2,
       provider_state = CASE WHEN provider_state = 'pending' THEN coalesce($3, provider_state) ELSE provider_state END,
       payment_link_url = coalesce(payment_link_url, $4), payment_link_expires_at = coalesce(payment_link_expires_at, $5)
     WHERE id = $1 RETURNING ${attemptColumns}`,
    [attempt.attempt_id, snapshot.provider_payment_id, knownDecline, link?.url ?? null, link?.expiresAt ?? null],
  );
  return bound;
}

async function claimEvent(
  client: PoolClient, event: VerifiedProviderEvent, fingerprint: string,
): Promise<'new' | 'repeat' | 'conflict'> {
  const { rowCount } = await client.query(
    `INSERT INTO commerce.departure_payment_provider_events
       (provider, provider_event_id, fingerprint, attempt_id, order_id, provider_request_key,
        provider_payment_id, amount_minor, currency, provider_state, occurred_at, recipient_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (provider, provider_event_id) DO NOTHING`,
    [event.provider, event.provider_event_id, fingerprint, event.attempt_id, event.order_id, event.provider_request_key,
      event.provider_payment_id, event.amount_minor, event.currency, event.provider_state, event.occurred_at, event.recipient_id ?? null],
  );
  if (rowCount) {
    return 'new';
  }
  const { rows: [previous] } = await client.query<{ fingerprint: string }>(
    'SELECT fingerprint FROM commerce.departure_payment_provider_events WHERE (provider, provider_event_id) = ($1, $2)',
    [event.provider, event.provider_event_id],
  );
  if (previous?.fingerprint === fingerprint) {
    return 'repeat';
  }

  await client.query(
    `INSERT INTO commerce.departure_payment_event_conflicts (provider, provider_event_id, fingerprint)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [event.provider, event.provider_event_id, fingerprint],
  );
  return 'conflict';
}

async function recordEvent(client: PoolClient, event: StoredProviderEvent, result: ProviderEventResult) {
  await client.query(
    `UPDATE commerce.departure_payment_provider_events SET state = $3, reason = $4
     WHERE (provider, provider_event_id) = ($1, $2)`,
    [event.provider, event.provider_event_id, result.status, result.reason ?? null],
  );
  return result;
}

async function commitSeat(
  client: PoolClient,
  inventory: Inventory,
  order: Pick<OrderView, 'id' | 'reservation_id' | 'offer_revision_id'> & { buyer_user_id: string; publication_id: string | null },
  attempt: StoredAttempt,
  now: string,
) {
  const identity = {
    event_type: 'seat.reservation.confirmed' as const,
    event_id: randomUUID(),
    occurred_at: new Date(now).toISOString(),
  };
  const payload = {
    reservation_id: order.reservation_id,
    order_id: order.id,
    trip_id: inventory.trip_id,
    organization_id: inventory.organization_id,
    buyer_user_id: order.buyer_user_id,
  };
  const event: SeatReservationConfirmed = order.publication_id
    ? { ...identity, event_version: 2, payload: { ...payload, publication_id: order.publication_id, offer_revision_id: order.offer_revision_id } }
    : { ...identity, event_version: 1, payload };
  await client.query(
    `UPDATE commerce.departure_payment_attempts SET provider_state = 'succeeded', credit_state = 'credited' WHERE id = $1`,
    [attempt.attempt_id],
  );
  await client.query(
    `UPDATE commerce.seat_reservations SET state = 'committed', closed_at = $2 WHERE id = $1`,
    [order.reservation_id, now],
  );
  await client.query(
    `UPDATE commerce.departure_orders SET state = 'paid', credited_payment_id = $2, closed_at = $3 WHERE id = $1`,
    [order.id, attempt.attempt_id, now],
  );
  await client.query(
    `INSERT INTO commerce.seat_confirmation_outbox (event_id, reservation_id, order_id, envelope)
     VALUES ($1, $2, $3, $4)`,
    [event.event_id, order.reservation_id, order.id, event],
  );
}

async function recordLatePayment(
  client: PoolClient, order: { id: string; reservation_id: string }, attemptId: string, reason: ReconciliationReason, now: string,
) {
  await client.query(
    `UPDATE commerce.departure_payment_attempts
     SET provider_state = 'succeeded', credit_state = 'needs_reconciliation', reconciliation_reason = $2
     WHERE id = $1`,
    [attemptId, reason],
  );
  if (reason === 'SALES_CLOSED') {
    await client.query(
      `UPDATE commerce.seat_reservations SET state = 'released', closed_at = $2
       WHERE id = $1 AND state = 'held'`,
      [order.reservation_id, now],
    );
  }
  await client.query(
    `UPDATE commerce.departure_orders SET state = 'needs_reconciliation', closed_at = COALESCE(closed_at, $3::timestamptz)
     WHERE id = $1 AND (state IN ('cancelled', 'expired') OR (state = 'awaiting_payment' AND $2 = 'SALES_CLOSED'))`,
    [order.id, reason, now],
  );
}

export class DeparturePayments {
  constructor(
    private readonly database: CommerceDatabase,
    private readonly adapter: PaymentAdapter,
    private readonly clock: OrderClock = databaseTime,
  ) {}

  async start(buyer: BuyerSession, orderId: string, key: string, publishedOnly = false): Promise<StartDeparturePaymentResult> {
    await buyer.confirmSession();
    const buyerId = organizationUuid(buyer.userId);
    const id = organizationUuid(orderId);
    const commandKey = organizationUuid(key);
    const reservation = await this.database.transaction(async (client) => {
      const inventory = await lockOrderInventory(client, id, buyerId);
      await buyer.confirmSession();
      if (!inventory) {
        throw new BffProblem('NOT_FOUND');
      }
      const now = await this.clock(client);
      const order = await getOrder(client, buyerId, id, now);
      if (publishedOnly && !order.publication_id) {
        throw new BffProblem('NOT_FOUND');
      }
      const { rows: [previous] } = await client.query<StoredAttempt>(
        `SELECT ${attemptColumns} FROM commerce.departure_payment_attempts
         WHERE order_id = $1 AND (idempotency_key = $2 OR (provider_state = 'pending' AND credit_state = 'uncredited'))
         ORDER BY (idempotency_key = $2) DESC LIMIT 1`,
        [id, commandKey],
      );
      const payable = order.status === 'awaiting_payment' && !inventory.sales_closed;
      if (previous?.idempotency_key === commandKey) {
        return {
          attempt: previous,
          created: false,
          payable,
          now,
        };
      }
      if (!payable) {
        return { code: 'ORDER_NOT_PAYABLE' } as const;
      }
      if (previous) {
        return publishedOnly
          ? {
              attempt: previous,
              created: false,
              payable,
              now,
            }
          : { code: 'PAYMENT_ATTEMPT_PENDING', attempt_id: previous.attempt_id } as const;
      }

      if (this.adapter.method === 'sbp' && Date.parse(order.expires_at) <= Date.parse(now)) {
        return { code: 'ORDER_NOT_PAYABLE' } as const;
      }

      const { rows: [recipient] } = this.adapter.method === 'sbp'
        ? await client.query<{ recipient_id: string }>(
            `SELECT recipient_id FROM commerce.departure_payment_recipients
             WHERE (organization_id, provider) = ($1, $2)`,
            [inventory.organization_id, this.adapter.provider],
          )
        : { rows: [] };
      if (this.adapter.method === 'sbp' && (!recipient || order.currency !== 'RUB')) {
        return { code: 'ORDER_NOT_PAYABLE' } as const;
      }

      await buyer.confirmSession();
      const { rows: [attempt] } = await client.query<StoredAttempt>(
        `INSERT INTO commerce.departure_payment_attempts
           (order_id, idempotency_key, provider, amount_minor, currency, created_at, recipient_id, requested_expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${attemptColumns}`,
        [id, commandKey, this.adapter.provider, order.amount_minor, order.currency, now,
          recipient?.recipient_id ?? null, recipient ? order.expires_at : null],
      );
      if (!attempt) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return {
        attempt,
        created: true,
        payable,
        now,
      };
    });

    if ('code' in reservation && reservation.code) {
      return reservation;
    }
    const { attempt, created, payable, now } = reservation;
    if (!eligibleAttempt(attempt, this.adapter)) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    const expiredLink = payable && attempt.provider_state === 'pending' && attempt.payment_link_expires_at
      && attempt.payment_link_expires_at.getTime() <= Date.parse(now);
    if (expiredLink) {
      await this.reconcile(attempt.attempt_id);
    }
    else if (!attempt.provider_payment_id || (payable && attempt.requested_expires_at && attempt.provider_state === 'pending' && !attempt.payment_link_url)) {
      const existing = created ? null : await this.adapter.lookup(attempt.provider_request_key);
      const canCreate = !existing && payable && !attempt.provider_payment_id
        && (!attempt.requested_expires_at || await this.canCreateSbpPayment(buyer, attempt));
      const snapshot = existing ?? (canCreate ? await this.adapter.create(paymentRequest(attempt)) : null);
      if (snapshot) {
        await this.database.transaction(async (client) => {
          const inventory = await lockOrderInventory(client, id);
          const current = await findAttempt(client, attempt.attempt_id);
          const bound = inventory && current && await bindSnapshot(client, current, snapshot, true);
          if (!bound) {
            throw new BffProblem('DEPENDENCY_UNAVAILABLE');
          }
          if (inventory && current?.requested_expires_at && snapshot.provider_state === 'succeeded') {
            await this.applyProviderState(client, inventory, bound, snapshot);
          }
        });
      }
    }

    const { rows: pending } = await this.database.transaction(client => client.query<{ provider_event_id: string }>(
      `SELECT provider_event_id FROM commerce.departure_payment_provider_events
       WHERE (provider, attempt_id) = ($1, $2) AND state = 'awaiting_verification'
       ORDER BY recorded_at, provider_event_id`,
      [attempt.provider, attempt.attempt_id],
    ));
    for (const { provider_event_id } of pending) {
      await this.resume(attempt.provider, provider_event_id);
    }

    return this.database.transaction(async (client) => {
      const inventory = attempt.requested_expires_at ? await lockOrderInventory(client, id, buyerId) : undefined;
      const current = await findAttempt(client, attempt.attempt_id);
      if (!current) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      const view = attemptView(current);
      if (!inventory || inventory.sales_closed || current.provider_state !== 'pending'
        || !current.payment_link_url || !current.payment_link_expires_at) {
        return view;
      }
      const now = await this.clock(client);
      const order = await getOrder(client, buyerId, id, now);
      await buyer.confirmSession();
      return order.status === 'awaiting_payment' && current.payment_link_expires_at.getTime() > Date.parse(now)
        ? { ...view, payment_url: current.payment_link_url, expires_at: current.payment_link_expires_at.toISOString() }
        : view;
    });
  }

  async receive(input: SignedProviderEvent): Promise<ProviderEventResult> {
    const body = Buffer.from(input.body);
    const fingerprint = createHash('sha256').update(body).digest('hex');
    const event = normalizeEvent(await this.adapter.verify({ body, signature: input.signature }), this.adapter.provider);
    const claim = await this.database.transaction(client => claimEvent(client, event, fingerprint));
    if (claim === 'conflict') {
      return { status: 'rejected', reason: 'EVENT_CONFLICT' };
    }
    const outcome = await this.processEvent(event.provider, event.provider_event_id);
    if (claim === 'repeat' || outcome.result.reason === 'CONTRADICTORY_SUCCESS') {
      return this.verifyStoredEvent(event.provider, event.provider_event_id, outcome);
    }
    return outcome.result;
  }

  async resume(provider: string, eventId: string): Promise<ProviderEventResult> {
    if (provider !== this.adapter.provider) {
      throw new BffProblem('NOT_FOUND');
    }
    return this.verifyStoredEvent(provider, eventId, await this.processEvent(provider, eventId));
  }

  async reconcile(attemptId: string): Promise<ProviderEventResult> {
    const id = organizationUuid(attemptId);
    const attempt = await this.database.transaction(client => findAttempt(client, id));
    if (!attempt || !eligibleAttempt(attempt, this.adapter) || !attempt.requested_expires_at) {
      throw new BffProblem('NOT_FOUND');
    }
    const snapshot = await this.adapter.lookup(attempt.provider_request_key);
    if (!snapshot) {
      return { status: 'awaiting_verification' };
    }
    return this.database.transaction(async (client) => {
      const inventory = await lockOrderInventory(client, attempt.order_id);
      const current = await findAttempt(client, id);
      if (!inventory || !current) {
        throw new BffProblem('NOT_FOUND');
      }
      const bound = await bindSnapshot(client, current, snapshot);
      if (!bound) {
        return { status: 'rejected', reason: 'PAYMENT_DETAILS_MISMATCH' };
      }
      return this.applyProviderState(client, inventory, bound, snapshot);
    });
  }

  async status(buyer: BuyerSession, orderId: string): Promise<PaymentOrderStatus> {
    return this.readStatus(buyer, orderId, async (_client, status) => status);
  }

  async checkoutStatus(buyer: BuyerSession, orderId: string): Promise<CheckoutStatus> {
    return this.readStatus(buyer, orderId, async (client, status) => {
      const { order } = status;
      if (!order.publication_id) {
        throw new BffProblem('NOT_FOUND');
      }
      const can_cancel = order.status === 'awaiting_payment';
      const { rows: [inventory] } = can_cancel
        ? await client.query<{ open: boolean }>(
            `SELECT i.active AND i.sales_closed_at IS NULL AND i.sales_until > clock_timestamp() AS open
           FROM commerce.departure_orders o JOIN commerce.departure_inventory i ON i.id = o.inventory_id WHERE o.id = $1`,
            [order.id],
          )
        : { rows: [] };
      return {
        ...status,
        viewer_id: buyer.userId,
        order: { ...order, publication_id: order.publication_id },
        can_pay: Boolean(inventory?.open),
        can_cancel,
      };
    });
  }

  private async readStatus<T>(
    buyer: BuyerSession, orderId: string, project: (client: PoolClient, status: PaymentOrderStatus) => Promise<T>,
  ): Promise<T> {
    await buyer.confirmSession();
    const buyerId = organizationUuid(buyer.userId);
    const id = organizationUuid(orderId);
    return this.database.transaction(async (client) => {
      const order = await getOrder(client, buyerId, id, await this.clock(client));
      const status = await project(client, await this.participationStatus(client, order));
      await buyer.confirmSession();
      return status;
    });
  }

  private canCreateSbpPayment(buyer: BuyerSession, attempt: StoredAttempt) {
    return this.database.transaction(async (client) => {
      const inventory = await lockOrderInventory(client, attempt.order_id, organizationUuid(buyer.userId));
      await buyer.confirmSession();
      if (!inventory || inventory.sales_closed || !attempt.requested_expires_at) {
        return false;
      }
      const now = await this.clock(client);
      const order = await getOrder(client, organizationUuid(buyer.userId), attempt.order_id, now);
      return order.status === 'awaiting_payment' && attempt.requested_expires_at.getTime() > Date.parse(now);
    });
  }

  private async participationStatus(client: PoolClient, order: OrderView): Promise<PaymentOrderStatus> {
    if (order.status !== 'paid') {
      return { order, participation: 'none' };
    }
    const { rows: [outbox] } = await client.query<{
      state: 'pending' | 'delivered' | 'needs_reconciliation';
      participant_id: string | null;
    }>('SELECT state, participant_id FROM commerce.seat_confirmation_outbox WHERE order_id = $1', [order.id]);
    if (outbox?.state === 'delivered' && outbox.participant_id) {
      return { order, participation: 'confirmed', participant_id: outbox.participant_id };
    }
    return { order, participation: outbox?.state === 'needs_reconciliation' ? 'needs_reconciliation' : 'pending' };
  }

  private async verifyStoredEvent(
    provider: string,
    eventId: string,
    outcome: EventProcessingOutcome,
  ): Promise<ProviderEventResult> {
    if (!outcome.requestKey) {
      return outcome.result;
    }
    const snapshot = await this.adapter.lookup(outcome.requestKey);
    return snapshot ? (await this.processEvent(provider, eventId, snapshot)).result : outcome.result;
  }

  private async processEvent(provider: string, eventId: string, snapshot?: ProviderPaymentSnapshot): Promise<EventProcessingOutcome> {
    return this.database.transaction(async (client) => {
      const { rows: [event] } = await client.query<StoredProviderEvent>(
        `SELECT provider, provider_event_id, attempt_id, order_id, provider_request_key, provider_payment_id,
           amount_minor::float8 AS amount_minor, currency, provider_state, occurred_at::text AS occurred_at, state, reason, recipient_id
         FROM commerce.departure_payment_provider_events WHERE (provider, provider_event_id) = ($1, $2) FOR UPDATE`,
        [provider, eventId],
      );
      if (!event) {
        throw new BffProblem('NOT_FOUND');
      }
      if (event.state !== 'awaiting_verification') {
        return { result: { status: event.state, ...(event.reason ? { reason: event.reason } : {}) } };
      }

      const rejected = () => recordEvent(client, event, { status: 'rejected', reason: 'PAYMENT_DETAILS_MISMATCH' });
      const awaiting = async (reason: VerificationReason) => ({
        result: await recordEvent(client, event, { status: 'awaiting_verification', reason }),
        requestKey: event.provider_request_key,
      });

      const inventory = await lockOrderInventory(client, event.order_id);
      let attempt = await findAttempt(client, event.attempt_id);
      if (!inventory || !attempt || !eligibleAttempt(attempt, this.adapter) || !matchesRequest(attempt, event)) {
        return { result: await rejected() };
      }
      if (snapshot && (!matchesRequest(attempt, snapshot) || snapshot.provider_payment_id !== event.provider_payment_id)) {
        return { result: await rejected() };
      }
      if (!attempt.provider_payment_id) {
        if (!snapshot) {
          return awaiting('AWAITING_PAYMENT_ID');
        }
        attempt = await bindSnapshot(client, attempt, snapshot);
        if (!attempt) {
          return { result: await rejected() };
        }
      }
      if (attempt.provider_payment_id !== event.provider_payment_id) {
        return { result: await rejected() };
      }
      if (event.provider_state === 'succeeded' && declined(attempt.provider_state) && snapshot?.provider_state !== 'succeeded') {
        return awaiting('CONTRADICTORY_SUCCESS');
      }
      const result = await this.applyProviderState(client, inventory, attempt, event);
      return { result: await recordEvent(client, event, result) };
    });
  }

  private async applyProviderState(
    client: PoolClient,
    inventory: Inventory,
    attempt: StoredAttempt,
    event: ProviderPaymentSnapshot,
  ): Promise<ProviderEventResult> {
    if (event.provider_state !== 'succeeded') {
      if (declined(event.provider_state) && attempt.provider_state === 'pending') {
        await client.query(
          'UPDATE commerce.departure_payment_attempts SET provider_state = $2 WHERE id = $1',
          [event.attempt_id, event.provider_state],
        );
      }
      return { status: 'processed' };
    }
    if (attempt.credit_state === 'credited') {
      return { status: 'processed' };
    }
    if (attempt.reconciliation_reason) {
      return { status: 'needs_reconciliation', reason: attempt.reconciliation_reason };
    }

    const now = await this.clock(client);
    await expireHolds(client, inventory.id, now);
    const { rows: [order] } = await client.query<Pick<OrderView, 'id' | 'reservation_id' | 'offer_revision_id'> & {
      publication_id: string | null;
      buyer_user_id: string;
      state: OrderView['status'];
      reservation_state: 'held' | 'expired' | 'released' | 'committed';
    }>(
      `SELECT o.id, o.reservation_id, o.offer_revision_id, o.publication_id, o.buyer_user_id, o.state, r.state AS reservation_state
       FROM commerce.departure_orders o JOIN commerce.seat_reservations r ON r.id = o.reservation_id
       WHERE o.id = $1`,
      [event.order_id],
    );
    if (!order) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    if (order.state === 'awaiting_payment' && order.reservation_state === 'held' && !inventory.sales_closed) {
      await commitSeat(client, inventory, order, attempt, now);
      return { status: 'processed' };
    }
    const reason = order.state === 'paid'
      ? 'ADDITIONAL_PAYMENT'
      : order.reservation_state === 'held' && inventory.sales_closed
        ? 'SALES_CLOSED'
        : order.reservation_state === 'released' ? 'ORDER_CANCELLED' : 'RESERVATION_EXPIRED';
    await recordLatePayment(client, order, attempt.attempt_id, reason, now);
    return { status: 'needs_reconciliation', reason };
  }
}
