import { randomUUID } from 'node:crypto';
import process from 'node:process';
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { CommerceDatabase } from '../src/commerce/commerce-database.js';
import { DepartureOrders } from '../src/commerce/departure-orders.js';
import type {
  CreateDepartureOrderResult,
  OrderView,
} from '../src/commerce/departure-orders.js';
import { DeparturePayments } from '../src/commerce/departure-payments.js';
import { SeatConfirmationOutbox } from '../src/commerce/seat-confirmation-outbox.js';
import type { SeatReservationConfirmed } from '../src/contracts/seat-reservation-confirmed.js';
import { LocalSeatConfirmationDelivery } from '../src/events/local-seat-confirmation-delivery.js';
import { BffProblem } from '../src/http/bff-problem.js';
import { requireSession } from '../src/identity/identity-session.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { ApplicationNotificationIntake } from '../src/notification/application-notification-intake.js';
import { NotificationDatabase } from '../src/notification/notification-database.js';
import { PaidParticipation } from '../src/travel/paid-participation.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import { TripApplications } from '../src/travel/trip-applications.js';
import { CommerceTestPaymentAdapter } from './commerce-test-payment-adapter.js';
import {
  actor,
  configureNotificationFixture,
  identityPool,
  json,
  moderator,
  owner,
  send,
  server,
  visitor,
} from './geo-http-fixture.js';
import type { Actor } from './geo-http-fixture.js';

const notificationUrl = process.env.TROPIO_NOTIFICATION_TEST_DATABASE_URL;
const messagingUrl = process.env.TROPIO_MESSAGING_TEST_DATABASE_URL;
if (!notificationUrl || !messagingUrl || process.env.TROPIO_MESSAGING_DATABASE_URL !== messagingUrl) {
  throw new Error('Use pnpm db:test:commerce-payment to provision isolated Notifications and Messaging roles');
}
configureNotificationFixture({ databaseUrl: notificationUrl, worker: false });

const initialTime = '2027-06-05T10:00:00.000Z';
const beforeExpiry = '2027-06-05T10:14:59.999Z';
const expiry = '2027-06-05T10:15:00.000Z';
const salesEnd = '2027-06-05T11:00:00.000Z';
const price = 890000;

interface Offer {
  inventoryId: string;
  tripId: string;
  body: { offer_revision_id: string; quantity: 1 };
}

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

function acceptedOrder(result: CreateDepartureOrderResult): OrderView {
  if ('code' in result) {
    throw new Error(`Unexpected Commerce rejection: ${result.code}`);
  }
  return result;
}

function acceptedAttempt(result: Awaited<ReturnType<DeparturePayments['start']>>) {
  if ('code' in result) {
    throw new Error(`Unexpected payment rejection: ${result.code}`);
  }
  return result;
}

describe('COM-02 test payment and paid participation', () => {
  let commerce: CommerceDatabase;
  let organizationId: string;
  let adapter: CommerceTestPaymentAdapter;
  let orders: DepartureOrders;
  let payments: DeparturePayments;
  let currentTime: string;

  beforeAll(async () => {
    commerce = server.app.get(CommerceDatabase);
    const { rows: [database] } = await commerce.transaction(client =>
      client.query<{ name: string }>('SELECT current_database() AS name'));
    expect(database?.name).toMatch(/^tropio_commerce_payment_test_[0-9a-f]{16}$/u);
    const platform = await actor();
    await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, $2)', [platform.id, 'super_admin']);
    const organization = await json<{ id: string }>(await send('POST', '/admin/organizations', platform, {
      name: 'Организатор тестовой оплаты',
      owner_user_id: owner.id,
    }), 201);
    organizationId = organization.id;
  });

  function paymentService() {
    return new DeparturePayments(commerce, adapter, async () => currentTime);
  }

  beforeEach(() => {
    currentTime = initialTime;
    adapter = new CommerceTestPaymentAdapter();
    orders = new DepartureOrders(commerce, async () => currentTime);
    payments = paymentService();
  });

  async function offer(): Promise<Offer> {
    const templates = `/organizations/${organizationId}/templates`;
    const template = await json<{ id: string; template_revision_id: string }>(await send('POST', templates, owner, {
      title: 'Платный выезд на Томь',
      description: 'Программа выезда',
      days: [{ description: 'Маршрут вдоль берега' }],
    }), 201);
    const departure = await json<{ id: string; trip_revision_id: string }>(await send('POST', `${templates}/${template.id}/departures`, owner, {
      template_revision_id: template.template_revision_id,
      start_date: '2027-06-07',
      end_date: '2027-06-07',
      capacity: 1,
      price_minor: price,
      currency: 'RUB',
      sales_start_date: '2027-06-05',
      sales_end_date: '2027-06-05',
    }), 201);
    const inventoryId = randomUUID();
    await commerce.transaction(client => client.query(
      `INSERT INTO commerce.departure_inventory
        (id, organization_id, trip_id, offer_revision_id, capacity, price_minor, currency, sales_from, sales_until, active)
       VALUES ($1, $2, $3, $4, 1, $5, 'RUB', $6, $7, true)`,
      [inventoryId, organizationId, departure.id, departure.trip_revision_id, price, initialTime, salesEnd],
    ));
    return { inventoryId, tripId: departure.id, body: { offer_revision_id: departure.trip_revision_id, quantity: 1 } };
  }

  function checkout(item: Offer, account = visitor) {
    return orders.create(buyerSession(account), item.tripId, randomUUID(), item.body);
  }

  async function reserve(item: Offer, account = visitor) {
    return acceptedOrder(await checkout(item, account));
  }

  async function attemptedOrder(item: Offer, account = visitor) {
    const order = await reserve(item, account);
    const attempt = acceptedAttempt(await payments.start(buyerSession(account), order.id, randomUUID()));
    return { order, attempt };
  }

  function orderStatus(orderId: string, account = visitor) {
    return payments.status(buyerSession(account), orderId);
  }

  it('starts one attempt using the stored order amount', async () => {
    const order = await reserve(await offer());
    const buyer = buyerSession(visitor);
    const key = randomUUID();
    const [started, repeated] = await Promise.all([
      payments.start(buyer, order.id, key),
      payments.start(buyer, order.id, key),
    ]);
    const attempt = acceptedAttempt(started);
    expect(acceptedAttempt(repeated)).toMatchObject({ id: attempt.id, provider_request_key: attempt.provider_request_key });
    expect(adapter.requests).not.toHaveLength(0);
    for (const request of adapter.requests) {
      expect(request).toEqual({
        order_id: order.id,
        attempt_id: attempt.id,
        provider_request_key: attempt.provider_request_key,
        amount_minor: price,
        currency: 'RUB',
      });
    }
    expect(await payments.start(buyer, order.id, randomUUID())).toEqual({
      code: 'PAYMENT_ATTEMPT_PENDING',
      attempt_id: attempt.id,
    });
    const { rows: [count] } = await commerce.transaction(client => client.query<{ attempts: number }>(
      'SELECT count(*)::int AS attempts FROM commerce.departure_payment_attempts WHERE order_id = $1', [order.id],
    ));
    expect(count?.attempts).toBe(1);
  });

  it.each(['start', 'callback'] as const)('recovers an early callback after a lost create response by repeating %s', async (recovery) => {
    const order = await reserve(await offer());
    const buyer = buyerSession(visitor);
    const key = randomUUID();
    let signed: ReturnType<CommerceTestPaymentAdapter['signed']> | undefined;
    let eventId: string | undefined;
    adapter.afterCreate = async (snapshot) => {
      const confirmed = adapter.event(snapshot.provider_request_key, 'succeeded', currentTime);
      eventId = confirmed.provider_event_id;
      signed = adapter.signed(confirmed);
      expect(await payments.receive(signed)).toMatchObject({
        status: 'awaiting_verification',
        reason: 'AWAITING_PAYMENT_ID',
      });
      throw new Error('Payment adapter response lost');
    };

    await expect(payments.start(buyer, order.id, key)).rejects.toThrow('Payment adapter response lost');
    if (!signed || !eventId) {
      throw new Error('Payment adapter did not send its early callback');
    }
    expect(await orderStatus(order.id)).toMatchObject({ order: { status: 'awaiting_payment' }, participation: 'none' });
    payments = paymentService();
    if (recovery === 'start') {
      const resumed = acceptedAttempt(await payments.start(buyer, order.id, key));
      expect(resumed.provider_request_key).toBe(adapter.requests[0]?.provider_request_key);
      expect(await payments.resume(adapter.provider, eventId)).toMatchObject({ status: 'processed' });
    }
    else {
      expect(await payments.receive(signed)).toMatchObject({ status: 'processed' });
    }
    expect(adapter.requests).toHaveLength(1);
    expect(await orderStatus(order.id)).toMatchObject({ order: { status: 'paid' }, participation: 'pending' });
  });

  it('keeps an invalid signal from claiming a provider event ID', async () => {
    const { attempt, order } = await attemptedOrder(await offer());
    const verified = adapter.event(attempt.provider_request_key, 'succeeded', currentTime);
    const signed = adapter.signed(verified);
    const tampered = adapter.signed({ ...verified, amount_minor: price + 1 }).body;
    await expect(payments.receive({ ...signed, body: tampered })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await orderStatus(order.id)).toMatchObject({ order: { status: 'awaiting_payment' }, participation: 'none' });

    expect(await payments.receive(signed)).toMatchObject({ status: 'processed' });
    expect(await orderStatus(order.id)).toMatchObject({ order: { status: 'paid' }, participation: 'pending' });
  });

  function signedSuccess(attempt: ReturnType<typeof acceptedAttempt>) {
    return adapter.signed(adapter.event(attempt.provider_request_key, 'succeeded', currentTime));
  }

  async function paidOrder(item: Offer, account = visitor) {
    const { order, attempt } = await attemptedOrder(item, account);
    expect(await payments.receive(signedSuccess(attempt))).toMatchObject({ status: 'processed' });
    return { order, attempt };
  }

  async function storedOrders(item: Offer) {
    const { rows } = await commerce.transaction(client => client.query<{
      state: string;
      buyer_user_id: string;
      credited_payment_id: string | null;
      reserve_state: string;
      reserve_closed_at: Date | null;
    }>(
      `SELECT o.state, o.buyer_user_id, o.credited_payment_id, r.state AS reserve_state, r.closed_at AS reserve_closed_at
       FROM commerce.departure_orders o JOIN commerce.seat_reservations r ON r.id = o.reservation_id
       WHERE o.inventory_id = $1 ORDER BY o.created_at, o.id`,
      [item.inventoryId],
    ));
    return rows;
  }

  function travelEvent(item: Offer): SeatReservationConfirmed {
    return {
      event_type: 'seat.reservation.confirmed',
      event_version: 1,
      event_id: randomUUID(),
      occurred_at: currentTime,
      payload: {
        reservation_id: randomUUID(),
        order_id: randomUUID(),
        trip_id: item.tripId,
        organization_id: organizationId,
        buyer_user_id: visitor.id,
      },
    };
  }

  async function participants(item: Offer) {
    const { rows } = await server.app.get(TravelDatabase).transaction(client => client.query<{ id: string; user_id: string; status: string }>(
      'SELECT id, user_id, status FROM travel.trip_participants WHERE trip_id = $1',
      [item.tripId],
    ));
    return rows;
  }

  function localDelivery() {
    return new LocalSeatConfirmationDelivery(server.app.get(SeatConfirmationOutbox), server.app.get(PaidParticipation));
  }

  async function pendingEvent(order: OrderView) {
    return (await server.app.get(SeatConfirmationOutbox).pending(100))
      .find(event => event.payload.order_id === order.id);
  }

  async function deliverOrder(item: Offer, order: OrderView, account = visitor) {
    const event = await pendingEvent(order);
    expect(event).toMatchObject({ payload: { reservation_id: order.reservation_id, trip_id: item.tripId, buyer_user_id: account.id } });
    await localDelivery().runOnce(100);
    const status = await orderStatus(order.id, account);
    expect(status).toMatchObject({ order: { status: 'paid' }, participation: 'confirmed', participant_id: expect.any(String) });
    expect(await participants(item)).toEqual([{ id: status.participant_id, user_id: account.id, status: 'confirmed' }]);
    expect(await pendingEvent(order)).toBeUndefined();
    return status.participant_id!;
  }

  it('records one participant by reservation across parallel delivery', async () => {
    const item = await offer();
    const event = travelEvent(item);
    const travel = server.app.get(PaidParticipation);
    const [first, repeated] = await Promise.all([travel.confirm(event), travel.confirm(event)]);
    expect(first).toMatchObject({ status: 'confirmed', participant_id: expect.any(String) });
    expect(repeated).toEqual(first);
    expect(await participants(item)).toEqual([{ id: 'participant_id' in first ? first.participant_id : undefined, user_id: visitor.id, status: 'confirmed' }]);
    expect(await travel.confirm({ ...event, payload: { ...event.payload, order_id: randomUUID() } })).toEqual({
      status: 'needs_reconciliation',
      reason: 'EVENT_CONFLICT',
    });
    expect(await travel.confirm({ ...event, event_id: randomUUID() })).toEqual({
      status: 'needs_reconciliation',
      reason: 'EVENT_CONFLICT',
    });
    expect(await travel.confirm(event)).toEqual(first);
  });

  it('records a durable conflict for another active participation', async () => {
    const item = await offer();
    const existing = randomUUID();
    await server.app.get(TravelDatabase).transaction(client => client.query(
      'INSERT INTO travel.trip_participants (id, trip_id, user_id) VALUES ($1, $2, $3)', [existing, item.tripId, visitor.id],
    ));
    const { order, attempt } = await paidOrder(item);
    const event = (await pendingEvent(order))!;
    await localDelivery().runOnce(100);
    expect(await orderStatus(order.id)).toMatchObject({ order: { status: 'paid' }, participation: 'needs_reconciliation' });
    expect(await pendingEvent(order)).toBeUndefined();
    expect(await storedOrders(item)).toMatchObject([{ state: 'paid', reserve_state: 'committed', credited_payment_id: attempt.id }]);
    const travel = server.app.get(PaidParticipation);
    const conflict = { status: 'needs_reconciliation', reason: 'PARTICIPATION_EXISTS' };
    expect(await travel.confirm(event)).toEqual(conflict);
    expect(await participants(item)).toEqual([{ id: existing, user_id: visitor.id, status: 'confirmed' }]);
    await server.app.get(TripApplications).decide(buyerSession(owner), item.tripId, existing, 'remove', async () => {});
    expect(await travel.confirm(event)).toEqual(conflict);
    expect(await participants(item)).toEqual([{ id: existing, user_id: visitor.id, status: 'removed' }]);
  });

  it('rejects unknown event versions and records mismatched organizations for reconciliation', async () => {
    const item = await offer();
    const event = travelEvent(item);
    const travel = server.app.get(PaidParticipation);
    await expect(travel.confirm({ ...event, event_version: 2 })).rejects.toThrow(TypeError);
    const conflict = { ...event, payload: { ...event.payload, organization_id: randomUUID() } };
    expect(await travel.confirm(conflict)).toEqual({ status: 'needs_reconciliation', reason: 'TRIP_UNAVAILABLE' });
    expect(await travel.confirm(conflict)).toEqual({ status: 'needs_reconciliation', reason: 'TRIP_UNAVAILABLE' });
    expect(await participants(item)).toEqual([]);
  });

  it('resumes after a Travel failure before commit', async () => {
    const item = await offer();
    const { order } = await paidOrder(item);
    const outbox = server.app.get(SeatConfirmationOutbox);
    const travel = server.app.get(PaidParticipation);
    const database = server.app.get(TravelDatabase);
    const transaction = database.transaction.bind(database);
    const delivery = new LocalSeatConfirmationDelivery(outbox, {
      confirm: async (event) => {
        if (event.payload.order_id !== order.id) {
          return travel.confirm(event);
        }
        const rollback = vi.spyOn(database, 'transaction').mockImplementationOnce(execute => transaction(async (client) => {
          await execute(client);
          throw new Error('Travel commit failed');
        }));
        try {
          return await travel.confirm(event);
        }
        finally {
          rollback.mockRestore();
        }
      },
    });
    await delivery.runOnce(100);
    expect(await participants(item)).toEqual([]);
    expect(await orderStatus(order.id)).toMatchObject({ participation: 'pending' });
    await expect.poll(() => pendingEvent(order), { timeout: 2_500, interval: 50 }).toBeDefined();
    await deliverOrder(item, order);
  });

  it('replays after a lost Travel acknowledgement', async () => {
    const item = await offer();
    const { order } = await paidOrder(item);
    const outbox = server.app.get(SeatConfirmationOutbox);
    const travel = server.app.get(PaidParticipation);
    const event = (await pendingEvent(order))!;
    const delivery = new LocalSeatConfirmationDelivery(outbox, {
      confirm: async (event) => {
        const result = await travel.confirm(event);
        if (event.payload.order_id === order.id) {
          throw new Error('Travel acknowledgement lost');
        }
        return result;
      },
    });
    await delivery.runOnce(100);
    expect(await orderStatus(order.id)).toMatchObject({ participation: 'pending' });
    const [committed] = await participants(item);
    expect(committed).toMatchObject({ user_id: visitor.id, status: 'confirmed' });
    await expect.poll(() => pendingEvent(order), {
      timeout: 2_500,
      interval: 50,
    }).toEqual(event);

    expect(await deliverOrder(item, order)).toBe(committed?.id);
    expect(await travel.confirm(event)).toEqual({ status: 'confirmed', participant_id: committed?.id });
  });

  it('keeps a paid participant in the roster when ordinary removal is attempted', async () => {
    const item = await offer();
    const { order, attempt } = await paidOrder(item);
    const participantId = await deliverOrder(item, order);
    const roster = server.app.get(TripApplications);
    await expect(roster.decide(buyerSession(owner), item.tripId, participantId, 'remove', async () => {}))
      .rejects.toMatchObject({ code: 'TRIP_APPLICATION_UNAVAILABLE' });
    expect((await roster.roster(owner.id, item.tripId)).items)
      .toEqual([{ id: participantId, user_id: visitor.id, status: 'joined' }]);
    expect(await storedOrders(item)).toMatchObject([{ state: 'paid', reserve_state: 'committed', credited_payment_id: attempt.id }]);
  });

  it('credits a live hold once and keeps the first result for the event ID', async () => {
    const item = await offer();
    const { order, attempt } = await attemptedOrder(item);
    const verified = adapter.event(attempt.provider_request_key, 'succeeded', currentTime);
    const signed = adapter.signed(verified);
    const [first, repeated] = await Promise.all([payments.receive(signed), payments.receive(signed)]);
    expect(first).toMatchObject({ status: 'processed' });
    expect(repeated).toEqual(first);
    expect(await payments.receive(adapter.signed({ ...verified, amount_minor: price + 1 })))
      .toMatchObject({ reason: 'EVENT_CONFLICT' });
    expect(await payments.receive(signed)).toEqual(first);
    expect(await orders.cancel(buyerSession(visitor), order.id, randomUUID())).toMatchObject({ status: 'paid' });
    expect(await storedOrders(item)).toMatchObject([{ state: 'paid', credited_payment_id: attempt.id, reserve_state: 'committed' }]);
    const { rows } = await commerce.transaction(client => client.query(
      'SELECT event_id FROM commerce.seat_confirmation_outbox WHERE order_id = $1', [order.id],
    ));
    expect(rows).toEqual([{ event_id: (await pendingEvent(order))?.event_id }]);
  });

  it('reconciles money received after cancellation', async () => {
    const item = await offer();
    const { order, attempt } = await attemptedOrder(item);
    const cancelled = await orders.cancel(buyerSession(visitor), order.id, randomUUID());
    expect(cancelled.status).toBe('cancelled');
    await reserve(item, moderator);
    expect(await payments.receive(signedSuccess(attempt))).toMatchObject({
      status: 'needs_reconciliation',
      reason: 'ORDER_CANCELLED',
    });
    expect(await orderStatus(order.id)).toMatchObject({ order: { status: 'needs_reconciliation' }, participation: 'none' });
    expect(await storedOrders(item)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        buyer_user_id: visitor.id,
        state: 'needs_reconciliation',
        reserve_state: 'released',
        credited_payment_id: null,
      }),
      expect.objectContaining({
        buyer_user_id: moderator.id,
        state: 'awaiting_payment',
        reserve_state: 'held',
        credited_payment_id: null,
      }),
    ]));
    expect(await pendingEvent(order)).toBeUndefined();
  });

  it('reconciles a second successful attempt', async () => {
    const item = await offer();
    const { order, attempt: failed } = await attemptedOrder(item);
    const failedEvent = adapter.event(failed.provider_request_key, 'failed', currentTime);
    expect(await payments.receive(adapter.signed(failedEvent))).toMatchObject({ status: 'processed' });
    const successful = acceptedAttempt(await payments.start(buyerSession(visitor), order.id, randomUUID()));
    expect(successful.id).not.toBe(failed.id);
    expect(await payments.receive(signedSuccess(successful))).toMatchObject({ status: 'processed' });
    const delivery = await pendingEvent(order);
    expect(await payments.receive(signedSuccess(failed))).toMatchObject({
      status: 'needs_reconciliation',
      reason: 'ADDITIONAL_PAYMENT',
    });
    expect(await pendingEvent(order)).toEqual(delivery);
    expect(await storedOrders(item)).toMatchObject([{ state: 'paid', credited_payment_id: successful.id, reserve_state: 'committed' }]);
  });

  it('keeps credit when a stale failure arrives', async () => {
    const item = await offer();
    const { order, attempt } = await attemptedOrder(item);
    const stale = adapter.signed(adapter.event(attempt.provider_request_key, 'failed', initialTime));
    currentTime = beforeExpiry;
    expect(await payments.receive(signedSuccess(attempt))).toMatchObject({ status: 'processed' });
    const delivery = await pendingEvent(order);
    await payments.receive(stale);
    expect(await pendingEvent(order)).toEqual(delivery);
    expect(await storedOrders(item)).toMatchObject([{ state: 'paid', credited_payment_id: attempt.id, reserve_state: 'committed' }]);
    const { rows } = await commerce.transaction(client => client.query(
      'SELECT provider_state FROM commerce.departure_payment_attempts WHERE id = $1', [attempt.id],
    ));
    expect(rows).toEqual([{ provider_state: 'succeeded' }]);
  });

  it('requires the current order owner to start or read a payment', async () => {
    const account = await actor();
    const order = await reserve(await offer(), account);
    await expect(payments.start(buyerSession(moderator), order.id, randomUUID())).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(orderStatus(order.id, moderator)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const token = requireSession({ headers: { cookie: account.cookie } });
    await server.app.get(IdentityService).logout(token);
    await expect(payments.start(buyerSession(account), order.id, randomUUID())).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    await expect(orderStatus(order.id, account)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(adapter.requests).toEqual([]);
  });

  it('AT-09 and AT-58 import one notification from one trusted payment', async () => {
    const item = await offer();
    const { order, attempt } = await attemptedOrder(item);
    const unpaid = { order: { status: 'awaiting_payment' }, participation: 'none' };
    expect(await orderStatus(order.id)).toMatchObject(unpaid);
    const serverEvent = adapter.event(attempt.provider_request_key, 'succeeded', currentTime);
    const valid = adapter.signed(serverEvent);
    for (const mismatch of [{ order_id: randomUUID() }, { amount_minor: price + 1 }, { currency: 'USD' as const }, { provider_payment_id: randomUUID() }]) {
      const wrong = adapter.signed({ ...serverEvent, ...mismatch, provider_event_id: randomUUID() });
      expect(await payments.receive(wrong)).toMatchObject({ status: 'rejected', reason: 'PAYMENT_DETAILS_MISMATCH' });
      expect(await orderStatus(order.id)).toMatchObject(unpaid);
    }
    await expect(payments.receive({ body: valid.body, signature: '1'.repeat(64) })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await orderStatus(order.id)).toMatchObject(unpaid);
    expect(await pendingEvent(order)).toBeUndefined();
    expect(await participants(item)).toEqual([]);

    const first = await payments.receive(valid);
    expect(first).toMatchObject({ status: 'processed' });
    expect(await payments.receive(valid)).toEqual(first);
    expect(await orderStatus(order.id)).toMatchObject({ order: { status: 'paid' }, participation: 'pending' });
    const event = (await pendingEvent(order))!;
    const participantId = await deliverOrder(item, order);
    const intake = server.app.get(ApplicationNotificationIntake);
    await intake.run();
    const travel = server.app.get(PaidParticipation);
    expect(await travel.confirm(event)).toEqual({ status: 'confirmed', participant_id: participantId });
    const facts = await server.app.get(TripApplications).participationConfirmationFacts();
    expect(facts.some(fact => fact.participant_entry_id === participantId)).toBe(false);
    await intake.run();
    const { rows } = await server.app.get(NotificationDatabase).transaction(client => client.query(
      'SELECT kind, recipient_user_id, participant_entry_id FROM notification.notifications WHERE trip_id = $1', [item.tripId],
    ));
    expect(rows).toEqual([{ kind: 'trip_participant_confirmed', recipient_user_id: visitor.id, participant_entry_id: participantId }]);
    expect(await storedOrders(item)).toMatchObject([{ state: 'paid', credited_payment_id: attempt.id, reserve_state: 'committed' }]);
    expect(await orderStatus(order.id)).toMatchObject({ order: { status: 'paid' }, participation: 'confirmed', participant_id: participantId });
  });

  async function raceForLastSeat(item: Offer, attempt: ReturnType<typeof acceptedAttempt>, releaseTime: string) {
    type Payment = Awaited<ReturnType<DeparturePayments['receive']>>;
    let race: Promise<[PromiseSettledResult<Payment>, PromiseSettledResult<CreateDepartureOrderResult>]> | undefined;
    try {
      await commerce.transaction(async (client) => {
        const { rows: [blocker] } = await client.query<{ pid: number }>(
          'SELECT pg_backend_pid() AS pid FROM commerce.departure_inventory WHERE id = $1 FOR UPDATE', [item.inventoryId],
        );
        race = Promise.allSettled([payments.receive(signedSuccess(attempt)), checkout(item, moderator)] as const);
        await expect.poll(async () => {
          const { rows: [lock] } = await commerce.transaction(observation => observation.query<{ waiting: number }>(
            'WITH RECURSIVE blocked(pid) AS ('
            + ' SELECT $1::integer UNION SELECT activity.pid FROM pg_stat_activity activity JOIN blocked'
            + ' ON blocked.pid = ANY(pg_blocking_pids(activity.pid)) WHERE activity.datname = current_database()'
            + ') SELECT count(*)::int - 1 AS waiting FROM blocked',
            [blocker!.pid],
          ));
          return lock?.waiting;
        }, { timeout: 2_500, interval: 25 }).toBe(2);
        currentTime = releaseTime;
      });
      const [payment, checkoutResult] = (await race)!;
      if (payment.status === 'rejected') {
        throw new Error('Payment could not complete its transaction', { cause: payment.reason });
      }
      if (checkoutResult.status === 'rejected') {
        throw new Error('Checkout could not complete its transaction', { cause: checkoutResult.reason });
      }
      return { payment: payment.value, checkout: checkoutResult.value };
    }
    finally {
      await race;
    }
  }

  it('AT-08 credits the first buyer before expiration', async () => {
    const item = await offer();
    const { order, attempt } = await attemptedOrder(item);
    const result = await raceForLastSeat(item, attempt, beforeExpiry);
    expect(result.payment).toMatchObject({ status: 'processed' });
    expect(result.checkout).toEqual({ code: 'SOLD_OUT' });
    expect((await pendingEvent(order))?.occurred_at).toBe(beforeExpiry);
    expect(await storedOrders(item)).toMatchObject([{
      state: 'paid',
      buyer_user_id: visitor.id,
      credited_payment_id: attempt.id,
      reserve_state: 'committed',
      reserve_closed_at: new Date(beforeExpiry),
    }]);
    await deliverOrder(item, order);
  });

  it('AT-08 reconciles the first buyer and confirms the replacement buyer', async () => {
    const item = await offer();
    const { order, attempt } = await attemptedOrder(item);
    currentTime = beforeExpiry;
    const result = await raceForLastSeat(item, attempt, expiry);
    expect(result.payment).toMatchObject({ status: 'needs_reconciliation', reason: 'RESERVATION_EXPIRED' });
    const replacement = acceptedOrder(result.checkout);
    expect(await orderStatus(order.id)).toMatchObject({ order: { status: 'needs_reconciliation' } });
    expect(await pendingEvent(order)).toBeUndefined();
    const second = acceptedAttempt(await payments.start(buyerSession(moderator), replacement.id, randomUUID()));
    expect(await payments.receive(signedSuccess(second))).toMatchObject({ status: 'processed' });
    expect((await pendingEvent(replacement))?.occurred_at).toBe(expiry);
    expect(await storedOrders(item)).toMatchObject([
      {
        state: 'needs_reconciliation',
        buyer_user_id: visitor.id,
        credited_payment_id: null,
        reserve_state: 'expired',
        reserve_closed_at: new Date(expiry),
      },
      {
        state: 'paid',
        buyer_user_id: moderator.id,
        credited_payment_id: second.id,
        reserve_state: 'committed',
        reserve_closed_at: new Date(expiry),
      },
    ]);
    await deliverOrder(item, replacement, moderator);
  });
});
