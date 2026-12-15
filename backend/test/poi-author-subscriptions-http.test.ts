import { randomUUID } from 'node:crypto';
import process from 'node:process';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { NotificationDatabase } from '../src/notification/notification-database.js';
import { PoiAuthorSubscriptionIntake } from '../src/notification/poi-author-subscription-intake.js';
import { PoiAuthorSubscriptions } from '../src/social/poi-author-subscriptions.js';
import {
  actor,
  categoryId,
  configureNotificationFixture,
  geoPool,
  json,
  moderator,
  send,
  server,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
} from './geo-http-fixture.js';

const databaseUrl = process.env.TROPIO_NOTIFICATION_TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('Use test-poi-author-subscriptions to provision the Notifications test database');
}
configureNotificationFixture({ databaseUrl, worker: false });

type Publication = { poi_id: string; workflow_revision_id: string };
type SubscriptionState = { subscribed: boolean };
type SubscriptionsPage = { items: { author_id: string }[]; next_cursor: string | null };
type InboxItem = { id: string; kind: string; poi_id: string; poi_name: string; author_name: string; read_at: string | null };
type Inbox = { items: InboxItem[]; unread_count: number };

const subscriptionsPath = '/me/poi-author-subscriptions';
const preferencesPath = '/notifications/poi-author-subscriptions/preferences';
const include = 'include_poi_author_subscriptions=true';
const subscriptionPath = (authorId: string) => `${subscriptionsPath}/${authorId}`;
const readPath = (id: string) => `/notifications/${id}/read?${include}`;

function privateResponse(response: Response) {
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toMatch(/\bCookie\b/i);
}

async function subscription(subscriber: Actor, author: Actor, subscribed: boolean) {
  const response = await send('PUT', subscriptionPath(author.id), subscriber, { subscribed }, { key: false });
  privateResponse(response);
  expect(await json<SubscriptionState>(response, 200)).toEqual({ subscribed });
}

async function preferences(subscriber: Actor, enabled: boolean) {
  const response = await send('PUT', preferencesPath, subscriber, { enabled }, { key: false });
  privateResponse(response);
  expect(await json(response, 200)).toEqual({ enabled });
}

async function transition(place: Publication, action: 'submit' | 'decide' | 'withdraw', author: Actor) {
  return json<Publication>(await send('POST', `/pois/${place.poi_id}/publication/${action}`, action === 'decide' ? moderator : author, {
    workflow_revision_id: place.workflow_revision_id,
    ...(action === 'decide' ? { decision: 'approved' } : {}),
  }), 200);
}

async function submit(author: Actor, name: string, lon: number) {
  const details = { name, category_id: categoryId, position: { lon, lat: 54.2 } };
  const { poi_id: id } = await json<Poi>(await send('POST', '/pois', author, { ...details, visibility: 'private' }), 201);
  const draft = await json<Publication>(await send('PUT', `/pois/${id}/publication`, author, {
    ...details,
    description: null,
    workflow_revision_id: null,
  }), 200);
  return transition(draft, 'submit', author);
}

async function publish(author: Actor, name: string, lon: number) {
  return transition(await submit(author, name, lon), 'decide', author);
}

async function inbox(subscriber: Actor, query = include) {
  const response = await send('GET', `/notifications?${query}`, subscriber);
  privateResponse(response);
  return json<Inbox>(response, 200);
}

function deliver() {
  return server.app.get(PoiAuthorSubscriptionIntake).run();
}

it('keeps state, preferences and cursors private and protects mutations', async () => {
  const subscriber = await actor();
  const author = await actor();
  const anotherAuthor = await actor();
  const otherSubscriber = await actor();
  for (const [status, code, response] of [
    [401, 'SESSION_REQUIRED', await send('GET', subscriptionsPath)],
    [401, 'SESSION_REQUIRED', await send('GET', preferencesPath)],
    [403, 'CSRF_REJECTED', await send('PUT', subscriptionPath(author.id), subscriber, { subscribed: true }, { csrf: '' })],
    [403, 'CSRF_REJECTED', await send('PUT', preferencesPath, subscriber, { enabled: false }, { origin: 'https://other.example.test' })],
    [404, 'NOT_FOUND', await send('PUT', subscriptionPath(subscriber.id), subscriber, { subscribed: true })],
    [404, 'NOT_FOUND', await send('PUT', subscriptionPath(randomUUID()), subscriber, { subscribed: true })],
  ] as const) {
    privateResponse(response);
    expect(await json(response, status)).toMatchObject({ code });
  }
  expect(await json(await send('GET', preferencesPath, subscriber), 200)).toEqual({ enabled: true });
  await preferences(subscriber, false);
  expect(await json(await send('GET', preferencesPath, otherSubscriber), 200)).toEqual({ enabled: true });
  await subscription(subscriber, author, true);
  await subscription(subscriber, anotherAuthor, true);
  expect(await json(await send('GET', subscriptionPath(author.id), otherSubscriber), 200)).toEqual({ subscribed: false });
  const first = await json<SubscriptionsPage>(await send('GET', `${subscriptionsPath}?limit=1`, subscriber), 200);
  expect(first.items).toMatchObject([{ author_id: anotherAuthor.id }]);
  expect(first.next_cursor).toBeTruthy();
  const after = `${subscriptionsPath}?limit=1&cursor=${encodeURIComponent(first.next_cursor!)}`;
  expect(await json(await send('GET', after, subscriber), 200)).toMatchObject({
    items: [{ author_id: author.id }],
    next_cursor: null,
  });
  const foreignCursor = await send('GET', after, otherSubscriber);
  privateResponse(foreignCursor);
  expect(await json(foreignCursor, 400)).toMatchObject({ code: 'INVALID_REQUEST' });
}, 60_000);

it('delivers once on first publication and hides withdrawn history even after approval of a new epoch', async () => {
  const author = await actor();
  const first = await actor();
  const late = await actor();
  const existing = await publish(author, 'До начала подписки', 78.1);
  await subscription(first, author, true);
  const name = '<Смотровая> у реки';
  const submitted = await submit(author, name, 78.2);
  await deliver();
  expect(await inbox(first)).toMatchObject({ items: [], unread_count: 0 });
  const place = await transition(submitted, 'decide', author);
  await subscription(late, author, true);
  await Promise.all([deliver(), deliver()]);
  await deliver();
  const previous = await inbox(first);
  expect(previous.unread_count).toBe(1);
  expect(previous.items).toHaveLength(1);
  const [record] = previous.items;
  expect(record).toMatchObject({
    id: expect.any(String),
    kind: 'poi_author_first_publication',
    poi_id: place.poi_id,
    poi_name: name,
    author_name: expect.any(String),
    read_at: null,
  });
  expect(record).not.toHaveProperty('author_user_id');
  expect(record).not.toHaveProperty('public_epoch');
  expect(record?.poi_id).not.toBe(existing.poi_id);
  expect(await inbox(first, 'limit=20')).toMatchObject({ items: [], unread_count: 0 });
  expect(await inbox(late)).toMatchObject({ items: [], unread_count: 0 });
  expect((await send('PATCH', readPath(record!.id), late, {})).status).toBe(404);

  await subscription(first, author, false);
  expect(await inbox(first)).toEqual(previous);
  expect((await send('PATCH', readPath(record!.id), first, {})).status).toBe(204);
  expect(await inbox(first)).toMatchObject({ items: [{ id: record!.id, read_at: expect.any(String) }], unread_count: 0 });
  const withdrawn = await transition(place, 'withdraw', author);
  expect(await inbox(first)).toMatchObject({ items: [], unread_count: 0 });
  expect((await send('PATCH', readPath(record!.id), first, {})).status).toBe(404);
  await transition(await transition(withdrawn, 'submit', author), 'decide', author);
  await deliver();
  expect(await inbox(first)).toMatchObject({ items: [], unread_count: 0 });
  expect(await inbox(late)).toMatchObject({ items: [], unread_count: 0 });
}, 60_000);

it('suppresses queued publications through mute and resubscription and delivers future ones', async () => {
  const author = await actor();
  const mute = await actor();
  const renewed = await actor();
  const unchanged = await actor();
  await subscription(mute, author, true);
  await subscription(renewed, author, true);
  await subscription(unchanged, author, true);
  const queued = await publish(author, 'Место до изменений', 78.3);
  await preferences(mute, false);
  await subscription(renewed, author, false);
  const disabled = await publish(author, 'Место во время паузы', 78.4);
  await preferences(mute, true);
  await subscription(renewed, author, true);
  await subscription(unchanged, author, true);
  const future = await publish(author, 'Место после включения', 78.5);
  await deliver();
  expect((await inbox(mute)).items.map(item => item.poi_id)).toEqual([future.poi_id]);
  expect((await inbox(renewed)).items.map(item => item.poi_id)).toEqual([future.poi_id]);
  expect((await inbox(unchanged)).items.map(item => item.poi_id).sort())
    .toEqual([queued.poi_id, disabled.poi_id, future.poi_id].sort());
}, 60_000);

it('expires pending notification jobs at seven days without preventing newer delivery', async () => {
  const author = await actor();
  const subscriber = await actor();
  await subscription(subscriber, author, true);
  const expired = await publish(author, 'Место с просроченной доставкой', 78.6);
  const fresh = await publish(author, 'Место со свежей публикацией', 78.7);
  const { rows: [database] } = await geoPool.query<{ name: string }>('SELECT current_database() AS name');
  expect(database?.name).toMatch(/^tropio_poi_author_subscriptions_test_[0-9a-f]{16}$/u);
  expect(expired.poi_id).toMatch(/^[a-f0-9-]{36}$/u);
  const composeSqlPath = '../migrations/compose-sql.mjs';
  const { composeSql } = await import(composeSqlPath) as {
    composeSql(sql: string, options: { database: string; transaction: boolean }): string;
  };
  composeSql(`UPDATE geo.poi_author_publication_facts SET first_published_at = clock_timestamp() - interval '168 hours'
    WHERE poi_id = '${expired.poi_id}';`, { database: database!.name, transaction: true });
  await deliver();
  expect((await inbox(subscriber)).items.map(item => item.poi_id)).toEqual([fresh.poi_id]);
}, 60_000);

it('resumes a publication after a committed recipient page without duplicating its history', async () => {
  const author = await actor();
  const subscriptions = server.app.get(PoiAuthorSubscriptions);
  const recipients = Array.from({ length: 41 }, () => randomUUID()).sort();
  for (const userId of recipients) {
    await subscriptions.set({ userId, confirmSession: async () => undefined }, author.id, true);
  }
  const place = await publish(author, 'Место для большой подписки', 78.8);
  const database = server.app.get(NotificationDatabase);
  const transaction = database.transaction.bind(database);
  const job = async () => (await transaction(client => client.query<{ after_subscriber_id: string | null; outcome: string | null }>(
    'SELECT after_subscriber_id, outcome FROM notification.poi_author_publication_jobs WHERE poi_id = $1',
    [place.poi_id],
  ))).rows[0];
  const history = async () => (await transaction(client => client.query<{ id: string; recipient_user_id: string; created_at: Date }>(
    `SELECT id, recipient_user_id, created_at FROM notification.poi_notifications
     WHERE poi_id = $1 AND kind = 'poi_author_first_publication' ORDER BY recipient_user_id`,
    [place.poi_id],
  ))).rows;
  let interrupted = false;
  const stopAfterFirstPage = vi.spyOn(database, 'transaction').mockImplementation(async (run) => {
    if (interrupted) {
      throw new Error('Interrupted after the recipient checkpoint');
    }
    const result = await transaction(run);
    const saved = await job();
    interrupted = Boolean(saved?.after_subscriber_id && saved.outcome === null);
    return result;
  });
  try {
    await expect(deliver()).rejects.toThrow('Interrupted after the recipient checkpoint');
  }
  finally {
    stopAfterFirstPage.mockRestore();
  }
  const partial = await history();
  expect(partial.map(item => item.recipient_user_id)).toEqual(recipients.slice(0, 32));
  expect(await job()).toMatchObject({ after_subscriber_id: recipients[31], outcome: null });
  await deliver();
  await deliver();
  const complete = await history();
  expect(complete.map(item => item.recipient_user_id)).toEqual(recipients);
  expect(complete.slice(0, partial.length)).toEqual(partial);
  expect(await job()).toMatchObject({ after_subscriber_id: recipients.at(-1), outcome: 'completed' });
}, 60_000);
