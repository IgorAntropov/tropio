import { randomUUID } from 'node:crypto';
import process from 'node:process';
import {
  expect,
  it,
} from 'vitest';
import { PoiTripUseEvidence } from '../src/geo/pois/poi-trip-use-evidence.js';
import { PoiTripUseCountRefreshWorker } from '../src/profile/poi-trip-use-count-refresh-worker.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import {
  actor,
  categoryId,
  draftBody,
  geoPool,
  json,
  moderator,
  owner,
  ownerTrip,
  positions,
  problem,
  routePath,
  send,
  server,
  start,
  unavailable,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
  Server,
  Trip,
} from './geo-http-fixture.js';

type Publication = { poi_id: string; workflow_revision_id: string };
type TripUseCount = { trip_use_count_floor: number | null };

const noCount: TripUseCount = { trip_use_count_floor: null };
const tenUsers: TripUseCount = { trip_use_count_floor: 10 };
const contractPath = '/pois/{poiId}/trip-use-count';
const countPath = (poiId: string) => `/pois/${poiId}/trip-use-count`;
const publicationPath = (poiId: string) => `/pois/${poiId}/publication`;

function assertPublicHeaders(response: Response) {
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('vary') ?? '').not.toMatch(/\bCookie\b/i);
}

async function count(poiId: string, reader?: Actor, instance?: Server) {
  const response = await send('GET', countPath(poiId), reader, undefined, { server: instance });
  assertPublicHeaders(response);
  return json<TripUseCount>(response, 200);
}

function countProblem(response: Response, status: number, code: string) {
  assertPublicHeaders(response);
  return problem(response, 'GET', contractPath, status, code);
}

async function newDraft(name: string, lon: number) {
  const details = {
    name,
    category_id: categoryId,
    position: { lon, lat: 54.2 },
  };
  const source = await json<Poi>(await send('POST', '/pois', owner, { ...details, visibility: 'private' }), 201);
  return json<Publication>(await send('PUT', publicationPath(source.poi_id), owner, {
    ...details,
    description: null,
    workflow_revision_id: null,
  }), 200);
}

async function transition(place: Publication, action: 'submit' | 'decide' | 'withdraw') {
  const response = await send('POST', `${publicationPath(place.poi_id)}/${action}`, action === 'decide' ? moderator : owner, {
    workflow_revision_id: place.workflow_revision_id,
    ...(action === 'decide' ? { decision: 'approved' } : {}),
  });
  return json<Publication>(response, 200);
}

async function approve(place: Publication) {
  return transition(await transition(place, 'submit'), 'decide');
}

async function freshTrip(editor: Actor) {
  return json<Trip>(await send('POST', '/trips', editor, { title: 'Закрытый черновик у родника' }), 201);
}

async function attach(editor: Actor, journey: Trip, poiId: string) {
  const result = await send('PUT', `/trips/${journey.trip_id}/pois/${poiId}`, editor);
  expect(result.status).toBe(204);
}

async function hide(tripId: string, poiId: string) {
  await geoPool.query('INSERT INTO geo.trip_poi_hides (trip_id, poi_id) VALUES ($1, $2)', [tripId, poiId]);
}

async function departureBeingCreated(editor: Actor) {
  const tripId = randomUUID();
  const orgId = randomUUID();
  const templateId = randomUUID();
  const templateRevisionId = randomUUID();
  await server.app.get(TravelDatabase).transaction(async (client) => {
    await client.query('INSERT INTO travel.trip_templates (id, organization_id, current_revision_id) VALUES ($1, $2, $3)',
      [templateId, orgId, templateRevisionId]);
    await client.query(
      `INSERT INTO travel.trip_template_revisions (id, template_id, title, days, actor_user_id)
       VALUES ($1, $2, 'Шаблон выезда', '[{}]', $3)`,
      [templateRevisionId, templateId, editor.id],
    );
    await client.query(
      `INSERT INTO travel.trips (id, created_by_user_id, organization_id, template_id, template_revision_id, title, start_date, end_date,
         free_capacity, departure_price_minor, departure_currency, departure_series_ready, departure_series_creation_key)
       VALUES ($1, $2, $3, $4, $5, 'Выезд создаётся', DATE '2091-02-01', DATE '2091-02-01', 5, 0, 'RUB', false, $6)`,
      [tripId, editor.id, orgId, templateId, templateRevisionId, randomUUID()],
    );
  });
  return tripId;
}

it('serves the same threshold to every viewer and rejects access after the global source is withdrawn', async () => {
  const privatePlace = await newDraft('Лавочка за воротами', 74.4);
  const publicPlace = await approve(await newDraft('Вид на долину', 74.5));
  const missing = randomUUID();

  for (const reader of [undefined, owner, visitor]) {
    expect(await count(publicPlace.poi_id, reader)).toEqual(noCount);
    for (const poiId of [privatePlace.poi_id, missing]) {
      await countProblem(await send('GET', countPath(poiId), reader), 404, 'NOT_FOUND');
    }
  }
  await countProblem(await send('GET', countPath('not-a-uuid')), 400, 'INVALID_REQUEST');
  await countProblem(await send('GET', `${countPath(publicPlace.poi_id)}?trip_id=${ownerTrip.trip_id}`), 400, 'INVALID_REQUEST');
  await countProblem(await send('GET', countPath(publicPlace.poi_id), undefined, undefined, { server: unavailable }),
    503, 'DEPENDENCY_UNAVAILABLE');
  await transition(publicPlace, 'withdraw');
  await countProblem(await send('GET', countPath(publicPlace.poi_id), owner), 404, 'NOT_FOUND');
});

it('counts active link authors once across closed drafts, archived trips and completed copies', async () => {
  const { poi_id: poiId } = await approve(await newDraft('Привал у родника', 74.6));
  const editors = [owner, visitor, ...await Promise.all(Array.from({ length: 10 }, () => actor()))];
  const [copyEditor, archiveEditor] = editors;
  const worker = server.app.get(PoiTripUseCountRefreshWorker);
  await json(await send('PUT', routePath(ownerTrip), copyEditor!, draftBody([positions[0], positions[1]], ['foot'])), 200);
  await attach(copyEditor!, ownerTrip, poiId);
  const archived = await freshTrip(archiveEditor!);
  await attach(archiveEditor!, archived, poiId);
  await json(await send('POST', `/trips/${archived.trip_id}/archive`, archiveEditor, {
    trip_revision_id: archived.trip_revision_id,
  }), 200);
  await Promise.all(editors.slice(2, 9).map(async editor => attach(editor, await freshTrip(editor), poiId)));

  const [nextEditor, orphanEditor, unreleasedEditor] = editors.slice(9);
  const hidden = await freshTrip(nextEditor!);
  await attach(nextEditor!, hidden, poiId);
  await hide(hidden.trip_id, poiId);
  const missingTripId = randomUUID();
  const unreleasedTripId = await departureBeingCreated(unreleasedEditor!);
  await geoPool.query(
    `INSERT INTO geo.trip_pois (trip_id, poi_id, added_by_user_id) VALUES ($1, $2, $3), ($4, $2, $5)`,
    [missingTripId, poiId, orphanEditor!.id, unreleasedTripId, unreleasedEditor!.id],
  );
  expect(await worker.refresh('2090-03-01', 'now')).toBe(true);
  expect(await count(poiId)).toEqual(noCount);

  const source = await json<Trip>(await send('GET', `/trips/${ownerTrip.trip_id}/draft`, copyEditor), 200);
  const copy = await json<{ trip_id: string }>(await send('POST', `/trips/${source.trip_id}/copy`, copyEditor, {
    trip_revision_id: source.trip_revision_id,
    include_photos: false,
  }), 201);
  expect(await worker.refresh('2090-03-02', 'now')).toBe(true);
  expect(await count(poiId)).toEqual(noCount);

  await attach(nextEditor!, hidden, poiId);
  expect(await count(poiId)).toEqual(noCount);
  expect(await worker.refresh('2090-03-02', 'now')).toBe(false);
  expect(await worker.refresh('2090-03-03', 'now')).toBe(true);
  expect(await count(poiId, nextEditor)).toEqual(tenUsers);

  await hide(source.trip_id, poiId);
  expect(await worker.refresh('2090-03-04', 'now')).toBe(true);
  expect(await count(poiId)).toEqual(tenUsers);
  await geoPool.query('DELETE FROM geo.trip_pois WHERE (trip_id, poi_id) = ($1, $2)', [copy.trip_id, poiId]);
  expect(await count(poiId)).toEqual(tenUsers);
  expect(await worker.refresh('2090-03-05', 'now')).toBe(true);
  expect(await count(poiId)).toEqual(noCount);
}, 35_000);

it('preserves the published snapshot on Travel failure and recognizes the new public epoch after reapproval', async () => {
  const first = await approve(await newDraft('Поворот к сосновой тропе', 74.7));
  const poiId = first.poi_id;
  const editors = [owner, visitor, ...await Promise.all(Array.from({ length: 8 }, () => actor()))];
  await Promise.all(editors.map(async editor => attach(editor, await freshTrip(editor), poiId)));
  const worker = server.app.get(PoiTripUseCountRefreshWorker);
  const replica = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL!, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
    process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!);
  const healthyReplica = replica.app.get(PoiTripUseCountRefreshWorker);
  const results = await Promise.all([worker.refresh('2090-03-06', 'now'), healthyReplica.refresh('2090-03-06', 'now')]);
  expect(results.toSorted()).toEqual([false, true]);
  expect(await count(poiId, undefined, replica)).toEqual(tenUsers);

  const travelDown = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL!, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
    'postgresql://127.0.0.1:1/unavailable', 'down');
  await expect(travelDown.app.get(PoiTripUseCountRefreshWorker).refresh('2090-03-07', 'now')).rejects.toThrow();
  expect(await count(poiId)).toEqual(tenUsers);
  expect(await healthyReplica.refresh('2090-03-07', 'now')).toBe(true);

  const withdrawn = await transition(first, 'withdraw');
  await countProblem(await send('GET', countPath(poiId)), 404, 'NOT_FOUND');
  const restored = await approve(withdrawn);
  expect(restored.poi_id).toBe(poiId);
  expect(await count(poiId, owner)).toEqual(noCount);
  expect(await worker.refresh('2090-03-07', 'now')).toBe(false);
  expect(await worker.refresh('2090-03-08', 'now')).toBe(true);
  for (const reader of [undefined, owner, visitor]) {
    expect(await count(poiId, reader)).toEqual(tenUsers);
  }
}, 35_000);

async function currentTimestamp() {
  const { rows: [row] } = await geoPool.query<{ timestamp: string }>('SELECT clock_timestamp()::text AS timestamp');
  return row!.timestamp;
}

it('keeps an overlapping account contribution and starts the window again only after a gap', async () => {
  const publication = await approve(await newDraft('Спуск к поляне', 74.8));
  const poiId = publication.poi_id;
  const firstTrip = await freshTrip(owner);
  const secondTrip = await freshTrip(owner);
  const geo = server.app.get(PoiTripUseEvidence);
  await attach(owner, firstTrip, poiId);
  const { rows: [start] } = await geoPool.query<{ timestamp: string }>(
    `SELECT visible_from::text AS timestamp FROM geo.poi_trip_visibility_intervals
     WHERE (trip_id, poi_id) = ($1, $2) AND visible_until IS NULL`,
    [firstTrip.trip_id, poiId],
  );
  const minimumActiveFrom = start!.timestamp;

  async function evidenceAt(asOf: string) {
    await geo.openSnapshot(asOf);
    const page = await geo.page(null, 1, 1000, asOf, minimumActiveFrom);
    return page.items.find(item => item.poiId === poiId);
  }

  await attach(owner, secondTrip, poiId);
  await hide(firstTrip.trip_id, poiId);
  const continuous = await currentTimestamp();
  expect(await evidenceAt(continuous)).toMatchObject({ poiId, count: 1 });

  await hide(secondTrip.trip_id, poiId);
  await attach(owner, firstTrip, poiId);
  expect(await evidenceAt(await currentTimestamp())).toBeUndefined();

  await transition(publication, 'withdraw');
  expect(await evidenceAt(continuous)).toMatchObject({ poiId, count: 1 });
  expect(await evidenceAt(await currentTimestamp())).toBeUndefined();
}, 35_000);
