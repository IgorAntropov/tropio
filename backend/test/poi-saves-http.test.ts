import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { PoiSaves } from '../src/social/poi-saves.js';
import {
  actor,
  categoryId,
  geoPool,
  json,
  moderator,
  owner,
  problem,
  send,
  server,
  unavailable,
  visitor,
  visitorTrip,
} from './geo-http-fixture.js';
import type {
  Actor,
  Method,
  Poi,
  Position,
  Server,
} from './geo-http-fixture.js';

type Publication = { poi_id: string; workflow_revision_id: string };
type PublicPoi = Pick<Poi, 'poi_id' | 'name' | 'media'> & { position: Position; description?: string };
type Page = { items: PublicPoi[]; next_cursor: string | null };
type SaveState = { saved: boolean };
type Discussion = { position_revision_id: string; metrics: { likes: number; comments: number; liked: boolean } };

const collection = '/me/saved-pois';
const itemContract = `${collection}/{poiId}`;
const itemPath = (poiId: string) => `${collection}/${poiId}`;
const cardPath = (poiId: string) => `/pois/${poiId}`;
const publicationPath = (poiId: string) => `${cardPath(poiId)}/publication`;
const emptyPage = { items: [], next_cursor: null };
const zeroMetrics = { likes: 0, comments: 0, liked: false };

function assertPrivate(response: Response) {
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toMatch(/\bCookie\b/i);
}

function privateJson<T>(response: Response) {
  assertPrivate(response);
  return json<T>(response, 200);
}

function privateProblem(response: Response, method: Method, path: string, status: number, code: string) {
  assertPrivate(response);
  return problem(response, method, path, status, code);
}

const list = (reader: Actor, query?: Record<string, string>) =>
  send('GET', query ? `${collection}?${new URLSearchParams(query)}` : collection, reader).then(response => privateJson<Page>(response));
const read = (poiId: string, reader: Actor) =>
  send('GET', itemPath(poiId), reader).then(response => privateJson<SaveState>(response));
const set = (poiId: string, reader: Actor, saved: boolean, server?: Server) =>
  send('PUT', itemPath(poiId), reader, { saved }, { key: false, server }).then(response => privateJson<SaveState>(response));
const discussion = (poiId: string, reader?: Actor) =>
  send('GET', `${cardPath(poiId)}/discussion`, reader).then(response => json<Discussion>(response, 200));

async function newDraft(name: string, lon: number) {
  const position = { lon, lat: 54.2 };
  const source = await json<Poi>(await send('POST', '/pois', owner, {
    category_id: categoryId,
    name,
    position,
    visibility: 'private',
  }), 201);
  return {
    draft: await saveDraft(source.poi_id, name, position, null),
    position,
  };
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

function submit(draft: Publication) {
  return send('POST', `${publicationPath(draft.poi_id)}/submit`, owner, {
    workflow_revision_id: draft.workflow_revision_id,
  }).then(response => json<Publication>(response, 200));
}

function approve(submission: Publication) {
  return send('POST', `${publicationPath(submission.poi_id)}/decide`, moderator, {
    workflow_revision_id: submission.workflow_revision_id,
    decision: 'approved',
  }).then(response => json<Publication>(response, 200));
}

function withdraw(publication: Publication) {
  return send('POST', `${publicationPath(publication.poi_id)}/withdraw`, owner, {
    workflow_revision_id: publication.workflow_revision_id,
  }).then(response => json<Publication>(response, 200));
}

async function publishedPlace(name: string, lon: number) {
  const { draft, position } = await newDraft(name, lon);
  return { publication: await approve(await submit(draft)), position };
}

it('requires a current session and CSRF-protected writes and validates only bookmark inputs', async () => {
  const { publication: { poi_id: poiId } } = await publishedPlace('Арка у тихого двора', 77.1);
  await privateProblem(await send('GET', collection), 'GET', collection, 401, 'SESSION_REQUIRED');
  await privateProblem(await send('GET', itemPath(poiId)), 'GET', itemContract, 401, 'SESSION_REQUIRED');
  await privateProblem(await send('PUT', itemPath(poiId), undefined, { saved: true }), 'PUT', itemContract, 401, 'SESSION_REQUIRED');
  await privateProblem(await send('PUT', itemPath(poiId), visitor, { saved: true }, { csrf: 'invalid' }),
    'PUT', itemContract, 403, 'CSRF_REJECTED');
  await privateProblem(await send('PUT', itemPath(poiId), visitor, { saved: true }, { origin: 'https://other.example.test' }),
    'PUT', itemContract, 403, 'CSRF_REJECTED');
  for (const body of [undefined, {}, { saved: 'true' }, { saved: true, user_id: owner.id }]) {
    await privateProblem(await send('PUT', itemPath(poiId), visitor, body), 'PUT', itemContract, 400, 'INVALID_REQUEST');
  }
  for (const suffix of ['limit=0', 'limit=101', 'limit=1.5', 'cursor=invalid']) {
    await privateProblem(await send('GET', `${collection}?${suffix}`, visitor), 'GET', collection, 400, 'INVALID_REQUEST');
  }
  await privateProblem(await send('GET', itemPath('invalid'), visitor), 'GET', itemContract, 400, 'INVALID_REQUEST');
  await privateProblem(await send('PUT', itemPath('invalid'), visitor, { saved: true }), 'PUT', itemContract, 400, 'INVALID_REQUEST');
  expect(await read(poiId, visitor)).toEqual({ saved: false });
  expect(await list(visitor)).toEqual(emptyPage);
});

it('deduplicates parallel saves, isolates accounts, and keeps bookmarks independent from discussion and trip use', async () => {
  const { publication: { poi_id: poiId } } = await publishedPlace('Перила вдоль ручья', 77.2);
  const expectedCard = await json<PublicPoi>(await send('GET', cardPath(poiId)), 200);
  const { position_revision_id: positionRevision, metrics } = await discussion(poiId);
  expect(metrics).toEqual(zeroMetrics);
  expect(await Promise.all(Array.from({ length: 5 }, () => set(poiId, visitor, true))))
    .toEqual(Array.from({ length: 5 }, () => ({ saved: true })));
  expect(await set(poiId, visitor, true)).toEqual({ saved: true });
  expect(await list(visitor)).toEqual({ items: [expectedCard], next_cursor: null });
  expect(await read(poiId, visitor)).toEqual({ saved: true });
  expect(await read(poiId, owner)).toEqual({ saved: false });
  expect(await list(owner)).toEqual(emptyPage);
  expect((await discussion(poiId)).metrics).toEqual(zeroMetrics);

  const tripPlaces = `/pois?scope=trip&trip_id=${visitorTrip.trip_id}`;
  expect((await json<Page>(await send('GET', tripPlaces, visitor), 200)).items).toEqual([]);
  expect((await send('PUT', `/trips/${visitorTrip.trip_id}/pois/${poiId}`, visitor)).status).toBe(204);
  const discussionQuery = new URLSearchParams({ position_revision_id: positionRevision });
  await json(await send('PUT', `${cardPath(poiId)}/like?${discussionQuery}`, visitor), 200);
  await json(await send('POST', `${cardPath(poiId)}/comments?${discussionQuery}`, visitor, { text: 'Тропа вдоль ручья' }), 201);
  expect(await set(poiId, owner, true)).toEqual({ saved: true });
  expect(await list(owner)).toEqual({ items: [expectedCard], next_cursor: null });
  expect(await Promise.all(Array.from({ length: 3 }, () => set(poiId, visitor, false))))
    .toEqual(Array.from({ length: 3 }, () => ({ saved: false })));
  expect(await read(poiId, visitor)).toEqual({ saved: false });
  expect(await list(visitor)).toEqual(emptyPage);
  expect(await read(poiId, owner)).toEqual({ saved: true });
  expect((await discussion(poiId, visitor)).metrics).toEqual({ likes: 1, comments: 1, liked: true });
  expect((await json<Page>(await send('GET', tripPlaces, visitor), 200)).items).toMatchObject([{ poi_id: poiId }]);
  expect(await set(poiId, owner, false)).toEqual({ saved: false });
});

it('restricts saved places to active public listings even for the owner of the source', async () => {
  const { draft } = await newDraft('Закрытая пристань', 77.3);
  const tripPoi = await json<Poi>(await send('POST', '/pois', visitor, {
    category_id: categoryId,
    name: 'Точка закрытой поездки',
    position: { lon: 77.4, lat: 54.2 },
    visibility: 'trip',
    scope_trip_id: visitorTrip.trip_id,
  }), 201);
  const missingId = randomUUID();
  for (const account of [owner, visitor]) {
    for (const poiId of [draft.poi_id, tripPoi.poi_id, missingId]) {
      await privateProblem(await send('GET', itemPath(poiId), account), 'GET', itemContract, 404, 'NOT_FOUND');
      await privateProblem(await send('PUT', itemPath(poiId), account, { saved: true }), 'PUT', itemContract, 404, 'NOT_FOUND');
      expect(await set(poiId, account, false)).toEqual({ saved: false });
    }
    expect(await list(account)).toEqual(emptyPage);
  }
  await submit(draft);
  await privateProblem(await send('GET', itemPath(draft.poi_id), owner), 'GET', itemContract, 404, 'NOT_FOUND');
  await privateProblem(await send('PUT', itemPath(draft.poi_id), owner, { saved: true }), 'PUT', itemContract, 404, 'NOT_FOUND');
});

it('fills pages with visible places and restores a retained bookmark with current publication data after a move', async () => {
  const reader = await actor();
  const older = await publishedPlace('Ворота у старой липы', 77.5);
  const middle = await publishedPlace('Мост над руслом', 77.6);
  const newer = await publishedPlace('Лестница у береговой тропы', 77.7);
  for (const place of [older, middle, newer]) {
    expect(await set(place.publication.poi_id, reader, true)).toEqual({ saved: true });
  }
  expect(await set(middle.publication.poi_id, owner, true)).toEqual({ saved: true });
  const first = await list(reader, { limit: '1' });
  expect(first).toMatchObject({ items: [{ poi_id: newer.publication.poi_id }], next_cursor: expect.any(String) });
  const cursor = { limit: '1', cursor: first.next_cursor! };
  await privateProblem(await send('GET', `${collection}?${new URLSearchParams(cursor)}`, owner),
    'GET', collection, 400, 'INVALID_REQUEST');

  const poiId = middle.publication.poi_id;
  const withdrawn = await withdraw(middle.publication);
  const movedPosition = { ...middle.position, lon: middle.position.lon + 0.02 };
  const renamed = 'Переход к <северной> тропе';
  const edited = await saveDraft(poiId, renamed, movedPosition, withdrawn.workflow_revision_id, 'Переход открыт с восточной стороны');
  expect(await list(reader, cursor)).toMatchObject({ items: [{ poi_id: older.publication.poi_id }], next_cursor: null });
  expect((await list(reader)).items.map(item => item.poi_id)).toEqual([newer.publication.poi_id, older.publication.poi_id]);
  await privateProblem(await send('GET', itemPath(poiId), reader), 'GET', itemContract, 404, 'NOT_FOUND');
  await privateProblem(await send('PUT', itemPath(poiId), reader, { saved: true }), 'PUT', itemContract, 404, 'NOT_FOUND');
  expect(await set(poiId, owner, false)).toEqual({ saved: false });
  expect(await set(poiId, owner, false)).toEqual({ saved: false });

  const pending = await submit(edited);
  expect((await list(reader)).items.map(item => item.poi_id)).toEqual([newer.publication.poi_id, older.publication.poi_id]);
  await approve(pending);
  expect(await read(poiId, reader)).toEqual({ saved: true });
  expect(await read(poiId, owner)).toEqual({ saved: false });
  expect(await list(owner)).toEqual(emptyPage);
  const current = await json<PublicPoi>(await send('GET', cardPath(poiId)), 200);
  expect(current).toMatchObject({ poi_id: poiId, position: movedPosition, name: renamed });
  const restored = await list(reader);
  expect(restored.items.map(item => item.poi_id)).toEqual([newer.publication.poi_id, poiId, older.publication.poi_id]);
  expect(restored.items[1]).toEqual(current);
});

it('fails closed on Geo unavailability while allowing the account to delete its own bookmark', async () => {
  const reader = await actor();
  const { publication: { poi_id: poiId } } = await publishedPlace('Вход к обзорной площадке', 77.8);
  expect(await set(poiId, reader, true)).toEqual({ saved: true });
  await privateProblem(await send('GET', collection, reader, undefined, { server: unavailable }),
    'GET', collection, 503, 'DEPENDENCY_UNAVAILABLE');
  await privateProblem(await send('GET', itemPath(poiId), reader, undefined, { server: unavailable }),
    'GET', itemContract, 503, 'DEPENDENCY_UNAVAILABLE');
  await privateProblem(await send('PUT', itemPath(poiId), reader, { saved: true }, { server: unavailable }),
    'PUT', itemContract, 503, 'DEPENDENCY_UNAVAILABLE');
  expect(await read(poiId, reader)).toEqual({ saved: true });
  expect(await set(poiId, reader, false, unavailable)).toEqual({ saved: false });
  expect(await read(poiId, reader)).toEqual({ saved: false });
  expect(await list(reader)).toEqual(emptyPage);
});

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
}

it('serializes a save already authorized by Geo with withdrawal and refuses later saves', async () => {
  const reader = await actor();
  const { publication } = await publishedPlace('Ограда у старого парка', 77.9);
  const poiId = publication.poi_id;
  const authorized = gate();
  const continueWrite = gate();
  const saves = server.app.get(PoiSaves);
  const persist = saves.set.bind(saves);
  const pause = vi.spyOn(saves, 'set').mockImplementationOnce(async (...args) => {
    authorized.open();
    await continueWrite.wait;
    return persist(...args);
  });
  const writing = set(poiId, reader, true);
  let withdrawal: Promise<Publication> | undefined;
  try {
    await Promise.race([authorized.wait, writing.then(() => {
      throw new Error('Expected the save to await the controlled release');
    })]);
    withdrawal = withdraw(publication);
    await expect.poll(async () => {
      const { rows: [lock] } = await geoPool.query<{ waiting: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM pg_locks WHERE relation = 'geo.pois'::regclass
                        AND locktype = 'relation' AND cardinality(pg_blocking_pids(pid)) > 0) AS waiting`,
      );
      return lock?.waiting;
    }, { timeout: 5_000 }).toBe(true);
    continueWrite.open();
    expect(await writing).toEqual({ saved: true });
    const hidden = await withdrawal;
    expect(await list(reader)).toEqual(emptyPage);
    await privateProblem(await send('PUT', itemPath(poiId), reader, { saved: true }), 'PUT', itemContract, 404, 'NOT_FOUND');
    await approve(await submit(hidden));
    expect(await read(poiId, reader)).toEqual({ saved: true });
  }
  finally {
    continueWrite.open();
    await Promise.allSettled([writing, withdrawal]);
    pause.mockRestore();
  }
}, 15_000);
