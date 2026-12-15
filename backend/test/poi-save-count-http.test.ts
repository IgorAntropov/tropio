import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
} from 'vitest';
import { PoiSaveCountRefreshWorker } from '../src/profile/poi-save-count-refresh-worker.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import {
  actor,
  categoryId,
  json,
  moderator,
  owner,
  problem,
  send,
  server,
  start,
  unavailable,
  visitor,
  visitorTrip,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
  Position,
  Server,
} from './geo-http-fixture.js';

type Publication = { poi_id: string; workflow_revision_id: string };
type SaveCount = { saved_count_floor: number | null };
type Discussion = { position_revision_id: string };

const cardPath = (poiId: string) => `/pois/${poiId}`;
const publicationPath = (poiId: string) => `${cardPath(poiId)}/publication`;
const saveCountPath = (poiId: string) => `${cardPath(poiId)}/save-count`;
const saveCountContract = saveCountPath('{poiId}');

function assertPublicHeaders(response: Response) {
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('vary') ?? '').not.toMatch(/\bCookie\b/i);
}

async function saveCount(poiId: string, reader?: Actor, instance?: Server) {
  const response = await send('GET', saveCountPath(poiId), reader, undefined, { server: instance });
  assertPublicHeaders(response);
  return json<SaveCount>(response, 200);
}

function saveCountProblem(response: Response, status: number, code: string) {
  assertPublicHeaders(response);
  return problem(response, 'GET', saveCountContract, status, code);
}

async function setBookmark(poiId: string, reader: Actor, saved: boolean) {
  const response = await send('PUT', `/me/saved-pois/${poiId}`, reader, { saved }, { key: false });
  expect(await json(response, 200)).toEqual({ saved });
}

async function newDraft(name: string, position: Position) {
  const source = await json<Poi>(await send('POST', '/pois', owner, {
    category_id: categoryId,
    name,
    position,
    visibility: 'private',
  }), 201);
  return saveDraft(source.poi_id, name, position, null);
}

function saveDraft(poiId: string, name: string, position: Position, workflowRevision: string | null, description?: string) {
  return send('PUT', publicationPath(poiId), owner, {
    category_id: categoryId,
    name,
    position,
    description: description ?? null,
    workflow_revision_id: workflowRevision,
  }).then(response => json<Publication>(response, 200));
}

function transition(publication: Publication, action: 'submit' | 'decide' | 'withdraw') {
  return send('POST', `${publicationPath(publication.poi_id)}/${action}`, action === 'decide' ? moderator : owner, {
    workflow_revision_id: publication.workflow_revision_id,
    ...(action === 'decide' ? { decision: 'approved' } : {}),
  }).then(response => json<Publication>(response, 200));
}

async function approve(publication: Publication) {
  return transition(await transition(publication, 'submit'), 'decide');
}

async function discussion(poiId: string) {
  return json<Discussion>(await send('GET', `${cardPath(poiId)}/discussion`), 200);
}

it('guards the aggregate with the current global publication and validates the public request', async () => {
  const privatePlace = await newDraft('Тропинка в закрытом саду', { lon: 74.1, lat: 54.2 });
  const publicPlace = await approve(await newDraft('Скамья у поляны', { lon: 74.2, lat: 54.2 }));
  const absent = randomUUID();

  for (const reader of [undefined, owner, visitor]) {
    for (const poiId of [privatePlace.poi_id, absent]) {
      await saveCountProblem(await send('GET', saveCountPath(poiId), reader), 404, 'NOT_FOUND');
    }
    expect(await saveCount(publicPlace.poi_id, reader)).toEqual({ saved_count_floor: null });
  }
  await transition(privatePlace, 'submit');
  await saveCountProblem(await send('GET', saveCountPath(privatePlace.poi_id), owner), 404, 'NOT_FOUND');
  await saveCountProblem(await send('GET', saveCountPath('not-a-uuid')), 400, 'INVALID_REQUEST');
  await saveCountProblem(await send('GET', `${saveCountPath(publicPlace.poi_id)}?viewer=${owner.id}`), 400, 'INVALID_REQUEST');
  await saveCountProblem(
    await send('GET', saveCountPath(publicPlace.poi_id), undefined, undefined, { server: unavailable }),
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
});

it('publishes the threshold at most once per UTC day and preserves the snapshot until the next successful refresh', async () => {
  const { poi_id: poiId } = await approve(await newDraft('Смотровая у холма', { lon: 74.3, lat: 54.2 }));
  const bookmarkers = [owner, visitor, ...await Promise.all(Array.from({ length: 8 }, () => actor()))];
  const worker = server.app.get(PoiSaveCountRefreshWorker);
  const replica = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL!, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
    process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!);
  const replicaWorker = replica.app.get(PoiSaveCountRefreshWorker);
  const empty = { saved_count_floor: null };
  const threshold = { saved_count_floor: 10 };
  const tenthBookmarker = bookmarkers.at(-1)!;
  await Promise.all(bookmarkers.slice(0, -1).map(reader => setBookmark(poiId, reader, true)));
  await Promise.all(Array.from({ length: 3 }, () => setBookmark(poiId, visitor, true)));
  expect((await send('PUT', `/trips/${visitorTrip.trip_id}/pois/${poiId}`, visitor)).status).toBe(204);
  const { position_revision_id: positionRevisionId } = await discussion(poiId);
  const discussionQuery = new URLSearchParams({ position_revision_id: positionRevisionId });
  await json(await send('PUT', `${cardPath(poiId)}/like?${discussionQuery}`, visitor), 200);
  await json(await send('POST', `${cardPath(poiId)}/comments?${discussionQuery}`, visitor, { text: 'Вид на долину' }), 201);
  expect(await worker.refresh('2090-02-01')).toBe(true);
  expect(await saveCount(poiId)).toEqual(empty);

  await setBookmark(poiId, tenthBookmarker, true);
  expect(await saveCount(poiId, tenthBookmarker)).toEqual(empty);
  expect(await replicaWorker.refresh('2090-02-01')).toBe(false);
  expect(await saveCount(poiId, undefined, replica)).toEqual(empty);

  const concurrent = await Promise.all([worker.refresh('2090-02-02', 'now'), replicaWorker.refresh('2090-02-02', 'now')]);
  expect(concurrent.toSorted()).toEqual([false, true]);
  for (const reader of [undefined, owner, visitor]) {
    expect(await saveCount(poiId, reader, replica)).toEqual(threshold);
  }
  await expect(unavailable.app.get(PoiSaveCountRefreshWorker).refresh('2090-02-03')).rejects.toThrow();
  expect(await saveCount(poiId)).toEqual(threshold);

  await setBookmark(poiId, tenthBookmarker, false);
  expect(await saveCount(poiId, tenthBookmarker)).toEqual(threshold);
  expect(await worker.refresh('2090-02-01')).toBe(false);
  expect(await saveCount(poiId)).toEqual(threshold);
  expect(await replicaWorker.refresh('2090-02-03')).toBe(true);
  expect(await saveCount(poiId)).toEqual(empty);
}, 35_000);

it('retains the snapshot through public edits and requires a fresh snapshot after reopening or relocating', async () => {
  const position = { lon: 74.4, lat: 54.2 };
  const first = await approve(await newDraft('Тропа к роднику', position));
  const poiId = first.poi_id;
  const { position_revision_id: firstPosition } = await discussion(poiId);
  const bookmarkers = [owner, visitor, ...await Promise.all(Array.from({ length: 8 }, () => actor()))];
  await Promise.all(bookmarkers.map(reader => setBookmark(poiId, reader, true)));
  const worker = server.app.get(PoiSaveCountRefreshWorker);
  const threshold = { saved_count_floor: 10 };
  const empty = { saved_count_floor: null };
  expect(await worker.refresh('2090-02-04', 'now')).toBe(true);
  expect(await saveCount(poiId)).toEqual(threshold);

  const changed = await saveDraft(poiId, 'Тропа к роднику <у холма>', position, first.workflow_revision_id, 'Подъём начинается у ручья');
  const edited = await approve(changed);
  expect(await json(await send('GET', cardPath(poiId)), 200)).toMatchObject({ name: 'Тропа к роднику <у холма>' });
  expect(await saveCount(poiId)).toEqual(threshold);

  const withdrawn = await transition(edited, 'withdraw');
  for (const reader of [undefined, owner]) {
    await saveCountProblem(await send('GET', saveCountPath(poiId), reader), 404, 'NOT_FOUND');
  }
  const restored = await approve(withdrawn);
  expect(restored.poi_id).toBe(poiId);
  expect((await discussion(poiId)).position_revision_id).toBe(firstPosition);
  expect(await saveCount(poiId, owner)).toEqual(empty);
  expect(await worker.refresh('2090-02-04')).toBe(false);
  expect(await saveCount(poiId)).toEqual(empty);
  expect(await worker.refresh('2090-02-05', 'now')).toBe(true);
  expect(await saveCount(poiId)).toEqual(threshold);

  const moved = await saveDraft(poiId, 'Тропа к роднику', { ...position, lon: 74.42 }, restored.workflow_revision_id);
  const pending = await transition(moved, 'submit');
  await saveCountProblem(await send('GET', saveCountPath(poiId)), 404, 'NOT_FOUND');
  await transition(pending, 'decide');
  expect((await discussion(poiId)).position_revision_id).not.toBe(firstPosition);
  expect(await saveCount(poiId)).toEqual(empty);
  expect(await worker.refresh('2090-02-06', 'now')).toBe(true);
  expect(await saveCount(poiId)).toEqual(threshold);
}, 35_000);

it('publishes the highest attained threshold without exposing the exact total', async () => {
  const { poi_id: poiId } = await approve(await newDraft('Подход к северной тропе', { lon: 74.5, lat: 54.2 }));
  const bookmarkers = [owner, visitor, ...await Promise.all(Array.from({ length: 23 }, () => actor()))];
  const worker = server.app.get(PoiSaveCountRefreshWorker);
  for (const reader of bookmarkers.slice(0, -1)) {
    await setBookmark(poiId, reader, true);
  }
  expect(await worker.refresh('2090-02-07', 'now')).toBe(true);
  expect(await saveCount(poiId)).toEqual({ saved_count_floor: 10 });
  await setBookmark(poiId, bookmarkers.at(-1)!, true);
  expect(await worker.refresh('2090-02-08', 'now')).toBe(true);
  expect(await saveCount(poiId)).toEqual({ saved_count_floor: 25 });
}, 35_000);

it('counts fresh bookmarks for the author and includes the tenth bookmark at the exact public age boundary', async () => {
  const { poi_id: poiId } = await approve(await newDraft('Поляна у верхнего ручья', { lon: 74.6, lat: 54.2 }));
  const accounts = [owner, visitor, ...await Promise.all(Array.from({ length: 8 }, () => actor()))];
  await Promise.all(accounts.slice(0, -1).map(account => setBookmark(poiId, account, true)));
  const tenth = accounts.at(-1)!;
  await setBookmark(poiId, tenth, true);
  const worker = server.app.get(PoiSaveCountRefreshWorker);
  expect(await worker.refresh('2090-02-09')).toBe(true);
  expect(await saveCount(poiId)).toEqual({ saved_count_floor: null });
  expect(await json(await send('GET', `/me/pois/${poiId}/statistics`, owner), 200)).toMatchObject({ saves: 10 });

  const database = server.app.get(SocialDatabase);
  const boundary = await database.transaction(async client => (await client.query<{ before: string; exact: string }>(
    `SELECT (saved_at - interval '1 microsecond')::text AS before, saved_at::text AS exact
     FROM social.poi_saves WHERE poi_id = $1 AND user_id = $2`, [poiId, tenth.id],
  )).rows[0]!);
  await setBookmark(poiId, tenth, true);
  expect(await worker.refresh('2090-02-10', boundary.before)).toBe(true);
  expect(await saveCount(poiId)).toEqual({ saved_count_floor: null });
  expect(await worker.refresh('2090-02-11', boundary.exact)).toBe(true);
  expect(await saveCount(poiId)).toEqual({ saved_count_floor: 10 });
}, 35_000);
