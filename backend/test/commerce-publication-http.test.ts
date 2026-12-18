import { randomUUID } from 'node:crypto';
import process from 'node:process';
import type { PoolClient } from 'pg';
import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { CommerceDatabase } from '../src/commerce/commerce-database.js';
import { DepartureOrders } from '../src/commerce/departure-orders.js';
import { Organizations } from '../src/commerce/organizations.js';
import { PublishedDepartureOffers } from '../src/commerce/published-departure-offers.js';
import { GeoPublicationService } from '../src/geo/publication/geo-publication.service.js';
import { BffProblem } from '../src/http/bff-problem.js';
import { requireSession } from '../src/identity/identity-session.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { DepartureRescheduleWorker } from '../src/publication/departure-reschedule-worker.js';
import { PublicationWorker } from '../src/publication/publication-worker.js';
import { PublicationService } from '../src/travel/publication.service.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import {
  actor,
  configurePaidDeparturePublicationFixture,
  draftBody,
  identityPool,
  json,
  owner,
  positions,
  send,
  server,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Route,
  Trip,
} from './geo-http-fixture.js';
import { tripCover } from './trip-cover-fixture.js';

if (!process.env.TROPIO_COMMERCE_TEST_DATABASE_URL) {
  throw new Error('Use pnpm db:test:commerce-publication to provision isolated PostgreSQL roles');
}
configurePaidDeparturePublicationFixture();

interface PublicationOperation {
  operation_id: string;
  status: 'pending' | 'succeeded' | 'failed';
  publication_id?: string;
  trip_revision_id?: string;
}

interface StoredOffer {
  id: string;
  publication_id: string;
  offer_revision_id: string;
  organization_id: string;
  price_minor: number;
  currency: string;
  capacity: number;
  sales_from: Date;
  sales_until: Date;
  active: boolean;
  sales_closed_at: Date | null;
}

const price = 890000;
const reservationTime = '2200-01-02T00:00:00Z';

function buyer(account: Actor) {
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

describe('COM-02 paid departure publication', () => {
  let organizationId: string;
  let commerce: CommerceDatabase;
  let travel: TravelDatabase;
  let offers: PublishedDepartureOffers;
  let orders: DepartureOrders;

  beforeAll(async () => {
    commerce = server.app.get(CommerceDatabase);
    travel = server.app.get(TravelDatabase);
    offers = server.app.get(PublishedDepartureOffers);
    orders = new DepartureOrders(commerce, async () => reservationTime);
    const { rows: [database] } = await commerce.transaction(client =>
      client.query<{ name: string }>('SELECT current_database() AS name'));
    expect(database?.name).toMatch(/^tropio_commerce_publication_test_[0-9a-f]{16}$/u);
    const administrator = await actor();
    await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, $2)', [administrator.id, 'super_admin']);
    const organization = await json<{ id: string }>(await send('POST', '/admin/organizations', administrator, {
      name: 'Организатор платной публикации',
      owner_user_id: owner.id,
    }), 201);
    organizationId = organization.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function waitForLock(client: PoolClient, blocker: number, waiting: number) {
    await expect.poll(async () => {
      await client.query('SELECT pg_stat_clear_snapshot()');
      const { rows: [lock] } = await client.query<{ waiting: number }>(
        `WITH RECURSIVE blocked(pid) AS (
           SELECT $1::integer UNION SELECT activity.pid FROM pg_stat_activity activity JOIN blocked
             ON blocked.pid = ANY(pg_blocking_pids(activity.pid)) WHERE activity.datname = current_database()
         ) SELECT count(*)::int - 1 AS waiting FROM blocked`,
        [blocker],
      );
      return lock?.waiting;
    }, { timeout: 1_500, interval: 25 }).toBe(waiting);
  }

  function freshWorker() {
    return new PublicationWorker(server.app.get(PublicationService), server.app.get(GeoPublicationService), false, offers, server.app.get(DepartureRescheduleWorker));
  }

  async function paidDraft() {
    const templates = '/organizations/' + organizationId + '/templates';
    const template = await json<{ id: string; template_revision_id: string }>(await send('POST', templates, owner, {
      title: 'Платный выезд на Томь',
      description: 'Программа выезда',
      days: [{ description: 'Маршрут вдоль берега' }],
    }), 201);
    const departure = await json<{ id: string; trip_revision_id: string }>(await send('POST', templates + '/' + template.id + '/departures', owner, {
      template_revision_id: template.template_revision_id,
      start_date: '2200-01-05',
      end_date: '2200-01-05',
      capacity: 2,
      price_minor: price,
      currency: 'RUB',
      sales_start_date: '2200-01-01',
      sales_end_date: '2200-01-04',
    }), 201);
    const path = '/trips/' + departure.id;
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
    const route = await json<Route>(await send('PUT', '/routes/' + draft.days[0]!.route_id, owner,
      draftBody([positions[0], positions[1]], ['foot'])), 200);
    const body = {
      trip_revision_id: draft.trip_revision_id,
      routes: [{ day_id: day.day_id, route_id: route.route_id, route_revision_id: route.route_revision_id }],
      poi_ids: [],
    };
    return {
      tripId: departure.id,
      path,
      catalogPath: '/catalog/trips/' + departure.id,
      publish: (key: string, account = owner) => send('POST', path + '/publish', account, body, { key }),
    };
  }

  type PaidDraft = Awaited<ReturnType<typeof paidDraft>>;

  function status(item: PaidDraft, operationId: string, account = owner) {
    return send('GET', item.path + '/publication-operations/' + operationId, account);
  }

  function checkout(
    item: PaidDraft, { publication_id, offer_revision_id }: Pick<StoredOffer, 'publication_id' | 'offer_revision_id'>,
    key = randomUUID(), account = visitor,
  ) {
    return orders.create(buyer(account), item.tripId, key, { publication_id, offer_revision_id, quantity: 1 });
  }

  async function persistedOffer(item: PaidDraft) {
    const { rows: [offer] } = await commerce.transaction(client => client.query<StoredOffer>(
      `SELECT id, organization_id, publication_id, offer_revision_id, capacity, price_minor::float8 AS price_minor,
         currency, sales_from, sales_until, active, sales_closed_at
       FROM commerce.departure_inventory WHERE trip_id = $1`,
      [item.tripId],
    ));
    return offer;
  }

  async function publicationEventCount(item: PaidDraft) {
    const { rows: [result] } = await travel.transaction(client => client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM travel.outbox_events WHERE aggregate_id = $1 AND event_type = 'trip.published'`,
      [item.tripId],
    ));
    return result?.count;
  }

  async function currentPublication(item: PaidDraft) {
    const { rows: [publication] } = await travel.transaction(client => client.query<{
      publication_id: string;
      trip_revision_id: string;
    }>('SELECT publication_id, trip_revision_id FROM travel.trips WHERE id = $1', [item.tripId]));
    expect(publication?.publication_id).toEqual(expect.any(String));
    return publication!;
  }

  function unpublish(item: PaidDraft, publication: Awaited<ReturnType<typeof currentPublication>>, account = owner, key = randomUUID()) {
    return send('POST', item.path + '/unpublish', account, publication, { key });
  }

  async function published(item: PaidDraft) {
    const operation = await json<PublicationOperation>(await item.publish(randomUUID()), 202);
    await freshWorker().runOnce();
    return json<PublicationOperation>(await status(item, operation.operation_id), 200);
  }

  it.each(['before', 'after'] as const)('recovers the exact offer after a failure %s the Commerce commit', async (failure) => {
    const item = await paidDraft();
    const key = randomUUID();
    const operation = await json<PublicationOperation>(await item.publish(key), 202);
    const activate = offers.activate.bind(offers);
    const injected = vi.spyOn(offers, 'activate').mockImplementationOnce(async (offer) => {
      if (failure === 'after') {
        await activate(offer);
      }
      throw new Error('Injected Commerce activation failure');
    });

    await freshWorker().runOnce();
    expect(injected).toHaveBeenCalledTimes(1);
    const [offer] = injected.mock.calls[0]!;
    const publication = await currentPublication(item);
    expect(offer).toMatchObject({
      trip_id: item.tripId,
      organization_id: organizationId,
      publication_id: publication.publication_id,
      offer_revision_id: operation.operation_id,
    });
    expect(await json(await status(item, operation.operation_id), 200)).toMatchObject({ status: 'pending' });
    expect((await status(item, operation.operation_id, visitor)).status).toBe(404);
    expect((await send('GET', item.catalogPath)).status).toBe(404);
    expect(await publicationEventCount(item)).toBe(0);
    if (failure === 'before') {
      expect(await persistedOffer(item)).toBeUndefined();
      expect(await checkout(item, offer)).toEqual({ code: 'OFFER_UNAVAILABLE' });
    }
    const beforeRetry = await persistedOffer(item);

    const worker = freshWorker();
    await expect.poll(async () => {
      await worker.runOnce();
      return json<PublicationOperation>(await status(item, operation.operation_id), 200);
    }, { timeout: 4_000, interval: 25 }).toMatchObject({
      operation_id: operation.operation_id,
      publication_id: publication.publication_id,
      status: 'succeeded',
    });

    expect(injected).toHaveBeenCalledTimes(2);
    expect(injected.mock.calls[1]).toEqual([offer]);
    expect(await publicationEventCount(item)).toBe(1);
    await server.app.get(PublicationService).acknowledgePaidOffer(offer, 'active');
    expect(await publicationEventCount(item)).toBe(1);
    const stored = await persistedOffer(item);
    expect(stored).toMatchObject({
      active: true,
      sales_closed_at: null,
      organization_id: organizationId,
      publication_id: publication.publication_id,
      offer_revision_id: offer.offer_revision_id,
      currency: 'RUB',
      price_minor: price,
      capacity: 2,
      sales_from: new Date('2199-12-31T17:00:00Z'),
      sales_until: new Date('2200-01-04T17:00:00Z'),
    });
    if (beforeRetry) {
      expect(stored?.id).toBe(beforeRetry.id);
    }
    expect(await json(await item.publish(key), 200)).toMatchObject({
      operation_id: operation.operation_id,
      publication_id: publication.publication_id,
      status: 'succeeded',
    });
    expect((await send('GET', item.catalogPath)).status).toBe(200);
    expect(await checkout(item, { ...offer, publication_id: randomUUID() })).toEqual({ code: 'OFFER_VERSION_CHANGED' });
    expect(await checkout(item, offer)).toMatchObject({
      status: 'awaiting_payment',
      amount_minor: price,
      currency: 'RUB',
    });
  }, 15_000);

  it('does not reopen sales when activation resumes after withdrawal', async () => {
    const item = await paidDraft();
    const operation = await json<PublicationOperation>(await item.publish(randomUUID()), 202);
    const injected = vi.spyOn(offers, 'activate').mockRejectedValueOnce(new Error('Injected activation failure'));
    await freshWorker().runOnce();
    const [offer] = injected.mock.calls[0]!;
    expect(await persistedOffer(item)).toBeUndefined();
    const publication = await currentPublication(item);
    expect(await json(await unpublish(item, publication), 200)).toMatchObject({ publication_id: null });
    expect(await persistedOffer(item)).toMatchObject({ active: false, sales_closed_at: expect.any(Date) });
    expect(await offers.activate(offer)).toBe('closed');

    await freshWorker().runOnce();
    expect(await json(await status(item, operation.operation_id), 200)).toMatchObject({
      status: 'failed',
      code: 'PUBLICATION_CANCELLED',
    });
    expect(await publicationEventCount(item)).toBe(0);
    expect((await send('GET', item.catalogPath)).status).toBe(404);
    expect(await checkout(item, offer)).toEqual({ code: 'OFFER_UNAVAILABLE' });
  }, 15_000);

  it('serializes withdrawal and a new reservation while preserving an existing hold', async () => {
    const item = await paidDraft();
    const operation = await published(item);
    expect(operation.status).toBe('succeeded');
    const offer = (await persistedOffer(item))!;
    const publication = await currentPublication(item);
    const key = randomUUID();
    const original = await checkout(item, offer, key);
    expect(original).toMatchObject({ status: 'awaiting_payment' });
    if ('code' in original) {
      throw new Error('Fixture buyer did not obtain a reservation');
    }
    const second = await actor();
    expect((await unpublish(item, publication, visitor)).status).toBe(404);
    expect((await unpublish(item, { ...publication, publication_id: randomUUID() })).status).toBe(409);
    expect(await persistedOffer(item)).toMatchObject({ active: true });

    let closing: Promise<Response> | undefined;
    let reservation: ReturnType<typeof checkout> | undefined;
    try {
      await commerce.transaction(async (client) => {
        const { rows: [blocker] } = await client.query<{ pid: number }>(
          'SELECT pg_backend_pid() AS pid FROM commerce.departure_inventory WHERE id = $1 FOR UPDATE', [offer.id],
        );
        closing = unpublish(item, publication);
        await waitForLock(client, blocker!.pid, 1);
        reservation = checkout(item, offer, randomUUID(), second);
        await waitForLock(client, blocker!.pid, 2);
      });
      expect(await json(await closing!, 200)).toMatchObject({ publication_id: null });
      expect(await reservation).toEqual({ code: 'OFFER_UNAVAILABLE' });
    }
    finally {
      await Promise.allSettled([closing, reservation]);
    }

    expect(await persistedOffer(item)).toMatchObject({ id: offer.id, active: false, sales_closed_at: expect.any(Date) });
    expect(await checkout(item, offer, key)).toEqual(original);
    expect(await orders.read(buyer(visitor), original.id)).toEqual(original);
    const { rows: [state] } = await commerce.transaction(client => client.query<{ held: number }>(
      `SELECT count(*)::int AS held FROM commerce.seat_reservations
       WHERE inventory_id = $1 AND state = 'held'`, [offer.id],
    ));
    expect(state?.held).toBe(1);
    expect((await send('GET', item.catalogPath)).status).toBe(404);
  }, 15_000);

  it('keeps new reservations closed when the withdrawal loses the Commerce response', async () => {
    const item = await paidDraft();
    expect((await published(item)).status).toBe('succeeded');
    const offer = (await persistedOffer(item))!;
    const publication = await currentPublication(item);
    const key = randomUUID();
    const close = offers.close.bind(offers);
    vi.spyOn(offers, 'close').mockImplementationOnce(async (input) => {
      await close(input);
      throw new Error('Injected withdrawal failure');
    });

    expect(await json(await unpublish(item, publication, owner, key), 503)).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(await currentPublication(item)).toEqual(publication);
    expect(await persistedOffer(item)).toMatchObject({ active: false, sales_closed_at: expect.any(Date) });
    expect(await checkout(item, offer)).toEqual({ code: 'OFFER_UNAVAILABLE' });

    expect(await json(await unpublish(item, publication, owner, key), 200)).toMatchObject({ publication_id: null });
    expect((await send('GET', item.catalogPath)).status).toBe(404);
  }, 15_000);

  it('does not publish when activation acknowledgement arrives after Commerce closed sales', async () => {
    const item = await paidDraft();
    const operation = await json<PublicationOperation>(await item.publish(randomUUID()), 202);
    const activate = offers.activate.bind(offers);
    const injected = vi.spyOn(offers, 'activate').mockImplementationOnce(async (input) => {
      expect(await activate(input)).toBe('active');
      throw new Error('Injected activation acknowledgement failure');
    });
    await freshWorker().runOnce();
    const [offer] = injected.mock.calls[0]!;
    expect(await persistedOffer(item)).toMatchObject({ active: true });
    const publication = await currentPublication(item);
    const close = offers.close.bind(offers);
    vi.spyOn(offers, 'close').mockImplementationOnce(async (input) => {
      await close(input);
      throw new Error('Injected withdrawal failure');
    });

    expect(await json(await unpublish(item, publication), 503)).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(await currentPublication(item)).toEqual(publication);
    expect(await persistedOffer(item)).toMatchObject({ active: false, sales_closed_at: expect.any(Date) });

    await server.app.get(PublicationService).acknowledgePaidOffer(offer, 'active');
    expect((await send('GET', item.catalogPath)).status).toBe(404);
    expect(await publicationEventCount(item)).toBe(0);
    expect(await json(await status(item, operation.operation_id), 200)).toMatchObject({
      status: 'failed',
      code: 'PUBLICATION_CANCELLED',
    });
    expect(await checkout(item, offer)).toEqual({ code: 'OFFER_UNAVAILABLE' });
  }, 15_000);

  it('closes sales when organization requests fill the Commerce connection pool', async () => {
    const item = await paidDraft();
    expect((await published(item)).status).toBe('succeeded');
    const publication = await currentPublication(item);
    const key = randomUUID();
    const organizations = server.app.get(Organizations);
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let acquired = 0;
    const held = Promise.all(Array.from({ length: 9 }, () => organizations.withDepartureAccess(organizationId, owner.id, async () => {
      acquired++;
      await released;
    })));

    try {
      await Promise.race([expect.poll(() => acquired, { timeout: 2_500 }).toBe(9), held]);
      const closed = await json(await unpublish(item, publication, owner, key), 200);
      expect(closed).toMatchObject({ publication_id: null });
      expect(await json(await unpublish(item, publication, owner, key), 200)).toEqual(closed);
    }
    finally {
      release();
      await held;
    }

    expect(await persistedOffer(item)).toMatchObject({ active: false });
  }, 15_000);

  it('closes sales when the publisher switches the trip to private', async () => {
    const item = await paidDraft();
    const operation = await published(item);
    expect(operation.status).toBe('succeeded');
    const offer = (await persistedOffer(item))!;
    const draft = await json<Trip>(await send('GET', item.path + '/draft', owner), 200);

    await json(await send('PATCH', item.path, owner, {
      trip_revision_id: draft.trip_revision_id,
      visibility: 'private',
    }), 200);
    expect(await persistedOffer(item)).toMatchObject({ active: false, sales_closed_at: expect.any(Date) });
    expect(await checkout(item, offer)).toEqual({ code: 'OFFER_UNAVAILABLE' });
    expect((await send('GET', item.catalogPath)).status).toBe(404);
  }, 15_000);

  it('requires publication rights and denies free enrollment on a paid departure', async () => {
    const item = await paidDraft();
    expect((await item.publish(randomUUID(), visitor)).status).toBe(404);
    expect((await send('GET', item.catalogPath)).status).toBe(404);
    expect(await persistedOffer(item)).toBeUndefined();
    const operation = await published(item);
    expect(operation.status).toBe('succeeded');

    for (const admission_mode of ['open', 'request']) {
      const response = await send('POST', item.path + '/applications', visitor, { admission_mode });
      expect(await json(response, 409)).toMatchObject({ code: 'TRIP_APPLICATION_UNAVAILABLE' });
    }
    const roster = await json<{ items: unknown[] }>(await send('GET', item.path + '/roster', owner), 200);
    expect(roster.items).toEqual([]);

    const draft = await json<Trip>(await send('GET', item.path + '/draft', owner), 200);
    expect((await send('POST', item.path + '/archive', owner, { trip_revision_id: draft.trip_revision_id })).status).toBe(404);
    expect(await persistedOffer(item)).toMatchObject({ active: true });
  }, 15_000);
});
