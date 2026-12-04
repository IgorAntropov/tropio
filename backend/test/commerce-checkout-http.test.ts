import { randomUUID } from 'node:crypto';
import process from 'node:process';
import {
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { CommerceDatabase } from '../src/commerce/commerce-database.js';
import { DeparturePayments } from '../src/commerce/departure-payments.js';
import { LocalSeatConfirmationDelivery } from '../src/events/local-seat-confirmation-delivery.js';
import { ApplicationNotificationIntake } from '../src/notification/application-notification-intake.js';
import { PublicationWorker } from '../src/publication/publication-worker.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import { runTripLifecycleTick } from '../src/travel/trip-lifecycle.js';
import {
  actor,
  approve,
  configureCheckoutFixture,
  createPoi,
  draftBody,
  identityPool,
  json,
  moderator,
  owner,
  positions,
  send,
  server,
  unavailable,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Route,
  Trip,
} from './geo-http-fixture.js';
import { tripCover } from './trip-cover-fixture.js';

if (!process.env.TROPIO_COMMERCE_TEST_DATABASE_URL) {
  throw new Error('Use pnpm db:test:commerce-checkout to provision isolated PostgreSQL roles');
}
configureCheckoutFixture();

interface PaidOffer {
  publication_id: string;
  offer_revision_id: string;
  price_minor: number;
  currency: string;
  available_seats: number;
  sales_state: 'open' | 'not_started' | 'closed' | 'sold_out';
}

interface PublicDeparture {
  trip_id: string;
  paid_offer: PaidOffer;
}

interface CheckoutStatus {
  viewer_id: string;
  order: {
    id: string;
    reservation_id: string;
    trip_id: string;
    publication_id: string;
    offer_revision_id: string;
    quantity: 1;
    amount_minor: number;
    currency: string;
    status: 'awaiting_payment' | 'expired' | 'cancelled' | 'paid' | 'needs_reconciliation';
    expires_at: string;
  };
  participation: 'none' | 'pending' | 'confirmed' | 'needs_reconciliation';
  participant_id?: string;
  can_pay: boolean;
  can_cancel: boolean;
}

const price = 890000;

describe('COM-02 checkout from the catalog', () => {
  let organizationId: string;
  let commerce: CommerceDatabase;
  let travel: TravelDatabase;

  beforeAll(async () => {
    commerce = server.app.get(CommerceDatabase);
    travel = server.app.get(TravelDatabase);
    const { rows: [database] } = await commerce.transaction(client =>
      client.query<{ name: string }>('SELECT current_database() AS name'));
    expect(database?.name).toMatch(/^tropio_commerce_checkout_test_[0-9a-f]{16}$/u);
    const administrator = await actor();
    await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, $2)', [administrator.id, 'super_admin']);
    const organization = await json<{ id: string }>(await send('POST', '/admin/organizations', administrator, {
      name: 'Организатор тестовой покупки',
      owner_user_id: owner.id,
    }), 201);
    organizationId = organization.id;
  });

  async function paidDeparture(capacity: number, options: { linkedPoiId?: string; date?: string } = {}) {
    const date = options.date ?? '2200-01-05';
    const { linkedPoiId } = options;
    const templates = '/organizations/' + organizationId + '/templates';
    const template = await json<{ id: string; template_revision_id: string }>(await send('POST', templates, owner, {
      title: 'Покупка места на Томи',
      description: 'Проверка покупки опубликованного выезда',
      days: [{ description: 'Маршрут вдоль берега' }],
    }), 201);
    const departure = await json<{ id: string; trip_revision_id: string }>(await send('POST', templates + '/' + template.id + '/departures', owner, {
      template_revision_id: template.template_revision_id,
      start_date: date,
      end_date: date,
      capacity,
      price_minor: price,
      currency: 'RUB',
    }), 201);
    const path = '/trips/' + departure.id;
    if (linkedPoiId) {
      expect((await send('PUT', path + '/pois/' + linkedPoiId, owner)).status).toBe(204);
    }
    let draft = await json<Trip>(await send('PATCH', path, owner, {
      trip_revision_id: departure.trip_revision_id,
      visibility: 'public',
      admission_mode: 'open',
      difficulty: 'Легко',
      timezone: 'Asia/Tomsk',
      cover: await tripCover('png'),
    }), 200);
    const day = draft.days[0]!;
    draft = await json<Trip>(await send('PUT', '/days/' + day.day_id + '/route', owner, {
      trip_revision_id: draft.trip_revision_id,
    }), 200);
    const routeBody = draftBody([positions[0], positions[1]], ['foot']);
    const route = await json<Route>(await send('PUT', '/routes/' + draft.days[0]!.route_id, owner, {
      ...routeBody,
      points: linkedPoiId ? [{ position: positions[0], poi_id: linkedPoiId }, routeBody.points[1]] : routeBody.points,
    }), 200);
    const operation = await json<{ operation_id: string }>(await send('POST', path + '/publish', owner, {
      trip_revision_id: draft.trip_revision_id,
      routes: [{ day_id: day.day_id, route_id: route.route_id, route_revision_id: route.route_revision_id }],
      poi_ids: [],
    }), 202);
    await server.app.get(PublicationWorker).runOnce();
    const publication = await json<{ publication_id: string; trip_revision_id: string; status: string }>(
      await send('GET', path + '/publication-operations/' + operation.operation_id, owner), 200);
    expect(publication.status).toBe('succeeded');
    const catalogPath = '/catalog/trips/' + departure.id;
    const { paid_offer: offer } = await json<PublicDeparture>(await send('GET', catalogPath), 200);
    expect(offer).toMatchObject({
      publication_id: publication.publication_id,
      offer_revision_id: operation.operation_id,
      price_minor: price,
      currency: 'RUB',
      sales_state: 'open',
      available_seats: capacity,
    });
    const selection = {
      publication_id: offer.publication_id,
      offer_revision_id: offer.offer_revision_id,
      quantity: 1,
    };
    return {
      tripId: departure.id,
      path,
      catalogPath,
      selection,
      withdraw: () => send('POST', path + '/unpublish', owner, {
        publication_id: publication.publication_id,
        trip_revision_id: publication.trip_revision_id,
      }),
    };
  }

  type Departure = Awaited<ReturnType<typeof paidDeparture>>;

  function reserve(item: Departure, account: Actor, key = randomUUID()) {
    return send('POST', item.path + '/orders', account, item.selection, { key });
  }

  async function orderStatus(orderId: string, account: Actor) {
    return json<CheckoutStatus>(await send('GET', '/orders/' + orderId, account), 200);
  }

  function payment(orderId: string, account: Actor, key = randomUUID()) {
    return send('POST', '/orders/' + orderId + '/test-payment', account, {}, { key });
  }

  function participants(tripId: string) {
    return travel.transaction(async client => (await client.query<{ id: string; user_id: string; status: string }>(
      'SELECT id, user_id, status FROM travel.trip_participants WHERE trip_id = $1', [tripId],
    )).rows);
  }

  const joined = async (account: Actor) => json<{ items: { trip_id: string }[] }>(
    await send('GET', '/me/trips?collection=joined', account), 200,
  );

  it('reserves the last seat once and confirms one Travel participant and notification after a test payment', async () => {
    const item = await paidDeparture(1);
    const listing = await json<{ items: PublicDeparture[] }>(
      await send('GET', '/catalog/trips?q=' + encodeURIComponent('Покупка места на Томи')), 200);
    expect(listing.items.find(trip => trip.trip_id === item.tripId)?.paid_offer)
      .toMatchObject({ price_minor: price, available_seats: 1, sales_state: 'open' });

    const contenders = [visitor, moderator].map(account => ({ account, key: randomUUID() }));
    const responses = await Promise.all(contenders.map(async contender => ({
      ...contender,
      response: await reserve(item, contender.account, contender.key),
    })));
    expect(responses.map(result => result.response.status).sort()).toEqual([200, 409]);
    const winner = responses.find(result => result.response.status === 200)!;
    const other = responses.find(result => result !== winner)!;
    expect(await json(other.response, 409)).toMatchObject({ code: 'SOLD_OUT' });

    const reserved = await json<CheckoutStatus>(winner.response, 200);
    expect(reserved).toMatchObject({
      viewer_id: winner.account.id,
      order: {
        ...item.selection,
        trip_id: item.tripId,
        amount_minor: price,
        currency: 'RUB',
        status: 'awaiting_payment',
      },
      participation: 'none',
      can_pay: true,
      can_cancel: true,
    });
    const { rows: [hold] } = await commerce.transaction(client => client.query<{ seconds: number }>(
      'SELECT extract(epoch FROM expires_at - created_at)::int AS seconds FROM commerce.seat_reservations WHERE id = $1',
      [reserved.order.reservation_id],
    ));
    expect(hold?.seconds).toBe(900);
    expect(await json(await reserve(item, winner.account, winner.key), 200)).toEqual(reserved);
    expect(await json(await send('GET', item.path + '/order', winner.account), 200)).toEqual(reserved);
    expect(await json(await send('GET', item.path + '/order', other.account), 200)).toBeNull();
    expect(await json(await send('GET', item.catalogPath), 200)).toMatchObject({
      paid_offer: { available_seats: 0, sales_state: 'sold_out' },
    });

    const orderId = reserved.order.id;
    const paymentKey = randomUUID();
    for (const response of await Promise.all([payment(orderId, winner.account, paymentKey), payment(orderId, winner.account, paymentKey)])) {
      expect(await json(response, 200)).toMatchObject({
        viewer_id: winner.account.id,
        order: { id: orderId, status: 'paid' },
        participation: 'pending',
        can_pay: false,
        can_cancel: false,
      });
    }
    expect(await participants(item.tripId)).toEqual([]);
    expect((await joined(winner.account)).items.map(trip => trip.trip_id)).not.toContain(item.tripId);

    const attempts = await commerce.transaction(async client => (await client.query(
      'SELECT amount_minor::int, currency, credit_state FROM commerce.departure_payment_attempts WHERE order_id = $1', [orderId],
    )).rows);
    expect(attempts).toEqual([{ amount_minor: price, currency: 'RUB', credit_state: 'credited' }]);

    const facts = await commerce.transaction(async client => (await client.query(
      'SELECT envelope FROM commerce.seat_confirmation_outbox WHERE order_id = $1', [orderId],
    )).rows);
    expect(facts).toEqual([{ envelope: expect.objectContaining({
      event_version: 2,
      payload: expect.objectContaining({
        order_id: orderId,
        trip_id: item.tripId,
        publication_id: item.selection.publication_id,
        offer_revision_id: item.selection.offer_revision_id,
        reservation_id: reserved.order.reservation_id,
        buyer_user_id: winner.account.id,
      }),
    }) }]);

    const delivery = server.app.get(LocalSeatConfirmationDelivery);
    await delivery.runOnce(10);
    await delivery.runOnce(10);
    const result = await orderStatus(orderId, winner.account);
    expect(result).toMatchObject({ order: { id: orderId, status: 'paid' }, participation: 'confirmed', participant_id: expect.any(String) });
    expect(await participants(item.tripId)).toEqual([{ id: result.participant_id, user_id: winner.account.id, status: 'confirmed' }]);
    expect((await joined(winner.account)).items.map(trip => trip.trip_id)).toEqual([item.tripId]);

    const intake = server.app.get(ApplicationNotificationIntake);
    await intake.run();
    await intake.run();
    expect(await json(await send('GET', '/notifications?include_confirmations=true', winner.account), 200)).toMatchObject({
      viewer_id: winner.account.id,
      unread_count: 1,
      items: [{ kind: 'trip_participant_confirmed', trip_id: item.tripId }],
    });
    expect(await json(await send('GET', '/notifications?include_confirmations=true', other.account), 200)).toMatchObject({ items: [] });
  }, 20_000);

  it('rejects a stale offer, client-supplied payment details and requests from another session', async () => {
    const item = await paidDeparture(2);
    const orders = item.path + '/orders';
    expect(await json(await send('POST', orders, undefined, item.selection), 401)).toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await json(await send('POST', orders, visitor, item.selection, { csrf: 'invalid' }), 403))
      .toMatchObject({ code: 'CSRF_REJECTED' });
    expect(await json(await send('POST', orders, visitor, { ...item.selection, publication_id: randomUUID() }), 409))
      .toMatchObject({ code: 'OFFER_VERSION_CHANGED' });
    expect(await json(await send('POST', orders, visitor, { ...item.selection, offer_revision_id: randomUUID() }), 409))
      .toMatchObject({ code: 'OFFER_VERSION_CHANGED' });
    for (const body of [
      { ...item.selection, amount_minor: 1 },
      { ...item.selection, quantity: 0 },
      { ...item.selection, quantity: -1 },
      { ...item.selection, quantity: 1.5 },
      { ...item.selection, quantity: 2 },
    ]) {
      expect(await json(await send('POST', orders, visitor, body), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    }
    expect(await json(await send('GET', item.path + '/order', visitor), 200)).toBeNull();
    expect(await json(await send('GET', item.catalogPath), 200)).toMatchObject({ paid_offer: { available_seats: 2 } });

    const { order } = await json<CheckoutStatus>(await reserve(item, visitor), 200);
    const path = '/orders/' + order.id;
    for (const response of [
      await send('GET', path, moderator),
      await payment(order.id, moderator),
      await send('POST', path + '/cancel', moderator, {}),
    ]) {
      expect(await json(response, 404)).toMatchObject({ code: 'NOT_FOUND' });
    }
    expect(await json(await send('POST', path + '/test-payment', visitor, { status: 'succeeded', amount_minor: 1 }), 400))
      .toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await orderStatus(order.id, visitor)).toMatchObject({ order: { status: 'awaiting_payment', amount_minor: price }, participation: 'none' });
    expect(await participants(item.tripId)).toEqual([]);
    expect((await send('GET', path, visitor, undefined, { server: unavailable })).status).toBe(404);
  }, 20_000);

  it('keeps an existing order accessible and cancellable when the organizer closes sales', async () => {
    const item = await paidDeparture(2);
    const key = randomUUID();
    const alias = randomUUID();
    const { order } = await json<CheckoutStatus>(await reserve(item, visitor, key), 200);
    expect(await json(await reserve(item, visitor, alias), 200)).toMatchObject({ order: { id: order.id } });
    await json(await item.withdraw(), 200);
    await json(await send('GET', item.catalogPath), 404);
    expect(await json(await reserve(item, moderator), 409)).toMatchObject({ code: 'OFFER_UNAVAILABLE' });

    const closedStatus = { order: { id: order.id, status: 'awaiting_payment' }, can_pay: false, can_cancel: true };
    expect(await json(await reserve(item, visitor, key), 200)).toMatchObject(closedStatus);
    expect(await json(await send('GET', item.path + '/order', visitor), 200)).toMatchObject(closedStatus);
    expect(await orderStatus(order.id, visitor)).toMatchObject(closedStatus);
    expect(await json(await payment(order.id, visitor), 409)).toMatchObject({ code: 'ORDER_NOT_PAYABLE' });
    const cancelled = await json<CheckoutStatus>(await send('POST', '/orders/' + order.id + '/cancel', visitor, {}), 200);
    expect(cancelled).toMatchObject({
      order: { id: order.id, status: 'cancelled' },
      can_pay: false,
      can_cancel: false,
    });
    expect(await json(await reserve(item, visitor, alias), 200)).toEqual(cancelled);
    expect(await participants(item.tripId)).toEqual([]);
  });

  it('rejects a catalog reservation when the linked route loses public access', async () => {
    const poi = await createPoi(owner, 'global');
    const revision = await approve(poi);
    const item = await paidDeparture(1, { linkedPoiId: poi.poi_id });
    await json(await send('PATCH', '/pois/' + poi.poi_id + '/visibility', owner, {
      poi_revision_id: revision.poi_revision_id,
      visibility: 'private',
    }), 200);

    await json(await send('GET', item.catalogPath), 404);
    expect(await json(await reserve(item, visitor), 409)).toMatchObject({ code: 'OFFER_UNAVAILABLE' });
    expect(await json(await send('GET', item.path + '/order', visitor), 200)).toBeNull();
  });

  it('delivers an already credited seat according to its historical publication after sales close', async () => {
    const item = await paidDeparture(1);
    const { order } = await json<CheckoutStatus>(await reserve(item, visitor), 200);
    expect(await json(await payment(order.id, visitor), 200))
      .toMatchObject({ order: { status: 'paid' }, participation: 'pending' });
    await json(await item.withdraw(), 200);
    expect(await participants(item.tripId)).toEqual([]);
    await server.app.get(LocalSeatConfirmationDelivery).runOnce(10);
    const confirmed = await orderStatus(order.id, visitor);
    expect(confirmed).toMatchObject({ order: { status: 'paid' }, participation: 'confirmed', participant_id: expect.any(String) });
    expect(await participants(item.tripId)).toEqual([{ id: confirmed.participant_id, status: 'confirmed', user_id: visitor.id }]);
  });

  it('confirms an already paid participant when delivery resumes after the trip starts', async () => {
    const item = await paidDeparture(1, { date: '2200-01-03' });
    const { order } = await json<CheckoutStatus>(await reserve(item, visitor), 200);
    expect(await json(await payment(order.id, visitor), 200))
      .toMatchObject({ order: { status: 'paid' }, participation: 'pending' });
    expect(await participants(item.tripId)).toEqual([]);

    expect(await runTripLifecycleTick(travel, new Date('2200-01-03T08:00:00Z'))).toBe(1);
    expect(await json(await send('GET', item.catalogPath), 200)).toMatchObject({ lifecycle: 'in_progress' });

    await server.app.get(LocalSeatConfirmationDelivery).runOnce(10);
    const confirmed = await orderStatus(order.id, visitor);
    expect(confirmed).toMatchObject({
      order: { status: 'paid', publication_id: item.selection.publication_id, offer_revision_id: item.selection.offer_revision_id },
      participation: 'confirmed',
      participant_id: expect.any(String),
    });
    expect(await participants(item.tripId)).toEqual([{ id: confirmed.participant_id, status: 'confirmed', user_id: visitor.id }]);
  });

  it('reconciles an admitted payment whose verified result arrives after sales close', async () => {
    const item = await paidDeparture(1);
    const { order } = await json<CheckoutStatus>(await reserve(item, visitor), 200);
    const payments = server.app.get(DeparturePayments);
    const original = payments.receive.bind(payments);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const receiving = vi.spyOn(payments, 'receive').mockImplementationOnce(async (input) => {
      await gate;
      return original(input);
    });
    const pending = payment(order.id, visitor);
    try {
      await expect.poll(() => receiving.mock.calls.length).toBe(1);
      await json(await item.withdraw(), 200);
    }
    finally {
      release();
      await pending.finally(() => receiving.mockRestore());
    }

    expect(await json(await pending, 200)).toMatchObject({
      order: { id: order.id, status: 'needs_reconciliation' },
      can_pay: false,
      can_cancel: false,
    });
    const rows = await commerce.transaction(async client => (await client.query(
      'SELECT state, reason FROM commerce.departure_payment_provider_events WHERE order_id = $1', [order.id],
    )).rows);
    expect(rows).toEqual([{ state: 'needs_reconciliation', reason: 'SALES_CLOSED' }]);
    await server.app.get(LocalSeatConfirmationDelivery).runOnce(10);
    expect(await participants(item.tripId)).toEqual([]);
  });
});
