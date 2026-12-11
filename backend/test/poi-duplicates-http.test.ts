import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { GeoDatabase } from '../src/geo/geo-database.js';
import { GeoProviders } from '../src/geo/providers/index.js';
import { GeoPublicationService } from '../src/geo/publication/geo-publication.service.js';
import {
  actor,
  approve,
  categoryId,
  declaredErrors,
  geoPool,
  identityPool,
  json,
  moderator,
  owner,
  problem,
  routePath,
  seen,
  send,
  server,
  trip,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Method,
  Poi,
  Position,
  Route,
  Trip,
} from './geo-http-fixture.js';

const reportsPath = '/poi-duplicate-reports';
const casesPath = '/poi-duplicate-cases';
const casesTimeout = 30_000;
const reportReason = 'Обе карточки описывают один объект';
const attachApi = '/trips/{tripId}/pois/{poiId}';
const routeApi = '/routes/{routeId}';
const replaceApi = '/trips/{tripId}/poi-replacements';
const replacePreviewApi = `${replaceApi}/preview`;
let poiNumber = 0;

type State = 'pending' | 'rejected' | 'confirmed' | 'needs_review' | 'withdrawn';
type Report = { report_id: string };
type CaseSummary = { case_id: string; state: State; updated_at: string };
type CasePage = { items: CaseSummary[]; next_cursor: string | null };
type PoiRevision = Pick<Poi, 'poi_id' | 'poi_revision_id'>;
type DecisionAction = 'confirm' | 'reject' | 'reconfirm' | 'withdraw';
type Decision = { decision_id: string; action: DecisionAction };
type PoiDetail = Poi & { position: Position; primary_poi_id?: string };
type CaseDetail = {
  case_id: string;
  case_revision_id: string;
  state: State;
  pois: PoiRevision[];
  current_decision: { decision_id: string; primary_poi_id?: string; duplicate_poi_id?: string } | null;
  reports?: { report_id: string; reason: string; created_at: string }[];
  next_reports_cursor?: string | null;
};

async function newPoi(author: Actor, visibility: 'global' | 'private' = 'global', name?: string) {
  const index = ++poiNumber;
  return json<Poi>(await send('POST', '/pois', author, {
    category_id: categoryId,
    name: name ?? `Карточка для проверки дела ${index}`,
    visibility,
    position: { lon: 111 + index / 25, lat: 51 },
  }), 201);
}

async function globalPoi(author: Actor, name?: string) {
  const place = await newPoi(author, 'global', name);
  return { ...place, ...await approve(place) };
}

function globalPair() {
  return Promise.all([globalPoi(owner), globalPoi(visitor)]);
}

function readPoi(place: Poi, as?: Actor) {
  return send('GET', `/pois/${place.poi_id}`, as).then(response => json<PoiDetail>(response, 200));
}

function searchPois(scope: 'global' | 'mine', q: string, as?: Actor) {
  return send('GET', `/pois/search?${new URLSearchParams({ scope, q, limit: '2' })}`, as)
    .then(response => json<{ items: { poi: Poi }[] }>(response, 200));
}

async function listedPois(scope: 'global' | 'mine', q: string, as?: Actor, bbox?: string) {
  const query = new URLSearchParams({ scope, q, limit: '1' });
  if (bbox) {
    query.set('bbox', bbox);
  }
  const items: Poi[] = [];
  const cursors = new Set<string>();
  for (;;) {
    const page = await json<{ items: Poi[]; next_cursor: string | null }>(await send('GET', `/pois?${query}`, as), 200);
    items.push(...page.items);
    if (!page.next_cursor) {
      return items;
    }
    expect(cursors.has(page.next_cursor)).toBe(false);
    cursors.add(page.next_cursor);
    query.set('cursor', page.next_cursor);
  }
}

const attachPath = (draft: Trip, poi: Poi) => `/trips/${draft.trip_id}/pois/${poi.poi_id}`;

function layer(draft: Trip, as: Actor) {
  return send('GET', `/pois?scope=trip&trip_id=${draft.trip_id}`, as).then(response => json<{ items: Poi[] }>(response, 200));
}

function routeWithPoi(place: PoiDetail, revision: string | null = null, pointId?: string) {
  const { position, poi_id } = place;
  return {
    route_revision_id: revision,
    points: [{ position, poi_id, ...(pointId ? { point_id: pointId } : {}) }, { position: { lon: position.lon + 0.012, lat: position.lat } }],
    tracks: [{ build_mode: 'straight', transport_mode: 'foot' }],
  };
}

function routeDraft(draft: Trip, as: Actor) {
  return send('GET', routePath(draft), as).then(response => json<Route>(response, 200));
}

function saveRoute(draft: Trip, as: Actor, body: object) {
  return send('PUT', routePath(draft), as, body).then(response => json<Route>(response, 200));
}

async function merged(response: Response, method: Method, path: string, primary?: Poi) {
  const actual = await problem(response, method, path, 409, 'POI_MERGED');
  if (primary) {
    expect(actual).toHaveProperty('primary_poi_id', primary.poi_id);
  }
  else {
    expect(actual).not.toHaveProperty('primary_poi_id');
  }
}

function attachMedia(place: Poi) {
  const mediaId = randomUUID();
  return geoPool.query(
    `INSERT INTO geo.poi_media (id, poi_id, object_key, media_type, moderation_status, position)
     VALUES ($1,$2,'merge-source.png','image/png','approved',0)`, [mediaId, place.poi_id],
  ).then(() => mediaId);
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>(complete => resolve = complete);
  return { promise, resolve };
}

async function waitForCommitOrder(
  first: () => Promise<Response>, holds: (result: unknown) => boolean, second: () => Promise<Response>,
) {
  const database = server.app.get(GeoDatabase);
  const transaction = database.transaction.bind(database);
  const paused = deferred<number>();
  const release = deferred<void>();
  let held = false;
  const hook = vi.spyOn(database, 'transaction').mockImplementation(execute => transaction(async (client) => {
    const result = await execute(client);
    if (!held && holds(result)) {
      held = true;
      const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      paused.resolve(rows[0]!.pid);
      await release.promise;
    }
    return result;
  }));
  const leading = first();
  try {
    const leaderPid = await Promise.race([paused.promise, leading.then(async (response) => {
      throw new Error(`Leading transaction completed before the commit barrier: ${response.status} ${await response.clone().text()}`);
    })]);
    const trailing = second();
    await expect.poll(async () => {
      const { rows } = await geoPool.query<{ blocked: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1::integer = ANY(pg_blocking_pids(pid))) AS blocked', [leaderPid],
      );
      return rows[0]!.blocked;
    }, { timeout: 2800, interval: 25 }).toBe(true);
    return Promise.all([leading, trailing]);
  }
  finally {
    release.resolve();
    hook.mockRestore();
  }
}

function reportInput(first: PoiRevision, second: PoiRevision, reason = reportReason) {
  return { poi_ids: [first.poi_id, second.poi_id], reason };
}

function duplicateJson<T>(response: Response, status: number): Promise<T> {
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')?.split(',').map(value => value.trim().toLowerCase())).toContain('cookie');
  return json<T>(response, status);
}

function report(first: PoiRevision, second: PoiRevision, author = owner, reason?: string, key?: string) {
  return send('POST', reportsPath, author, reportInput(first, second, reason), { key }).then(response => duplicateJson<Report>(response, 201));
}

function readReport(reportId: string, author = owner) {
  return send('GET', `${reportsPath}/${reportId}`, author).then(response => duplicateJson<Report & { state: State | 'unavailable' }>(response, 200));
}

function cases(query = '', as = moderator) {
  return send('GET', `${casesPath}${query}`, as).then(response => duplicateJson<CasePage>(response, 200));
}

function readCase(caseId: string, query = '', as = moderator) {
  return send('GET', `${casesPath}/${caseId}${query}`, as).then(response => duplicateJson<CaseDetail>(response, 200));
}

async function caseFor(reportId: string) {
  const { items } = await cases('?state=pending');
  const details = await Promise.all(items.map(item => readCase(item.case_id)));
  const found = details.find(item => item.reports?.some(report => report.report_id === reportId));
  if (!found) {
    throw new Error(`Pending case missing for report ${reportId}`);
  }
  return found;
}

async function openCase(first: Poi, second: Poi) {
  const filed = await report(first, second);
  return caseFor(filed.report_id);
}

function revisions(...places: PoiRevision[]) {
  return places.map(({ poi_id, poi_revision_id }) => ({ poi_id, poi_revision_id }));
}

function mergeInput(item: CaseDetail, source: PoiRevision, primary: PoiRevision, action: 'confirm' | 'reconfirm' = 'confirm') {
  return {
    action,
    case_revision_id: item.case_revision_id,
    reason: 'Сверено положение и описание объекта',
    primary_poi_id: primary.poi_id,
    poi_revisions: revisions(source, primary),
  };
}

const decisionsPath = (caseId: string) => `${casesPath}/${caseId}/decisions`;

function decide(item: CaseDetail, body: object, key?: string, as = moderator) {
  return send('POST', decisionsPath(item.case_id), as, body, { key });
}

function confirm(item: CaseDetail, source: PoiRevision, primary: PoiRevision) {
  return decide(item, mergeInput(item, source, primary)).then(response => duplicateJson<Decision>(response, 201));
}

async function changeVisibility(place: Poi, author: Actor, visibility: 'private' | 'global') {
  const updated = await json<{ poi_revision_id: string }>(await send('PATCH', `/pois/${place.poi_id}/visibility`, author, {
    poi_revision_id: place.poi_revision_id,
    visibility,
  }), 200);
  return { ...place, ...updated };
}

function edit(place: Poi, author: Actor, changes: object) {
  return send('PATCH', `/pois/${place.poi_id}`, author, { poi_revision_id: place.poi_revision_id, ...changes }).then(response => json<Poi>(response, 200));
}

async function expectProblem(response: Response, status: number, code: string) {
  expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json(?:;|$)/u);
  const actual = await duplicateJson(response, status);
  expect(actual).toEqual({
    code,
    status,
    request_id: response.headers.get('x-request-id'),
    type: `urn:tropio:problem:${code.toLowerCase()}`,
    title: expect.any(String),
  });
}

it('hides the global duplicate before pagination and keeps its direct card and personal layer', async () => {
  const q = 'Проверочный маяк для списка';
  const [duplicate, primary, another] = await Promise.all([
    globalPoi(owner, `${q} старый`),
    globalPoi(visitor, `${q} основной`),
    globalPoi(visitor, `${q} соседний`),
  ]);
  const mediaId = await attachMedia(duplicate);
  const [previous, ownerView, primaryView] = await Promise.all([readPoi(duplicate), readPoi(duplicate, owner), readPoi(primary)]);
  expect(previous.media).toMatchObject([{ media_id: mediaId }]);
  expect(ownerView.poi_revision_id).toBe(duplicate.poi_revision_id);
  expect(previous.position).not.toEqual(primaryView.position);
  const { lon, lat } = previous.position;
  const bbox = [lon - 0.001, lat - 0.001, lon + 0.001, lat + 0.001].join(',');
  expect(new Set((await listedPois('global', q)).map(poi => poi.poi_id))).toEqual(new Set([duplicate.poi_id, primary.poi_id, another.poi_id]));
  expect((await listedPois('global', q, undefined, bbox)).map(poi => poi.poi_id)).toEqual([duplicate.poi_id]);
  await confirm(await openCase(duplicate, primary), duplicate, primary);

  const firstSearch = await searchPois('global', q);
  expect(new Set(firstSearch.items.map(({ poi }) => poi.poi_id))).toEqual(new Set([primary.poi_id, another.poi_id]));
  expect(new Set((await listedPois('global', q)).map(poi => poi.poi_id))).toEqual(new Set([primary.poi_id, another.poi_id]));
  expect(await listedPois('global', q, undefined, bbox)).toEqual([]);
  expect((await searchPois('global', previous.name)).items).toEqual([]);
  expect(await readPoi(duplicate)).toEqual({ ...previous, primary_poi_id: primary.poi_id });
  expect(await readPoi(duplicate, owner)).toEqual({ ...ownerView, primary_poi_id: primary.poi_id });
  expect((await listedPois('mine', q, owner)).map(poi => poi.poi_id)).toEqual([duplicate.poi_id]);
  expect((await searchPois('mine', q, owner)).items.map(({ poi }) => poi.poi_id)).toEqual([duplicate.poi_id]);

  const createdTrip = await trip(visitor);
  const scoped = `/trips/${createdTrip.trip_id}/place-search/pois/${duplicate.poi_id}`;
  expect((await send('GET', `${scoped}?scope=global`, visitor)).status).toBe(404);
  const scopedSearch = await json<{ items: { kind: string; poi_id?: string }[] }>(
    await send('GET', `/trips/${createdTrip.trip_id}/place-search?${new URLSearchParams({ q })}`, visitor), 200,
  );
  expect(new Set(scopedSearch.items.filter(item => item.kind === 'poi').map(item => item.poi_id))).toEqual(new Set([primary.poi_id, another.poi_id]));
}, casesTimeout);

it('keeps only the primary in nearby candidate checks after merging comparable POIs', async () => {
  const name = 'Ориентир для проверки совпадений';
  const [duplicate, previouslyDistant] = await Promise.all([globalPoi(owner, name), globalPoi(visitor, name)]);
  const { position } = await readPoi(duplicate);
  const moved = await edit(previouslyDistant, visitor, { position: { ...position, lon: position.lon + 0.00015 } });
  const primary = { ...moved, ...await approve(moved) };
  const body = {
    name,
    category_id: categoryId,
    position,
    visibility: 'global',
  };
  const check = () => send('POST', '/pois/duplicate-check', owner, body)
    .then(response => json<{ items: { poi: Poi }[]; review_token: string }>(response, 200));
  const before = await check();
  expect(before.items.map(item => item.poi.poi_id)).toEqual([duplicate.poi_id, primary.poi_id]);
  await confirm(await openCase(duplicate, primary), duplicate, primary);
  const after = await check();
  expect(after.items.map(item => item.poi.poi_id)).toEqual([primary.poi_id]);
  expect(after.review_token).not.toBe(before.review_token);
  await problem(await send('POST', '/pois', owner, {
    ...body,
    duplicate_confirmation: { review_token: before.review_token, reason: 'Уточнение отдельного объекта' },
  }), 'POST', '/pois', 409, 'POI_DUPLICATE_CONFIRMATION_REQUIRED');
}, casesTimeout);

it('retains existing route, marker, and publication identities while rejecting new bindings of a duplicate', async () => {
  const [duplicate, primary] = await globalPair();
  const [originalTrip, markerTrip, lateTrip] = await Promise.all([trip(visitor), trip(visitor), trip(visitor)]);
  const photoId = await attachMedia(duplicate);
  const sourceCard = await readPoi(duplicate);
  const original = await saveRoute(originalTrip, visitor, routeWithPoi(sourceCard));
  expect((await send('PUT', attachPath(originalTrip, duplicate), visitor)).status).toBe(204);
  const markerKey = randomUUID();
  expect((await send('PUT', attachPath(markerTrip, duplicate), visitor, undefined, { key: markerKey })).status).toBe(204);
  const geo = server.app.get(GeoPublicationService);
  const manifest = {
    operationId: randomUUID(),
    tripId: originalTrip.trip_id,
    routes: [{ day_id: originalTrip.days[0]!.day_id, route_id: original.route_id, route_revision_id: original.route_revision_id }],
    poiIds: [duplicate.poi_id],
  };
  await geo.prepare(manifest);
  const published = await geo.read(manifest);
  expect(published).not.toBeNull();
  await expect(geo.readFeedMedia(manifest)).resolves.toEqual([{ id: photoId, source: 'poi' }]);

  const pending = await openCase(duplicate, primary);
  const applied = await confirm(pending, duplicate, primary);
  expect(await routeDraft(originalTrip, visitor)).toEqual(original);
  expect((await layer(markerTrip, visitor)).items.map(item => item.poi_id)).toEqual([duplicate.poi_id]);
  expect((await send('PUT', attachPath(markerTrip, duplicate), visitor, undefined, { key: markerKey })).status).toBe(204);
  expect((await send('PUT', attachPath(markerTrip, duplicate), visitor)).status).toBe(204);
  await merged(await send('PUT', attachPath(lateTrip, duplicate), visitor), 'PUT', attachApi, primary);
  await merged(await send('PUT', routePath(lateTrip), visitor, routeWithPoi(sourceCard)), 'PUT', routeApi, primary);
  expect((await layer(lateTrip, visitor)).items).toEqual([]);
  expect((await routeDraft(lateTrip, visitor)).points).toEqual([]);
  expect((await send('PUT', attachPath(lateTrip, primary), visitor)).status).toBe(204);
  const chosen = await saveRoute(lateTrip, visitor, routeWithPoi(await readPoi(primary)));
  expect(chosen.points[0]!.poi_id).toBe(primary.poi_id);

  const historicPoint = original.points[0]!;
  const originalBody = routeWithPoi(sourceCard, original.route_revision_id, historicPoint.point_id);
  const retained = await saveRoute(originalTrip, visitor, originalBody);
  expect(retained.points[0]).toMatchObject({ point_id: historicPoint.point_id, poi_id: duplicate.poi_id });
  const repeated = routeWithPoi(sourceCard, retained.route_revision_id);
  await merged(await send('PUT', routePath(originalTrip), visitor, repeated), 'PUT', routeApi, primary);
  await merged(await send('PUT', routePath(originalTrip), visitor, {
    ...repeated,
    points: [{ ...repeated.points[0], point_id: retained.points[1]!.point_id }, { ...repeated.points[1], point_id: historicPoint.point_id }],
  }), 'PUT', routeApi, primary);
  expect(await routeDraft(originalTrip, visitor)).toEqual(retained);

  const cleared = await saveRoute(originalTrip, visitor, { route_revision_id: retained.route_revision_id, points: [], tracks: [] });
  const restored = await json<Route>(await send('POST', `${routePath(originalTrip)}/restore`, visitor, {
    route_revision_id: cleared.route_revision_id,
    target_revision_id: original.route_revision_id,
  }), 200);
  expect(restored).toEqual({ ...original, route_revision_id: restored.route_revision_id });
  expect(await geo.read(manifest)).toEqual(published);
  await expect(geo.readFeedMedia(manifest)).resolves.toEqual([{ id: photoId, source: 'poi' }]);
  const laterPublic = { ...manifest, operationId: randomUUID(), routes: [{ ...manifest.routes[0]!, route_revision_id: restored.route_revision_id }] };
  await geo.prepare(laterPublic);
  await expect(geo.read(laterPublic)).resolves.not.toBeNull();

  const hiddenPrimary = await changeVisibility(primary, visitor, 'private');
  expect(await readPoi(duplicate)).toEqual(sourceCard);
  expect((await send('GET', `/pois/${primary.poi_id}`, owner)).status).toBe(404);
  await merged(await send('PUT', attachPath(await trip(visitor), duplicate), visitor), 'PUT', attachApi);
  expect(await geo.read(manifest)).toEqual(published);
  const reopened = await changeVisibility(hiddenPrimary, visitor, 'global');
  await approve(reopened);
  expect(await readPoi(duplicate)).toEqual(sourceCard);

  await changeVisibility(duplicate, owner, 'private');
  const deniedTrip = await trip(visitor);
  await problem(await send('GET', `/pois/${duplicate.poi_id}`, visitor), 'GET', '/pois/{poiId}', 404, 'NOT_FOUND');
  await problem(await send('PUT', attachPath(deniedTrip, duplicate), visitor), 'PUT', attachApi, 404, 'NOT_FOUND');
  await problem(await send('PUT', routePath(deniedTrip), visitor, routeWithPoi(sourceCard)), 'PUT', routeApi, 404, 'NOT_FOUND');
  expect(await geo.read(manifest)).toBeNull();
  await expect(geo.readFeedMedia(manifest)).resolves.toEqual([]);
  expect((await layer(markerTrip, visitor)).items).toEqual([]);
  const restricted = await readCase(pending.case_id);
  await duplicateJson(await decide(restricted, {
    action: 'withdraw',
    case_revision_id: restricted.case_revision_id,
    decision_id: applied.decision_id,
    reason: 'Исходная карточка закрыта',
  }), 201);
}, casesTimeout);

it('rechecks replacement targets and lets the recorded undo restore a historical duplicate marker', async () => {
  const [duplicate, primary] = await globalPair();
  const [originalTrip, futureTrip] = await Promise.all([trip(visitor), trip(visitor)]);
  const alternate = await globalPoi(visitor);
  const originalMarker = attachPath(originalTrip, duplicate);
  const originalMarkerKey = randomUUID();
  expect((await send('PUT', originalMarker, visitor, undefined, { key: originalMarkerKey })).status).toBe(204);
  expect((await send('PUT', attachPath(futureTrip, alternate), visitor)).status).toBe(204);

  const future = `/trips/${futureTrip.trip_id}/poi-replacements`;
  const incoming = { source_poi_id: alternate.poi_id, target_poi_id: duplicate.poi_id };
  const stale = await json<{ preview_token: string }>(await send('POST', `${future}/preview`, visitor, incoming), 200);
  await confirm(await openCase(duplicate, primary), duplicate, primary);
  await merged(await send('POST', `${future}/preview`, visitor, incoming), 'POST', replacePreviewApi, primary);
  await merged(await send('POST', future, visitor, { ...incoming, preview_token: stale.preview_token }), 'POST', replaceApi, primary);
  expect((await layer(futureTrip, visitor)).items.map(item => item.poi_id)).toEqual([alternate.poi_id]);

  const previous = `/trips/${originalTrip.trip_id}/poi-replacements`;
  const outgoing = { source_poi_id: duplicate.poi_id, target_poi_id: primary.poi_id };
  const preview = await json<{ preview_token: string }>(await send('POST', `${previous}/preview`, visitor, outgoing), 200);
  const replacement = await json<{ operation_id: string }>(await send('POST', previous, visitor, { ...outgoing, preview_token: preview.preview_token }), 200);
  expect((await layer(originalTrip, visitor)).items.map(item => item.poi_id)).toEqual([primary.poi_id]);
  expect((await send('PUT', originalMarker, visitor, undefined, { key: originalMarkerKey })).status).toBe(204);
  await merged(await send('PUT', originalMarker, visitor), 'PUT', attachApi, primary);
  expect((await layer(originalTrip, visitor)).items.map(item => item.poi_id)).toEqual([primary.poi_id]);

  await json(await send('POST', `${previous}/${replacement.operation_id}/undo`, visitor), 200);
  expect((await layer(originalTrip, visitor)).items.map(item => item.poi_id)).toEqual([duplicate.poi_id]);
}, casesTimeout);

it('rechecks a new route point after moderation commits during route construction', async () => {
  const [duplicate, primary] = await globalPair();
  const draft = await trip(visitor);
  const sourceCard = await readPoi(duplicate);
  const pending = await openCase(duplicate, primary);
  const providers = server.app.get(GeoProviders);
  const buildNormally = providers.withStableGraph.bind(providers);
  const translating = deferred<void>();
  const release = deferred<void>();
  const hold = vi.spyOn(providers, 'withStableGraph').mockImplementationOnce(async (build) => {
    translating.resolve();
    await release.promise;
    return buildNormally(build);
  });
  const write = send('PUT', routePath(draft), visitor, routeWithPoi(sourceCard));
  try {
    const first = await Promise.race([write.then(response => response.status), translating.promise]);
    expect(first).toBeUndefined();
    await confirm(pending, duplicate, primary);
  }
  finally {
    release.resolve();
    hold.mockRestore();
  }
  await merged(await write, 'PUT', routeApi, primary);
  expect((await routeDraft(draft, visitor)).points).toEqual([]);
}, casesTimeout);

it('retains the point when route persistence commits while moderation waits for its POI lock', async () => {
  const [duplicate, primary] = await globalPair();
  const draft = await trip(visitor);
  const sourceCard = await readPoi(duplicate);
  const pending = await openCase(duplicate, primary);
  const [written, decision] = await waitForCommitOrder(
    () => send('PUT', routePath(draft), visitor, routeWithPoi(sourceCard)),
    result => Boolean(result && typeof result === 'object' && 'revision' in result),
    () => decide(pending, mergeInput(pending, duplicate, primary)),
  );
  const saved = await json<Route>(written, 200);
  await duplicateJson(decision, 201);
  expect(saved.points[0]?.poi_id).toBe(duplicate.poi_id);
  expect(await routeDraft(draft, visitor)).toEqual(saved);
  expect((await readPoi(duplicate)).primary_poi_id).toBe(primary.poi_id);
}, casesTimeout);

it.each(['attach', 'merge'] as const)('serializes competing marker and moderation writes when %s commits first', async (first) => {
  const [duplicate, primary] = await globalPair();
  const draft = await trip(visitor);
  const pending = await openCase(duplicate, primary);
  const attach = () => send('PUT', attachPath(draft, duplicate), visitor);
  const merge = () => decide(pending, mergeInput(pending, duplicate, primary));
  const responses = first === 'attach'
    ? await waitForCommitOrder(attach, result => result === undefined, merge)
    : await waitForCommitOrder(merge, result => Boolean(result && typeof result === 'object' && 'decision_id' in result), attach);
  const [attached, decision] = first === 'attach' ? responses : [responses[1], responses[0]];
  await duplicateJson(decision, 201);
  if (first === 'attach') {
    expect(attached.status).toBe(204);
    expect((await layer(draft, visitor)).items.map(item => item.poi_id)).toEqual([duplicate.poi_id]);
  }
  else {
    await merged(attached, 'PUT', attachApi, primary);
    expect((await layer(draft, visitor)).items).toEqual([]);
  }
}, casesTimeout);

it('keeps already-created copies but blocks new copies with mandatory duplicate points and omits optional markers', async () => {
  const [duplicate, primary] = await globalPair();
  const [required, optional] = await Promise.all([trip(visitor), trip(visitor)]);
  const oldCard = await readPoi(duplicate);
  const route = await saveRoute(required, visitor, routeWithPoi(oldCard));
  expect((await send('PUT', attachPath(optional, duplicate), visitor)).status).toBe(204);
  const wholeCopy = `/trips/${required.trip_id}/copy`;
  const dayCopy = `${routePath(required)}/copy`;
  const originalDraft = await json<Trip>(await send('GET', `/trips/${required.trip_id}/draft`, visitor), 200);
  const whole = { trip_revision_id: originalDraft.trip_revision_id, include_photos: false };
  const day = { ...whole, route_revision_id: route.route_revision_id };
  const wholeKey = randomUUID();
  const dayKey = randomUUID();
  const postCopy = (path: string, input: object, key?: string) => send('POST', path, visitor, input, { key });
  const earlierWhole = await json<{ trip_id: string }>(await postCopy(wholeCopy, whole, wholeKey), 201);
  const earlierDay = await json<{ trip_id: string; route_id: string }>(await postCopy(dayCopy, day, dayKey), 201);
  const earlierWholeDraft = await json<Trip>(await send('GET', `/trips/${earlierWhole.trip_id}/draft`, visitor), 200);

  await confirm(await openCase(duplicate, primary), duplicate, primary);
  expect(await json(await postCopy(wholeCopy, whole, wholeKey), 201)).toEqual(earlierWhole);
  expect(await json(await postCopy(dayCopy, day, dayKey), 201)).toEqual(earlierDay);
  expect((await routeDraft(earlierWholeDraft, visitor)).points[0]?.poi_id).toBe(duplicate.poi_id);
  expect((await json<Route>(await send('GET', `/routes/${earlierDay.route_id}`, visitor), 200)).points[0]?.poi_id).toBe(duplicate.poi_id);
  expect(await json(await postCopy(wholeCopy, whole), 422)).toMatchObject({ code: 'ROUTE_GEOMETRY_RESTRICTED', blocked_day_number: 1 });
  await problem(await postCopy(dayCopy, day), 'POST', '/routes/{routeId}/copy', 422, 'ROUTE_GEOMETRY_RESTRICTED');

  const copied = await json<{ trip_id: string; omitted_poi_count: number }>(
    await postCopy(`/trips/${optional.trip_id}/copy`, { trip_revision_id: optional.trip_revision_id, include_photos: false }), 201,
  );
  expect(copied.omitted_poi_count).toBe(1);
  const copiedDraft = await json<Trip>(await send('GET', `/trips/${copied.trip_id}/draft`, visitor), 200);
  expect((await layer(copiedDraft, visitor)).items).toEqual([]);
  expect((await layer(optional, visitor)).items.map(item => item.poi_id)).toEqual([duplicate.poi_id]);
}, casesTimeout);

it('groups reversed pairs, preserves report receipts, and pages reports without leaking them to the author', async () => {
  const [first, second] = await globalPair();
  const key = randomUUID();
  const reason = 'Описание <b>проверено</b> у O\'Brien';
  const submitted = await report(first, second, owner, reason, key);
  expect(submitted).toEqual({ report_id: expect.stringMatching(/^[a-f0-9-]{36}$/u) });
  expect(await report(second, first, owner, reason, key)).toEqual(submitted);
  await expectProblem(await send('POST', reportsPath, owner, reportInput(second, first, 'Другой материал'), { key }), 409, 'IDEMPOTENCY_KEY_REUSED');
  const another = await report(second, first, visitor, 'Второе наблюдение', key);
  expect(another.report_id).not.toBe(submitted.report_id);
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'pending' });
  await expectProblem(await send('GET', `${reportsPath}/${submitted.report_id}`, visitor), 404, 'NOT_FOUND');

  const grouped = await caseFor(submitted.report_id);
  expect(grouped.pois).toEqual(expect.arrayContaining(revisions(first, second).map(revision => expect.objectContaining(revision))));
  expect(grouped.reports).toEqual(expect.arrayContaining([
    expect.objectContaining({ report_id: submitted.report_id, reason }),
    expect.objectContaining({ report_id: another.report_id, reason: 'Второе наблюдение' }),
  ]));
  expect(grouped.reports).toHaveLength(2);
  expect(grouped.next_reports_cursor).toBeNull();
  const firstPage = await readCase(grouped.case_id, '?reports_limit=1');
  expect(firstPage.reports).toHaveLength(1);
  expect(firstPage.next_reports_cursor).toEqual(expect.any(String));
  const next = await readCase(grouped.case_id, `?reports_limit=1&reports_cursor=${encodeURIComponent(firstPage.next_reports_cursor!)}`);
  expect(next.reports).toHaveLength(1);
  expect(next.next_reports_cursor).toBeNull();
  expect(new Set([...firstPage.reports!, ...next.reports!].map(entry => entry.report_id))).toEqual(new Set([submitted.report_id, another.report_id]));
}, casesTimeout);

it('opens a new cycle after rejection without changing old reports or receipts', async () => {
  const [first, second] = await globalPair();
  const key = randomUUID();
  const submitted = await report(first, second, owner, reportReason, key);
  const previous = await caseFor(submitted.report_id);
  const decisionKey = randomUUID();
  const reject = {
    action: 'reject',
    case_revision_id: previous.case_revision_id,
    poi_revisions: revisions(first, second),
    reason: 'Нужны дополнительные материалы',
  };
  const rejected = await json<Decision>(await decide(previous, reject, decisionKey), 201);
  expect(rejected).toEqual({ decision_id: expect.any(String), action: 'reject' });
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'rejected' });

  const resubmitted = await report(second, first, visitor, 'Добавлено совпадающее описание');
  const reopened = await caseFor(resubmitted.report_id);
  expect(reopened.case_id).not.toBe(previous.case_id);
  expect(reopened.reports?.map(({ report_id }) => report_id)).toEqual([resubmitted.report_id]);
  await confirm(reopened, first, second);
  expect(await readReport(resubmitted.report_id, visitor)).toEqual({ ...resubmitted, state: 'confirmed' });
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'rejected' });
  expect(await report(second, first, owner, reportReason, key)).toEqual(submitted);
  expect(await json(await decide(previous, reject, decisionKey), 201)).toEqual(rejected);
  expect(await readCase(previous.case_id)).toMatchObject({ state: 'rejected', current_decision: { decision_id: rejected.decision_id } });
  expect((await cases()).items.map(item => item.case_id)).not.toContain(previous.case_id);
}, casesTimeout);

it('checks session, CSRF, public approval, strict input, and the current moderation role', async () => {
  const [first, second] = await globalPair();
  const privatePlace = await newPoi(visitor, 'private');
  const unapproved = await newPoi(owner);
  const input = reportInput(first, second);
  await expectProblem(await send('POST', reportsPath, undefined, input), 401, 'SESSION_REQUIRED');
  await expectProblem(await send('POST', reportsPath, owner, input, { csrf: 'wrong-token' }), 403, 'CSRF_REJECTED');
  await expectProblem(await send('POST', reportsPath, owner, input, { key: false }), 400, 'INVALID_REQUEST');
  for (const invalid of [reportInput(first, first), { ...input, reason: ' ' }, { ...input, case_id: randomUUID() }]) {
    await expectProblem(await send('POST', reportsPath, owner, invalid), 400, 'INVALID_REQUEST');
  }
  for (const inaccessible of [privatePlace, unapproved, { poi_id: randomUUID(), poi_revision_id: randomUUID() }]) {
    await expectProblem(await send('POST', reportsPath, owner, reportInput(first, inaccessible)), 404, 'NOT_FOUND');
  }
  await expectProblem(await send('GET', casesPath), 401, 'SESSION_REQUIRED');
  await expectProblem(await send('GET', casesPath, visitor), 404, 'NOT_FOUND');
  await expectProblem(await send('GET', `${casesPath}?state=${encodeURIComponent('confirmed\'{}')}`, moderator), 400, 'INVALID_REQUEST');
  await expectProblem(await send('GET', `${reportsPath}/not-a-uuid`, owner), 400, 'INVALID_REQUEST');
  await expectProblem(await send('GET', `${casesPath}/${randomUUID()}`, moderator), 404, 'NOT_FOUND');

  const pending = await openCase(first, second);
  const decision = mergeInput(pending, first, second);
  await expectProblem(await send('GET', `${reportsPath}/${randomUUID()}`), 401, 'SESSION_REQUIRED');
  await expectProblem(await send('GET', `${casesPath}/${pending.case_id}`), 401, 'SESSION_REQUIRED');
  await expectProblem(await send('GET', `${casesPath}/${pending.case_id}?reports_cursor=bad%20cursor`, moderator), 400, 'INVALID_REQUEST');
  await expectProblem(await send('GET', `${casesPath}/${pending.case_id}`, visitor), 404, 'NOT_FOUND');
  await expectProblem(await send('POST', decisionsPath(pending.case_id), undefined, decision), 401, 'SESSION_REQUIRED');
  await expectProblem(await decide(pending, { ...decision, decision_id: randomUUID() }), 400, 'INVALID_REQUEST');
  await expectProblem(await decide(pending, decision, undefined, visitor), 404, 'NOT_FOUND');
  await expectProblem(await send('POST', decisionsPath(pending.case_id), moderator, decision, { csrf: 'wrong-token' }), 403, 'CSRF_REJECTED');
  const temporary = await actor();
  const key = randomUUID();
  await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, \'poi_moderator\')', [temporary.id]);
  const saved = await json<Decision>(await decide(pending, decision, key, temporary), 201);
  await identityPool.query('DELETE FROM identity.user_roles WHERE (user_id, role_code) = ($1, \'poi_moderator\')', [temporary.id]);
  await expectProblem(await decide(pending, decision, key, temporary), 404, 'NOT_FOUND');
  await expectProblem(await send('GET', `${casesPath}/${pending.case_id}`, temporary), 404, 'NOT_FOUND');
  expect((await readCase(pending.case_id)).current_decision?.decision_id).toBe(saved.decision_id);
}, casesTimeout);

it('redacts a closed pair while allowing withdrawal and preserving the original decision receipt', async () => {
  const [first, second] = await globalPair();
  const reportKey = randomUUID();
  const submitted = await report(first, second, owner, reportReason, reportKey);
  const pending = await caseFor(submitted.report_id);
  const decision = mergeInput(pending, first, second);
  const decisionKey = randomUUID();
  const merged = await json<Decision>(await decide(pending, decision, decisionKey), 201);
  const hidden = await changeVisibility(second, visitor, 'private');
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'unavailable' });
  await expectProblem(await send('POST', reportsPath, owner, reportInput(first, second), { key: reportKey }), 404, 'NOT_FOUND');
  const restricted = await readCase(pending.case_id);
  expect(restricted).toMatchObject({ state: 'needs_review', current_decision: { decision_id: merged.decision_id } });
  expect(restricted.pois).toHaveLength(1);
  expect(restricted.pois[0]).toMatchObject(revisions(first)[0]!);
  expect(restricted.current_decision).toEqual({ decision_id: merged.decision_id });
  expect(restricted).not.toHaveProperty('reports');
  expect(restricted).not.toHaveProperty('next_reports_cursor');
  expect(JSON.stringify(restricted)).not.toContain(second.poi_id);
  expect(JSON.stringify(restricted)).not.toContain(hidden.poi_revision_id);
  expect(JSON.stringify(restricted)).not.toContain(reportReason);
  expect(await json(await decide(pending, decision, decisionKey), 201)).toEqual(merged);

  const withdraw = {
    action: 'withdraw',
    case_revision_id: restricted.case_revision_id,
    decision_id: merged.decision_id,
    reason: 'Нужна новая проверка',
  };
  await expectProblem(await decide(restricted, { ...withdraw, decision_id: randomUUID() }), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  const withdrew = await json<Decision>(await decide(restricted, withdraw), 201);
  expect(withdrew.action).toBe('withdraw');
  expect(withdrew.decision_id).not.toBe(merged.decision_id);
  const restored = await changeVisibility(hidden, visitor, 'global');
  await approve(restored);
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'withdrawn' });
  expect(await readCase(pending.case_id)).toMatchObject({ state: 'withdrawn', current_decision: { decision_id: withdrew.decision_id } });
}, casesTimeout);

it('allows rejection without card revisions once a pending pair loses public access', async () => {
  const [first, second] = await globalPair();
  const submitted = await report(first, second);
  const pending = await caseFor(submitted.report_id);
  const reason = 'Материалы не подтверждают совпадение';
  const reject = { action: 'reject', case_revision_id: pending.case_revision_id, reason };
  await expectProblem(await decide(pending, reject), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  const closed = await changeVisibility(first, owner, 'private');
  const available = await readCase(pending.case_id);
  expect(available.pois).toEqual([expect.objectContaining(revisions(second)[0]!)]);
  expect(available).not.toHaveProperty('reports');
  await expectProblem(await decide(available, {
    ...reject,
    case_revision_id: available.case_revision_id,
    poi_revisions: revisions(first, second),
  }), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  await expectProblem(await decide(available, mergeInput(available, first, second)), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  const rejected = await duplicateJson<Decision>(await decide(available, { ...reject, case_revision_id: available.case_revision_id }), 201);
  expect(rejected.action).toBe('reject');
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'unavailable' });
  await approve(await changeVisibility(closed, owner, 'global'));
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'rejected' });
}, casesTimeout);

it('rejects a stale case or changed card before confirmation without replacing a recorded decision', async () => {
  const [first, second] = await globalPair();
  const pending = await openCase(first, second);
  const oldInput = mergeInput(pending, first, second);
  await expectProblem(await decide(pending, { ...oldInput, case_revision_id: randomUUID() }), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  const edited = await edit(second, visitor, { name: 'Уточнённая карточка' });
  await expectProblem(await decide(pending, oldInput), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  const ready = await readCase(pending.case_id);
  expect(ready).toMatchObject({ state: 'pending', current_decision: null });
  expect(ready.pois).toEqual(expect.arrayContaining([expect.objectContaining(revisions(edited)[0]!)]));
  const key = randomUUID();
  const acceptedInput = mergeInput(ready, first, edited);
  const accepted = await json<Decision>(await decide(ready, acceptedInput, key), 201);
  expect(await json(await decide(ready, acceptedInput, key), 201)).toEqual(accepted);
  await expectProblem(await decide(ready, { ...acceptedInput, reason: 'Другие материалы' }, key), 409, 'IDEMPOTENCY_KEY_REUSED');
  expect(await readCase(ready.case_id)).toMatchObject({
    state: 'confirmed',
    current_decision: { decision_id: accepted.decision_id, duplicate_poi_id: first.poi_id, primary_poi_id: second.poi_id },
  });
}, casesTimeout);

it('serializes competing directions and enforces a graph with multiple direct sources', async () => {
  const [first, second] = await globalPair();
  const [third, fourth, alternative] = await Promise.all([globalPoi(owner), globalPoi(visitor), globalPoi(owner)]);
  const pair = await openCase(first, second);
  const conflicting = await openCase(first, alternative);
  const [left, right, anotherTarget] = await Promise.all([
    decide(pair, mergeInput(pair, first, second)),
    decide(pair, mergeInput(pair, second, first)),
    decide(conflicting, mergeInput(conflicting, first, alternative)),
  ]);
  const responses = [left, right, anotherTarget];
  const accepted = responses.filter(response => response.status === 201);
  const denied = responses.filter(response => response.status === 409);
  expect(accepted).toHaveLength(1);
  expect(denied).toHaveLength(2);
  for (const response of denied) {
    await expectProblem(response, 409, 'POI_DUPLICATE_CASE_CONFLICT');
  }
  const [source, target] = accepted[0] === left ? [first, second] : accepted[0] === right ? [second, first] : [first, alternative];
  const intoSource = await openCase(third, source);
  const fromTarget = await openCase(target, fourth);
  const intoTarget = await openCase(third, target);
  await expectProblem(await decide(intoSource, mergeInput(intoSource, third, source)), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  await expectProblem(await decide(fromTarget, mergeInput(fromTarget, target, fourth)), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  await confirm(intoTarget, third, target);
  expect((await readCase(intoTarget.case_id)).current_decision).toMatchObject({ duplicate_poi_id: third.poi_id, primary_poi_id: target.poi_id });
}, casesTimeout);

it('keeps restored category and position versions suspended until a new explicit decision', async () => {
  const [first, second] = await globalPair();
  const submitted = await report(first, second);
  const pending = await caseFor(submitted.report_id);
  const original = await confirm(pending, first, second);
  const renamed = await edit(first, owner, { description: 'Дополнительная подсказка к месту' });
  expect((await readCase(pending.case_id)).state).toBe('confirmed');
  expect((await readPoi(first)).primary_poi_id).toBe(second.poi_id);
  const categories = await json<{ items: { category_id: string }[] }>(await send('GET', '/poi-categories'), 200);
  const otherCategory = categories.items.find(item => item.category_id !== categoryId)!;
  const recategorized = await edit(second, visitor, { category_id: otherCategory.category_id });
  expect((await readCase(pending.case_id)).state).toBe('needs_review');
  const restored = await edit(recategorized, visitor, { category_id: categoryId });
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'needs_review' });
  expect(await readPoi(first)).not.toHaveProperty('primary_poi_id');
  expect((await searchPois('global', first.name)).items).toEqual([]);
  const suspended = await readCase(pending.case_id);
  expect(suspended.current_decision).toEqual({ decision_id: original.decision_id, duplicate_poi_id: first.poi_id, primary_poi_id: second.poi_id });
  const [third, fourth] = await globalPair();
  const another = await openCase(third, fourth);
  await confirm(another, third, fourth);
  await changeVisibility(third, owner, 'private');
  const [fifth, sixth] = await globalPair();
  const newer = await openCase(fifth, sixth);
  expect((await cases('?limit=1')).items[0]?.case_id).toBe(newer.case_id);
  const page = await cases('?state=needs_review&limit=1');
  expect(page.items).toEqual([expect.objectContaining({ case_id: another.case_id, state: 'needs_review' })]);
  expect(page.next_cursor).toEqual(expect.any(String));
  await expectProblem(await send('GET', `${casesPath}?state=pending&cursor=${encodeURIComponent(page.next_cursor!)}`, moderator), 400, 'INVALID_REQUEST');
  const next = await cases(`?state=needs_review&limit=1&cursor=${encodeURIComponent(page.next_cursor!)}`);
  expect(next.items).toEqual([expect.objectContaining({ case_id: pending.case_id, state: 'needs_review' })]);
  expect(next.next_cursor).toBeNull();
  expect((await cases('?state=confirmed')).items.map(item => item.case_id)).not.toContain(pending.case_id);
  await expectProblem(await decide(suspended, mergeInput(suspended, restored, renamed, 'reconfirm')), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  const corrected = await json<Decision>(await decide(suspended, mergeInput(suspended, renamed, restored, 'reconfirm')), 201);
  expect(corrected.action).toBe('reconfirm');
  expect(corrected.decision_id).not.toBe(original.decision_id);
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'confirmed' });
  expect((await readPoi(first)).primary_poi_id).toBe(second.poi_id);

  const origin = (await json<Poi & { position: { lon: number; lat: number } }>(await send('GET', `/pois/${first.poi_id}`), 200)).position;
  const moved = await edit(renamed, owner, { position: { lon: origin.lon, lat: origin.lat + 0.002 } });
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'unavailable' });
  const movedBack = await edit(moved, owner, { position: origin });
  await approve(movedBack);
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'needs_review' });
  const movedCase = await readCase(pending.case_id);
  expect(movedCase.current_decision?.decision_id).toBe(corrected.decision_id);
  expect(await readPoi(first)).not.toHaveProperty('primary_poi_id');
  await duplicateJson(await decide(movedCase, {
    action: 'withdraw',
    case_revision_id: movedCase.case_revision_id,
    decision_id: corrected.decision_id,
    reason: 'Нужна новая проверка положения',
  }), 201);
  expect((await searchPois('global', first.name)).items.map(item => item.poi.poi_id)).toEqual([first.poi_id]);
}, casesTimeout);

it('rolls back the decision, case version, and receipt when persistence fails before commit', async () => {
  const [first, second] = await globalPair();
  const pending = await openCase(first, second);
  const command = mergeInput(pending, first, second);
  const key = randomUUID();
  const database = server.app.get(GeoDatabase);
  const transaction = database.transaction.bind(database);
  const failure = vi.spyOn(database, 'transaction').mockImplementationOnce(execute => transaction(async (client) => {
    await execute(client);
    throw new Error('Decision interrupted before commit');
  }));
  try {
    await expectProblem(await decide(pending, command, key), 503, 'DEPENDENCY_UNAVAILABLE');
    expect(failure).toHaveBeenCalledOnce();
  }
  finally {
    failure.mockRestore();
  }
  expect(await readCase(pending.case_id)).toEqual(pending);
  const result = await json<Decision>(await decide(pending, command, key), 201);
  expect(await json(await decide(pending, command, key), 201)).toEqual(result);
  expect(await readCase(pending.case_id)).toMatchObject({ state: 'confirmed', current_decision: { decision_id: result.decision_id } });
}, casesTimeout);

it('covers every Geo API declared to return the merged-POI conflict', () => {
  expect([...seen].filter(entry => entry.endsWith(' POI_MERGED')).sort())
    .toEqual(declaredErrors().filter(entry => entry.endsWith(' POI_MERGED')).sort());
});
