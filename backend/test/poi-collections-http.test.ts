import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
} from 'vitest';
import {
  actor,
  categoryId,
  json,
  moderator,
  owner,
  problem,
  send,
  unavailable,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
  Position,
} from './geo-http-fixture.js';

type Publication = { poi_id: string; workflow_revision_id: string };
type Collection = { collection_id: string; name: string };
type Page<T> = { items: T[]; next_cursor: string | null };
type Places = Page<Poi & { position: Position }> & { collection: Collection };
type RemovalConflict = { code: string; status: number; request_id: string; collection_count: number; removal_confirmation: string };

const collections = '/me/poi-collections';
const collectionContract = `${collections}/{collectionId}`;
const placesContract = `${collectionContract}/places`;
const memberContract = `${placesContract}/{poiId}`;
const placeCollection = (id: string) => `${collections}/${id}`;
const members = (id: string) => `${placeCollection(id)}/places`;
const member = (id: string, poiId: string) => `${members(id)}/${poiId}`;
const bookmark = (poiId: string) => `/me/saved-pois/${poiId}`;
const publicationPath = (poiId: string) => `/pois/${poiId}/publication`;

function privateHeaders(response: Response) {
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toMatch(/\bCookie\b/i);
  expect(response.headers.get('x-request-id')).toBeTruthy();
}

async function create(viewer: Actor, name: string, key?: string) {
  const response = await send('POST', collections, viewer, { name }, { key });
  privateHeaders(response);
  return json<Collection>(response, 201);
}

async function page<T>(path: string, viewer: Actor) {
  const response = await send('GET', path, viewer);
  privateHeaders(response);
  return json<T>(response, 200);
}

async function noContent(response: Response) {
  expect(response.status, await response.text()).toBe(204);
  privateHeaders(response);
}

async function savePlace(viewer: Actor, poiId: string) {
  expect(await json(await send('PUT', bookmark(poiId), viewer, { saved: true }), 200)).toEqual({ saved: true });
}

async function removalWarning(viewer: Actor, poiId: string, count: number, previous?: string) {
  const response = await send('PUT', bookmark(poiId), viewer, {
    saved: false,
    ...(previous && { removal_confirmation: previous }),
  });
  privateHeaders(response);
  expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  const conflict = await json<RemovalConflict>(response, 409);
  expect(conflict).toMatchObject({
    code: 'POI_SAVE_COLLECTIONS_CHANGED',
    status: 409,
    request_id: response.headers.get('x-request-id'),
    collection_count: count,
    removal_confirmation: expect.stringMatching(/^\S+$/),
  });
  return conflict.removal_confirmation;
}

async function saveDraft(poiId: string, name: string, position: Position, revision: string | null) {
  return json<Publication>(await send('PUT', publicationPath(poiId), owner, {
    category_id: categoryId,
    name,
    position,
    description: null,
    workflow_revision_id: revision,
  }), 200);
}

async function publish(draft: Publication) {
  const path = publicationPath(draft.poi_id);
  const submitted = await json<Publication>(await send('POST', `${path}/submit`, owner, {
    workflow_revision_id: draft.workflow_revision_id,
  }), 200);
  return json<Publication>(await send('POST', `${path}/decide`, moderator, {
    workflow_revision_id: submitted.workflow_revision_id,
    decision: 'approved',
  }), 200);
}

async function publishedPlace(name: string, lon: number) {
  const position = { lon, lat: 54.2 };
  const { poi_id: id } = await json<Poi>(await send('POST', '/pois', owner, {
    category_id: categoryId,
    name,
    position,
    visibility: 'private',
  }), 201);
  const publication = await publish(await saveDraft(id, name, position, null));
  return { id, position, publication };
}

it('creates idempotently and validates names without changing plain text', async () => {
  const viewer = await actor();
  const key = randomUUID();
  const name = '<Видовые точки>';
  const first = await create(viewer, `  ${name}  `, key);
  expect(first).toEqual({ collection_id: expect.any(String), name });
  expect(await create(viewer, name, key)).toEqual(first);
  await problem(await send('POST', collections, viewer, { name: 'Мосты' }, { key }),
    'POST', collections, 409, 'IDEMPOTENCY_KEY_REUSED');
  for (const invalid of [{ name: '   ' }, { name: 'А'.repeat(81) }, { name, owner_user_id: owner.id }]) {
    await problem(await send('POST', collections, viewer, invalid), 'POST', collections, 400, 'INVALID_REQUEST');
  }
  const renamed = await json<Collection>(await send('PATCH', placeCollection(first.collection_id), viewer, { name: 'Виды Томи' }), 200);
  expect(renamed).toEqual({ ...first, name: 'Виды Томи' });
  expect(await create(viewer, name, key)).toEqual(renamed);
  expect(await page<Page<Collection>>(collections, viewer)).toEqual({ items: [renamed], next_cursor: null });
  await noContent(await send('DELETE', placeCollection(first.collection_id), viewer));
  await problem(await send('POST', collections, viewer, { name }, { key }), 'POST', collections, 404, 'NOT_FOUND');
  expect(await page<Page<Collection>>(collections, viewer)).toEqual({ items: [], next_cursor: null });
});

it('checks sessions, mutation protection and ownership before resolving nested places', async () => {
  const viewer = await actor();
  const { collection_id: id } = await create(viewer, 'Только мои места');
  const { id: poiId } = await publishedPlace('Вид на песчаный берег', 50.3);
  await savePlace(viewer, poiId);
  const guest = await send('GET', collections);
  privateHeaders(guest);
  await problem(guest, 'GET', collections, 401, 'SESSION_REQUIRED');
  await problem(await send('GET', members(id)), 'GET', placesContract, 401, 'SESSION_REQUIRED');
  await problem(await send('POST', collections, viewer, { name: 'Лес' }, { csrf: 'invalid' }),
    'POST', collections, 403, 'CSRF_REJECTED');
  await problem(await send('POST', collections, viewer, { name: 'Лес' }, { origin: 'https://other.example.test' }),
    'POST', collections, 403, 'CSRF_REJECTED');
  await problem(await send('PUT', member(id, poiId), viewer, undefined, { csrf: 'invalid' }),
    'PUT', memberContract, 403, 'CSRF_REJECTED');
  await problem(await send('GET', members('invalid'), viewer), 'GET', placesContract, 400, 'INVALID_REQUEST');
  const foreign = await send('GET', members(id), owner);
  privateHeaders(foreign);
  await problem(foreign, 'GET', placesContract, 404, 'NOT_FOUND');
  await problem(await send('PATCH', placeCollection(id), owner, { name: 'Чужое' }), 'PATCH', collectionContract, 404, 'NOT_FOUND');
  await problem(await send('DELETE', placeCollection(id), owner), 'DELETE', collectionContract, 404, 'NOT_FOUND');
  for (const hidden of [poiId, randomUUID()]) {
    await problem(await send('PUT', member(id, hidden), owner), 'PUT', memberContract, 404, 'NOT_FOUND');
    await problem(await send('DELETE', member(id, hidden), owner), 'DELETE', memberContract, 404, 'NOT_FOUND');
  }
  const own = await create(owner, 'Папка без этой закладки');
  await problem(await send('PUT', member(own.collection_id, poiId), owner), 'PUT', memberContract, 404, 'NOT_FOUND');
  expect((await page<Places>(members(id), viewer)).items).toEqual([]);
}, 20_000);

it('keeps bookmarks when collections are removed and gates atomic unsave on a fresh membership set', async () => {
  const viewer = await actor();
  const { id: poiId } = await publishedPlace('Мыс над рекой', 52.3);
  await savePlace(viewer, poiId);
  const { collection_id: first } = await create(viewer, 'Летом');
  const { collection_id: second } = await create(viewer, 'Осенью');
  const { collection_id: third } = await create(viewer, 'Зимой');
  await Promise.all([send('PUT', member(first, poiId), viewer), send('PUT', member(first, poiId), viewer)]).then(
    responses => Promise.all(responses.map(noContent)),
  );
  await noContent(await send('PUT', member(second, poiId), viewer));
  expect((await page<Places>(members(first), viewer)).items.map(item => item.poi_id)).toEqual([poiId]);

  const old = await removalWarning(viewer, poiId, 2);
  await noContent(await send('DELETE', placeCollection(first), viewer));
  expect(await page(bookmark(poiId), viewer)).toEqual({ saved: true });
  await noContent(await send('PUT', member(third, poiId), viewer));
  const fresh = await removalWarning(viewer, poiId, 2, old);
  expect(fresh).not.toBe(old);
  expect((await page<Places>(members(second), viewer)).items).toHaveLength(1);
  expect((await page<Places>(members(third), viewer)).items).toHaveLength(1);

  const remove = (token: string) => send('PUT', bookmark(poiId), viewer, { saved: false, removal_confirmation: token });
  expect(await json(await remove(fresh), 200)).toEqual({ saved: false });
  expect(await json(await remove(fresh), 200)).toEqual({ saved: false });
  expect(await page(bookmark(poiId), viewer)).toEqual({ saved: false });
  expect((await page<Places>(members(second), viewer)).items).toEqual([]);
  expect((await page<Places>(members(third), viewer)).items).toEqual([]);

  await savePlace(viewer, poiId);
  await noContent(await send('PUT', member(second, poiId), viewer));
  await noContent(await send('PUT', member(third, poiId), viewer));
  const recreated = await removalWarning(viewer, poiId, 2, fresh);
  expect(recreated).not.toBe(fresh);
  expect(await page(bookmark(poiId), viewer)).toEqual({ saved: true });
  await noContent(await send('DELETE', member(second, poiId), viewer));
  await noContent(await send('DELETE', member(second, poiId), viewer));
  expect(await page(bookmark(poiId), viewer)).toEqual({ saved: true });
  expect((await page<Places>(members(third), viewer)).items).toHaveLength(1);
  await noContent(await send('DELETE', member(third, poiId), viewer));
  const empty = await removalWarning(viewer, poiId, 0, recreated);
  expect(empty).not.toBe(recreated);
  expect(await page(bookmark(poiId), viewer)).toEqual({ saved: true });
  expect(await json(await remove(empty), 200)).toEqual({ saved: false });
}, 20_000);

it('serializes a confirmed unsave against a concurrent collection addition', async () => {
  const viewer = await actor();
  const { id: poiId } = await publishedPlace('Вход в речную долину', 53.3);
  const first = await create(viewer, 'Долины');
  const second = await create(viewer, 'Реки');
  await savePlace(viewer, poiId);
  await noContent(await send('PUT', member(first.collection_id, poiId), viewer));
  const confirmation = await removalWarning(viewer, poiId, 1);

  const [addition, removal] = await Promise.all([
    send('PUT', member(second.collection_id, poiId), viewer),
    send('PUT', bookmark(poiId), viewer, { saved: false, removal_confirmation: confirmation }),
  ]);
  if (addition.status === 204) {
    await noContent(addition);
    const updated = await json<RemovalConflict>(removal, 409);
    expect(updated).toMatchObject({ code: 'POI_SAVE_COLLECTIONS_CHANGED', collection_count: 2 });
    expect(updated.removal_confirmation).not.toBe(confirmation);
    expect(await page(bookmark(poiId), viewer)).toEqual({ saved: true });
    expect((await page<Places>(members(first.collection_id), viewer)).items).toHaveLength(1);
    expect((await page<Places>(members(second.collection_id), viewer)).items).toHaveLength(1);
  }
  else {
    await problem(addition, 'PUT', memberContract, 404, 'NOT_FOUND');
    expect(await json(removal, 200)).toEqual({ saved: false });
    expect(await page(bookmark(poiId), viewer)).toEqual({ saved: false });
    expect((await page<Places>(members(first.collection_id), viewer)).items).toEqual([]);
    expect((await page<Places>(members(second.collection_id), viewer)).items).toEqual([]);
  }
}, 20_000);

it('pages visible places and preserves membership across revocation and approval of a new position', async () => {
  const viewer = await actor();
  const first = await create(viewer, 'Избранные берега');
  const alternate = await create(viewer, 'Другие берега');
  const path = members(first.collection_id);
  const old = await publishedPlace('Каменная заводь', 54.3);
  const hidden = await publishedPlace('Песчаная заводь', 55.3);
  const recent = await publishedPlace('Тихий берег', 56.3);
  for (const place of [old, hidden, recent]) {
    await savePlace(viewer, place.id);
    await noContent(await send('PUT', member(first.collection_id, place.id), viewer));
  }
  const withdrawn = await json<Publication>(await send('POST', `${publicationPath(hidden.id)}/withdraw`, owner, {
    workflow_revision_id: hidden.publication.workflow_revision_id,
  }), 200);
  const head = await page<Places>(`${path}?limit=1`, viewer);
  expect(head.collection).toEqual(first);
  expect(head.items.map(item => item.poi_id)).toEqual([recent.id]);
  expect(head.next_cursor).toBeTruthy();
  const next = `${path}?limit=1&cursor=${encodeURIComponent(head.next_cursor!)}`;
  const failed = await send('GET', next, viewer, undefined, { server: unavailable });
  privateHeaders(failed);
  await problem(failed, 'GET', placesContract, 503, 'DEPENDENCY_UNAVAILABLE');
  const tail = await page<Places>(next, viewer);
  expect(tail.items.map(item => item.poi_id)).toEqual([old.id]);
  expect(tail.next_cursor).toBeNull();
  await problem(await send('GET', `${members(alternate.collection_id)}?cursor=${encodeURIComponent(head.next_cursor!)}`, viewer),
    'GET', placesContract, 400, 'INVALID_REQUEST');
  await problem(await send('GET', `${path}?cursor=${encodeURIComponent(head.next_cursor!)}`, owner),
    'GET', placesContract, 404, 'NOT_FOUND');

  const position = { ...hidden.position, lon: hidden.position.lon + 0.06 };
  await publish(await saveDraft(hidden.id, 'Песчаная заводь', position, withdrawn.workflow_revision_id));
  const restored = await page<Places>(path, viewer);
  expect(restored.items.map(item => item.poi_id)).toEqual([recent.id, hidden.id, old.id]);
  expect(restored.items[1]?.position).toEqual(position);
}, 20_000);
