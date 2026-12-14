import { randomUUID } from 'node:crypto';
import process from 'node:process';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { PoiTripActivity } from '../src/geo/pois/poi-trip-activity.js';
import { PoiActivityIntake } from '../src/notification/poi-activity-intake.js';
import type { PoiActivityFact } from '../src/poi-activity-fact.js';
import { PoiDiscussionActivity } from '../src/social/poi-discussion-activity.js';
import {
  actor,
  categoryId,
  configureNotificationFixture,
  geoPool,
  json,
  moderator,
  problem,
  send,
  server,
  start,
  trip,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
  Server,
} from './geo-http-fixture.js';

const databaseUrl = process.env.TROPIO_NOTIFICATION_TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('Use test-poi-notifications to provision the Notifications test database');
}
configureNotificationFixture({ databaseUrl, worker: false });

type Publication = { poi_id: string; workflow_revision_id: string };
type Notification = { id: string; kind: string; poi_id: string; poi_name: string; comment_id?: string; created_at: string; read_at: string | null };
type Page = { items: Notification[]; unread_count: number; next_cursor: string | null };
type Settings = { enabled: boolean };

const preferencePath = '/notifications/poi-activity/preferences';
const includePlaces = 'include_poi_activity=true';
const inboxPath = `/notifications?${includePlaces}`;
const readPath = (id: string) => `/notifications/${id}/read?${includePlaces}`;
const revision = (path: string, value: string) => `${path}?position_revision_id=${value}`;

function assertPrivate(response: Response) {
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toMatch(/\bCookie\b/i);
}

async function configure(receiver: Actor, enabled: boolean) {
  const response = await send('PUT', preferencePath, receiver, { enabled }, { key: false });
  assertPrivate(response);
  expect(await json<Settings>(response, 200)).toEqual({ enabled });
}

async function transition(place: Publication, action: 'submit' | 'decide' | 'withdraw', author: Actor) {
  const response = await send('POST', `/pois/${place.poi_id}/publication/${action}`, action === 'decide' ? moderator : author, {
    workflow_revision_id: place.workflow_revision_id,
    ...(action === 'decide' ? { decision: 'approved' } : {}),
  });
  return json<Publication>(response, 200);
}

async function publish(name: string, lon: number, author: Actor) {
  const details = { name, category_id: categoryId, position: { lon, lat: 54.2 } };
  const { poi_id: id } = await json<Poi>(await send('POST', '/pois', author, { ...details, visibility: 'private' }), 201);
  const draft = await json<Publication>(await send('PUT', `/pois/${id}/publication`, author, {
    ...details,
    description: null,
    workflow_revision_id: null,
  }), 200);
  const published = await transition(await transition(draft, 'submit', author), 'decide', author);
  const { position_revision_id: position } = await json<{ position_revision_id: string }>(
    await send('GET', `/pois/${id}/discussion`), 200,
  );
  return {
    id,
    position,
    published,
    name,
  };
}

type Place = Awaited<ReturnType<typeof publish>>;

async function comment(place: Place, user: Actor, key = randomUUID(), message = 'Здесь хорошо остановиться') {
  const response = await send('POST', revision(`/pois/${place.id}/comments`, place.position), user, { text: message }, { key });
  return json<{ id: string }>(response, 201);
}

async function inbox(receiver: Actor, path = inboxPath) {
  const response = await send('GET', path, receiver);
  assertPrivate(response);
  return json<Page>(response, 200);
}

function deliver(instance: Server = server) {
  return instance.app.get(PoiActivityIntake).run();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((fulfill) => {
    resolve = fulfill;
  });
  return { promise, resolve };
}

async function closeActivityDay(place: Place) {
  expect(place.id).toMatch(/^[a-f0-9-]{36}$/u);
  const { rows: [database] } = await geoPool.query<{ name: string }>('SELECT current_database() AS name');
  expect(database?.name).toMatch(/^tropio_poi_notifications_test_[0-9a-f]{16}$/u);
  const composeSqlPath = '../migrations/compose-sql.mjs';
  const { composeSql } = await import(composeSqlPath) as {
    composeSql(sql: string, options: { database: string; transaction: boolean }): string;
  };
  composeSql(`
    UPDATE social.poi_discussion_activity_facts
    SET occurred_at = occurred_at - interval '24 hours'
    WHERE poi_id = '${place.id}' AND kind = 'poi_likes';
    UPDATE geo.poi_trip_activity_facts
    SET occurred_at = occurred_at - interval '24 hours', next_attempt_at = statement_timestamp() - interval '1 minute'
    WHERE poi_id = '${place.id}';
  `, { database: database!.name, transaction: true });
}

it('keeps preferences private, defaults to enabled and validates the input and browser session', async () => {
  const author = await actor();
  const read = await send('GET', preferencePath, author);
  assertPrivate(read);
  expect(await json<Settings>(read, 200)).toEqual({ enabled: true });
  await configure(author, false);
  expect(await json<Settings>(await send('GET', preferencePath, author), 200)).toEqual({ enabled: false });
  expect(await json<Settings>(await send('GET', preferencePath, visitor), 200)).toEqual({ enabled: true });
  for (const [status, code, response] of [
    [401, 'SESSION_REQUIRED', await send('GET', preferencePath)],
    [403, 'CSRF_REJECTED', await send('PUT', preferencePath, author, { enabled: true }, { csrf: '' })],
    [400, 'INVALID_REQUEST', await send('PUT', preferencePath, author, { enabled: 'true' })],
    [400, 'INVALID_REQUEST', await send('PUT', preferencePath, author, { enabled: true, recipient: visitor.id })],
  ] as const) {
    assertPrivate(response);
    await problem(response, status === 401 ? 'GET' : 'PUT', preferencePath, status, code);
  }
}, 60_000);

it('delivers a comment once and emits two independent summaries after UTC day close without exposing either closed trip', async () => {
  const author = await actor();
  const place = await publish('Терраса у лесной тропы', 78.1, author);
  const like = revision(`/pois/${place.id}/like`, place.position);
  for (const user of [visitor, visitor, author]) {
    await json(await send('PUT', like, user), 200);
  }
  const key = randomUUID();
  const first = await comment(place, visitor, key);
  const repeated = await comment(place, visitor, key);
  expect(repeated.id).toBe(first.id);
  await comment(place, author);
  await json(await send('PATCH', revision(`/pois/${place.id}/comments/${first.id}`, place.position), visitor, { text: 'Уточнение о подходе' }), 200);
  const journeys = [await trip(visitor), await trip(visitor), await trip(author)];
  for (const [index, journey] of journeys.entries()) {
    const user = index < 2 ? visitor : author;
    const attach = `/trips/${journey.trip_id}/pois/${place.id}`;
    for (let retry = 0; retry < 2; retry++) {
      expect((await send('PUT', attach, user)).status).toBe(204);
    }
  }
  const replica = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL!, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
    process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!);
  await Promise.all([deliver(), deliver(replica)]);
  const immediate = await inbox(author);
  expect(immediate.unread_count).toBe(1);
  expect(immediate.items).toMatchObject([{
    kind: 'poi_comment',
    comment_id: first.id,
    poi_id: place.id,
    poi_name: place.name,
  }]);

  await closeActivityDay(place);
  await Promise.all([deliver(), deliver(replica)]);
  await deliver();
  const page = await inbox(author);
  expect(page.items.map(({ kind }) => kind).sort()).toEqual(['poi_comment', 'poi_likes', 'poi_trip_additions']);
  expect(page.unread_count).toBe(3);
  const addition = page.items.find(({ kind }) => kind === 'poi_trip_additions')!;
  expect(addition).toEqual({
    id: expect.any(String),
    kind: 'poi_trip_additions',
    poi_id: place.id,
    poi_name: place.name,
    created_at: expect.any(String),
    read_at: null,
  });
  expect(Date.now() - Date.parse(addition.created_at)).toBeLessThan(60_000);
  expect(JSON.stringify(page)).not.toContain(visitor.id);
  for (const { trip_id } of journeys) {
    expect(JSON.stringify(page)).not.toContain(trip_id);
  }
  expect((await inbox(author, '/notifications')).items).toEqual([]);
  expect((await inbox(visitor)).items).toEqual([]);
  expect((await send('PATCH', readPath(addition.id), visitor, {})).status).toBe(404);
  expect((await send('PATCH', `/notifications/${addition.id}/read`, author, {})).status).toBe(404);
  expect((await send('PATCH', readPath(addition.id), author, {})).status).toBe(204);
  const once = (await inbox(author)).items.find(({ id }) => id === addition.id)?.read_at;
  expect(once).toBeTruthy();
  expect((await send('PATCH', readPath(addition.id), author, {})).status).toBe(204);
  expect((await inbox(author)).items.find(({ id }) => id === addition.id)?.read_at).toBe(once);
  const limited = await inbox(author, `${inboxPath}&limit=1`);
  expect(limited.next_cursor).toBeTruthy();
  expect(limited.unread_count).toBe(2);
  expect((await send('PATCH', `/notifications/read?${includePlaces}`, author, {})).status).toBe(204);
  expect(await inbox(author, `${inboxPath}&unread_only=true`)).toMatchObject({ items: [], unread_count: 0 });
}, 60_000);

it('skips waiting events when disabled, keeps history and resumes only for new actions', async () => {
  const author = await actor();
  const place = await publish('Полянка над ручьём', 78.3, author);
  const historical = await comment(place, visitor);
  await deliver();
  const queued = await comment(place, visitor);
  const likePath = revision(`/pois/${place.id}/like`, place.position);
  await json(await send('PUT', likePath, visitor), 200);
  await closeActivityDay(place);
  await configure(author, false);
  const whileDisabled = await comment(place, visitor);
  await configure(author, true);
  const newComment = await comment(place, visitor);
  await deliver();
  const page = await inbox(author);
  expect(page.items.map(item => item.comment_id)).toEqual(expect.arrayContaining([historical.id, newComment.id]));
  expect(page.items).toHaveLength(2);
  expect(page.items.map(item => item.comment_id)).not.toContain(queued.id);
  expect(page.items.map(item => item.comment_id)).not.toContain(whileDisabled.id);
}, 60_000);

it('hides deleted comments and withdrawn places from the list, unread count and direct read', async () => {
  const author = await actor();
  const place = await publish('Вид на старую дорогу', 78.5, author);
  const first = await comment(place, visitor);
  const second = await comment(place, visitor);
  await deliver();
  const page = await inbox(author);
  const old = page.items.find(item => item.comment_id === first.id)!;
  const other = page.items.find(item => item.comment_id === second.id)!;
  const deleted = await send('DELETE', revision(`/pois/${place.id}/comments/${first.id}`, place.position), visitor);
  expect(deleted.status).toBe(204);
  expect((await inbox(author)).items.map(item => item.id)).toEqual([other.id]);
  expect((await inbox(author)).unread_count).toBe(1);
  expect((await send('PATCH', readPath(old.id), author, {})).status).toBe(404);
  const withdrawn = await transition(place.published, 'withdraw', author);
  expect(await inbox(author)).toMatchObject({ items: [], unread_count: 0 });
  expect((await send('PATCH', readPath(other.id), author, {})).status).toBe(404);
  await transition(await transition(withdrawn, 'submit', author), 'decide', author);
  await deliver();
  expect(await inbox(author)).toMatchObject({ items: [], unread_count: 0 });
}, 60_000);

it('skips a like and a trip link withdrawn after the source batch was read', async () => {
  const author = await actor();
  const place = await publish('Каменная площадка у реки', 78.7, author);
  const likePath = revision(`/pois/${place.id}/like`, place.position);
  await json(await send('PUT', likePath, visitor), 200);
  const journey = await trip(visitor);
  expect((await send('PUT', `/trips/${journey.trip_id}/pois/${place.id}`, visitor)).status).toBe(204);
  await closeActivityDay(place);

  const social = server.app.get(PoiDiscussionActivity);
  const geo = server.app.get(PoiTripActivity);
  const readSocial = social.pending.bind(social);
  const readGeo = geo.pending.bind(geo);
  const likesLoaded = deferred<readonly PoiActivityFact[]>();
  const tripsLoaded = deferred<readonly PoiActivityFact[]>();
  const release = deferred<void>();
  vi.spyOn(social, 'pending').mockImplementationOnce(async () => {
    const batch = await readSocial();
    likesLoaded.resolve(batch);
    await release.promise;
    return batch;
  });
  vi.spyOn(geo, 'pending').mockImplementationOnce(async (ready) => {
    const batch = await readGeo(ready);
    tripsLoaded.resolve(batch);
    await release.promise;
    return batch;
  });
  const processing = deliver();
  try {
    const [likes, trips] = await Promise.all([likesLoaded.promise, tripsLoaded.promise]);
    expect(likes).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'poi_likes', poiId: place.id })]));
    expect(trips).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'poi_trip_additions', poiId: place.id })]));
    await json(await send('DELETE', likePath, visitor), 200);
    await geoPool.query('INSERT INTO geo.trip_poi_hides (trip_id, poi_id) VALUES ($1, $2)', [journey.trip_id, place.id]);
  }
  finally {
    release.resolve();
    try {
      await processing;
    }
    finally {
      vi.restoreAllMocks();
    }
  }
  expect(await inbox(author)).toMatchObject({ items: [], unread_count: 0 });
}, 60_000);
