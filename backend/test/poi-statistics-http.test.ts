import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { PoiService } from '../src/geo/pois/poi.service.js';
import { PoiSaveCountRefreshWorker } from '../src/profile/poi-save-count-refresh-worker.js';
import { PoiTripUseCountRefreshWorker } from '../src/profile/poi-trip-use-count-refresh-worker.js';
import { PoiSaveCounts } from '../src/social/poi-save-counts.js';
import { PoiViews } from '../src/social/poi-views.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import {
  actor,
  approve as approveLegacyPoi,
  categoryId,
  createPoi,
  draftBody,
  identityPool,
  json,
  moderator,
  owner,
  ownerTrip,
  positions,
  problem,
  routePath,
  send,
  server,
  trip,
  unavailable,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
  Position,
  Route,
  Server,
  Trip,
} from './geo-http-fixture.js';

type Publication = { poi_id: string; workflow_revision_id: string };
type Statistics = {
  poi_id: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  trip_use_count_floor: number | null;
};
type Discussion = { position_revision_id: string; metrics: { likes: number; comments: number } };
type Operation = { operation_id: string; status: string };

const statisticsPath = (poiId: string) => `/me/pois/${poiId}/statistics`;
const cardPath = (poiId: string) => `/pois/${poiId}`;
const publicationPath = (poiId: string) => `${cardPath(poiId)}/publication`;
const hidden = {
  views: null,
  likes: null,
  comments: null,
  saves: null,
  trip_use_count_floor: null,
};
const beforeSnapshot = {
  ...hidden,
  views: 0,
  likes: 0,
  comments: 0,
};

function assertPrivate(response: Response) {
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')?.split(',').map(value => value.trim().toLowerCase())).toContain('cookie');
}

async function statistics(poiId: string, reader = owner) {
  const response = await send('GET', statisticsPath(poiId), reader);
  assertPrivate(response);
  return json<Statistics>(response, 200);
}

async function statisticsProblem(path: string, status: number, code: string, reader?: Actor, instance?: Server) {
  const response = await send('GET', path, reader, undefined, { server: instance });
  assertPrivate(response);
  await problem(response, 'GET', statisticsPath('{poiId}'), status, code);
}

function saveDraft(poiId: string, name: string, position: Position, workflowRevision: string | null, author = owner) {
  return send('PUT', publicationPath(poiId), author, {
    category_id: categoryId,
    name,
    position,
    description: null,
    workflow_revision_id: workflowRevision,
  }).then(response => json<Publication>(response, 200));
}

async function newDraft(name: string, position: Position, author = owner) {
  const { poi_id: poiId } = await json<Poi>(await send('POST', '/pois', author, {
    category_id: categoryId,
    name,
    position,
    visibility: 'private',
  }), 201);
  return saveDraft(poiId, name, position, null, author);
}

function transition(place: Publication, action: 'submit' | 'decide' | 'withdraw', author = owner) {
  return send('POST', `${publicationPath(place.poi_id)}/${action}`, action === 'decide' ? moderator : author, {
    workflow_revision_id: place.workflow_revision_id,
    ...(action === 'decide' ? { decision: 'approved' } : {}),
  }).then(response => json<Publication>(response, 200));
}

async function approve(place: Publication, author = owner) {
  return transition(await transition(place, 'submit', author), 'decide', author);
}

function discussion(poiId: string) {
  return send('GET', `${cardPath(poiId)}/discussion`).then(response => json<Discussion>(response, 200));
}

function atPosition(path: string, positionRevision: string) {
  return `${path}?${new URLSearchParams({ position_revision_id: positionRevision })}`;
}

async function recordView(poiId: string, viewer: Actor) {
  const response = await send('POST', `${cardPath(poiId)}/views`, viewer, undefined, { key: false });
  expect(response.status, await response.clone().text()).toBe(204);
}

async function bookmark(poiId: string, viewer: Actor, saved = true) {
  const response = await send('PUT', `/me/saved-pois/${poiId}`, viewer, { saved }, { key: false });
  expect(await json(response, 200)).toEqual({ saved });
}

async function attach(poiId: string, tripId: string, editor: Actor) {
  const response = await send('PUT', `/trips/${tripId}/pois/${poiId}`, editor);
  expect(response.status, await response.clone().text()).toBe(204);
}

async function publishedTrip(poiId: string, editor: Actor) {
  const initial = await trip(editor);
  const path = `/trips/${initial.trip_id}`;
  await attach(poiId, initial.trip_id, editor);
  const draft = await json<Trip>(await send('PATCH', path, editor, {
    trip_revision_id: initial.trip_revision_id,
    visibility: 'public',
    start_date: '2090-10-01',
    end_date: '2090-10-03',
    difficulty: 'Легко',
    free_capacity: 4,
  }), 200);
  const body = draftBody([positions[0], positions[2]], ['foot']);
  const route = await json<Route>(await send('PUT', routePath(draft), editor, {
    ...body,
    points: [{ position: positions[0], poi_id: poiId }, body.points[1]],
  }), 200);
  const pending = await json<Operation>(await send('POST', `${path}/publish`, editor, {
    trip_revision_id: draft.trip_revision_id,
    poi_ids: [poiId],
    routes: [{ day_id: draft.days[0]!.day_id, route_id: route.route_id, route_revision_id: route.route_revision_id }],
  }), 202);
  const operationPath = `${path}/publication-operations/${pending.operation_id}`;
  await expect.poll(async () => (await json<Operation>(await send('GET', operationPath, editor), 200)).status, {
    timeout: 10_000,
    interval: 100,
  }).toBe('succeeded');
  expect(await json(await send('GET', `/catalog/trips/${draft.trip_id}`), 200)).toMatchObject({ trip_id: draft.trip_id });
  return draft;
}

it('allows only the author to read statistics for a place in their authoring scope', async () => {
  const { poi_id: poiId } = await newDraft('Лавочка у белой стены', { lon: 73.1, lat: 54.2 });
  const foreign = await newDraft('Лавочка у синей стены', { lon: 73.2, lat: 54.2 }, visitor);
  const legacy = await createPoi(owner, 'global');
  await approveLegacyPoi(legacy);
  const tripPlace = await createPoi(owner, 'trip', ownerTrip.trip_id);
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...hidden });
  expect(await statistics(legacy.poi_id)).toEqual({ poi_id: legacy.poi_id, ...beforeSnapshot });
  await statisticsProblem(statisticsPath(poiId), 401, 'SESSION_REQUIRED');
  await statisticsProblem(statisticsPath(poiId), 404, 'NOT_FOUND', visitor);
  await statisticsProblem(statisticsPath(legacy.poi_id), 404, 'NOT_FOUND', moderator);
  for (const id of [foreign.poi_id, tripPlace.poi_id, randomUUID()]) {
    await statisticsProblem(statisticsPath(id), 404, 'NOT_FOUND', owner);
  }
  await statisticsProblem(statisticsPath('not-a-uuid'), 400, 'INVALID_REQUEST', owner);
  await statisticsProblem(statisticsPath(poiId) + '?viewer_id=' + owner.id, 400, 'INVALID_REQUEST', owner);
  await statisticsProblem(statisticsPath(poiId) + '?unknown=', 400, 'INVALID_REQUEST', owner);
  await statisticsProblem(statisticsPath(poiId), 503, 'DEPENDENCY_UNAVAILABLE', owner, unavailable);

  const source = await json<Poi>(await send('GET', cardPath(poiId), owner), 200);
  const removed = await send('DELETE', cardPath(poiId), owner, { poi_revision_id: source.poi_revision_id });
  expect(removed.status, await removed.clone().text()).toBe(204);
  await statisticsProblem(statisticsPath(poiId), 404, 'NOT_FOUND', owner);
}, 60_000);

it('publishes the owner save total by UTC snapshot and keeps trip activity at the public threshold', async () => {
  const place = await approve(await newDraft('Смотровая площадка над Томью', positions[0]));
  const poiId = place.poi_id;
  const { poi_id: quietId } = await approve(await newDraft('Тихий столик у воды', { lon: 73.3, lat: 54.2 }));
  const saves = server.app.get(PoiSaveCountRefreshWorker);
  const trips = server.app.get(PoiTripUseCountRefreshWorker);
  const readers = [owner, visitor, ...await Promise.all(Array.from({ length: 8 }, () => actor()))];
  await Promise.all(readers.slice(0, 7).map(reader => bookmark(poiId, reader)));
  await bookmark(poiId, visitor);
  const publicJourney = await publishedTrip(poiId, owner);
  const closedJourneys = await Promise.all(readers.slice(1, 9).map(async (editor) => {
    const journey = await trip(editor);
    await attach(poiId, journey.trip_id, editor);
    return journey;
  }));
  const secondJourney = await trip(visitor);
  await attach(poiId, secondJourney.trip_id, visitor);
  expect((await send('GET', `/catalog/trips/${secondJourney.trip_id}`)).status).toBe(404);

  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...beforeSnapshot });
  const snapshot = '2090-10-01';
  const followingDay = '2090-10-02';
  expect(await saves.refresh(snapshot)).toBe(true);
  expect(await trips.refresh(snapshot)).toBe(true);
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...beforeSnapshot, saves: 7 });
  expect(await statistics(quietId)).toEqual({ poi_id: quietId, ...beforeSnapshot, saves: 0 });
  const publicSaves = `${cardPath(poiId)}/save-count`;
  const publicTrips = `${cardPath(poiId)}/trip-use-count`;
  expect(await json(await send('GET', publicSaves), 200)).toEqual({ saved_count_floor: null });
  expect(await json(await send('GET', publicTrips), 200)).toEqual({ trip_use_count_floor: null });

  const last = readers[9]!;
  const tenthJourney = await trip(last);
  await attach(poiId, tenthJourney.trip_id, last);
  await bookmark(poiId, visitor, false);
  expect(await saves.refresh(snapshot)).toBe(false);
  expect(await trips.refresh(snapshot)).toBe(false);
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...beforeSnapshot, saves: 7 });
  await expect(unavailable.app.get(PoiSaveCountRefreshWorker).refresh(followingDay)).rejects.toThrow();
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...beforeSnapshot, saves: 7 });
  expect(await saves.refresh(followingDay)).toBe(true);
  expect(await trips.refresh(followingDay, 'now')).toBe(true);
  const result = await statistics(poiId);
  expect(result).toEqual({
    poi_id: poiId,
    ...beforeSnapshot,
    saves: 6,
    trip_use_count_floor: 10,
  });
  for (const privateId of [...readers.map(reader => reader.id), ...[publicJourney, ...closedJourneys, secondJourney, tenthJourney].map(journey => journey.trip_id)]) {
    expect(JSON.stringify(result)).not.toContain(privateId);
  }
  await statisticsProblem(statisticsPath(poiId), 404, 'NOT_FOUND', visitor);
  expect(await json(await send('GET', publicSaves, visitor), 200)).toEqual({ saved_count_floor: null });
  expect(await json(await send('GET', publicTrips, visitor), 200)).toEqual({ trip_use_count_floor: 10 });

  const withdrawn = await transition(place, 'withdraw');
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...hidden, views: 0 });
  expect((await approve(withdrawn)).poi_id).toBe(poiId);
  const eleventh = await actor();
  const eleventhJourney = await trip(eleventh);
  await attach(poiId, eleventhJourney.trip_id, eleventh);
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...beforeSnapshot });
  expect(await trips.refresh(followingDay)).toBe(false);
  expect(await trips.refresh('2090-10-03', 'now')).toBe(true);
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...beforeSnapshot, trip_use_count_floor: 10 });
}, 90_000);

it('counts active discussion, preserves views on withdrawal, and distinguishes reapproval from relocation', async () => {
  const name = 'Лестница у сквера';
  const position = { lon: 73.4, lat: 54.2 };
  const first = await approve(await newDraft(name, position));
  const poiId = first.poi_id;
  const saves = server.app.get(PoiSaveCountRefreshWorker);
  const { position_revision_id: firstPosition } = await discussion(poiId);
  const card = cardPath(poiId);
  const comments = atPosition(`${card}/comments`, firstPosition);
  const like = atPosition(`${card}/like`, firstPosition);
  const admin = await actor();
  const restricted = await actor();
  await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, $2)', [admin.id, 'super_admin']);
  await recordView(poiId, visitor);
  await recordView(poiId, visitor);
  await recordView(poiId, owner);
  await bookmark(poiId, visitor);
  await json(await send('PUT', like, visitor), 200);
  await json(await send('PUT', like, visitor), 200);
  const retryKey = randomUUID();
  const visible = { text: 'Удобный подход к лестнице' };
  const comment = await json<{ id: string }>(await send('POST', comments, visitor, visible, { key: retryKey }), 201);
  expect(await json(await send('POST', comments, visitor, visible, { key: retryKey }), 201)).toMatchObject({ id: comment.id });
  const hiddenComment = await json<{ id: string }>(await send('POST', comments, visitor, { text: 'Устаревший указатель' }), 201);
  await json(await send('POST', comments, restricted, { text: 'Проход со двора' }), 201);
  const hiddenPath = `${card}/comments/${hiddenComment.id}`;
  const reason = 'Устаревшие сведения о месте';
  const report = await json<{ report_id: string }>(await send('POST', atPosition(`${hiddenPath}/reports`, firstPosition), owner, { reason }), 201);
  await json(await send('POST', `/admin/poi-comment-reports/${report.report_id}/decision`, admin, { action: 'hide', basis: reason }), 200);
  await identityPool.query('UPDATE identity.users SET status = $1 WHERE id = $2', ['blocked', restricted.id]);
  expect(await saves.refresh('2090-10-03')).toBe(true);
  const active = {
    ...beforeSnapshot,
    views: 1,
    likes: 1,
    comments: 1,
  };
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...active, saves: 1 });
  expect((await discussion(poiId)).metrics).toMatchObject({ likes: 1, comments: 1 });

  const withdrawn = await transition(first, 'withdraw');
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...hidden, views: 1 });
  const restored = await approve(withdrawn);
  expect(restored.poi_id).toBe(poiId);
  expect((await discussion(poiId)).position_revision_id).toBe(firstPosition);
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...active });
  expect(await saves.refresh('2090-10-03')).toBe(false);
  expect(await saves.refresh('2090-10-04')).toBe(true);
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...active, saves: 1 });

  const moved = await saveDraft(poiId, name, { ...position, lon: 73.46 }, restored.workflow_revision_id);
  const pending = await transition(moved, 'submit');
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...hidden, views: 1 });
  await transition(pending, 'decide');
  expect((await discussion(poiId)).position_revision_id).not.toBe(firstPosition);
  expect(await statistics(poiId)).toEqual({ poi_id: poiId, ...beforeSnapshot, views: 1 });
  expect(await saves.refresh('2090-10-05')).toBe(true);
  expect(await statistics(poiId)).toEqual({
    poi_id: poiId,
    ...beforeSnapshot,
    views: 1,
    saves: 1,
  });
}, 60_000);

it('keeps one UTC save snapshot consistent across pages when a bookmark moves to another place', async () => {
  const secondAuthor = await actor();
  const { poi_id: firstId } = await approve(await newDraft('Лавочка у старого павильона', { lon: 73.47, lat: 54.2 }));
  const { poi_id: secondId } = await approve(await newDraft('Лавочка у нового павильона', { lon: 73.48, lat: 54.2 }, secondAuthor), secondAuthor);
  await bookmark(firstId, visitor);

  const places = await server.app.get(PoiService).publicNotificationTargets([firstId, secondId]);
  const evidence = [firstId, secondId].map((poiId) => {
    const place = places.get(poiId);
    expect(place).toBeDefined();
    return { poiId, publicEpoch: place!.publicEpoch };
  });
  const counts = server.app.get(PoiSaveCounts);
  expect(await counts.refresh(async function* () {
    yield [evidence[0]!];
    await bookmark(firstId, visitor, false);
    await bookmark(secondId, visitor);
    yield [evidence[1]!];
  }, '2090-10-06')).toBe(true);
  expect((await statistics(firstId)).saves).toBe(1);
  expect((await statistics(secondId, secondAuthor)).saves).toBe(0);

  expect(await counts.refresh(async function* () {
    yield [evidence[0]!];
    yield [evidence[1]!];
  }, '2090-10-07')).toBe(true);
  expect((await statistics(firstId)).saves).toBe(0);
  expect((await statistics(secondId, secondAuthor)).saves).toBe(1);
}, 60_000);

it('checks the author session again after gathering statistics', async () => {
  const author = await actor();
  const { poi_id: poiId } = await approve(await newDraft('Смотровая у насыпи', { lon: 73.5, lat: 54.2 }, author), author);
  const views = server.app.get(PoiViews);
  const read = views.counts.bind(views);
  const interrupted = vi.spyOn(views, 'counts').mockImplementationOnce(async (ids) => {
    const values = await read(ids);
    const logout = await send('POST', '/auth/logout', author);
    expect(logout.status).toBe(204);
    return values;
  });
  try {
    await statisticsProblem(statisticsPath(poiId), 401, 'SESSION_REQUIRED', author);
    expect(interrupted).toHaveBeenCalledWith([poiId]);
  }
  finally {
    interrupted.mockRestore();
  }
}, 60_000);

it('limits the private save snapshot to the Social runtime', async () => {
  const permissions = await server.app.get(SocialDatabase).transaction(async (client) => {
    const { rows } = await client.query<{ role: string; can_read: boolean }>(
      `SELECT role, has_table_privilege(role, 'social.poi_save_total_snapshots', 'SELECT') AS can_read
       FROM unnest($1::text[]) AS roles(role)`,
      [['tropio_social_runtime', 'tropio_geo_runtime', 'tropio_travel_runtime', 'tropio_identity_runtime', 'tropio_notification_runtime']],
    );
    return rows;
  });
  expect(permissions.filter(({ can_read }) => can_read).map(({ role }) => role)).toEqual(['tropio_social_runtime']);
});
