import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import process from 'node:process';
import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { GeoProviders } from '../src/geo/providers/index.js';
import { GeoPublicationService } from '../src/geo/publication/geo-publication.service.js';
import { AiRouteImports } from '../src/geo/routes/ai-route-imports.js';
import { RouteService } from '../src/geo/routes/route.service.js';
import {
  actor,
  approve,
  browserOrigin,
  categoryId,
  configurePlaceSearchFixture,
  createPoi,
  declaredErrors,
  draftBody,
  geoPool,
  json,
  moderator,
  owner,
  ownerTrip,
  positions,
  problem,
  routePath,
  seen,
  send,
  server,
  start,
  trip,
  unavailable,
  visitor,
  visitorTrip,
} from './geo-http-fixture.js';
import {
  largeTripCover,
  tripCover,
} from './trip-cover-fixture.js';
import type {
  ErrorProbe,
  Poi,
  Position,
  Route,
  Track,
  Trip,
} from './geo-http-fixture.js';

type RouteTextResult = {
  route_id: string;
  route_revision_id: string;
  target: { kind: 'point' | 'track'; id: string };
  changes: {
    name?: string | null;
    description?: string | null;
    difficulty?: string | null;
    surface_override?: string | null;
  };
};

type PoiSearchResult = { items: { poi: Poi; category_label: string; distance_m?: number; in_trip: boolean }[] };
type PoiDuplicateResult = { items: { poi: Poi; kind: 'likely' | 'similar'; distance_m: number }[]; review_token: string };
type PoiReplacementPreview = {
  source: { poi: Poi; in_trip: boolean };
  target: { poi: Poi; in_trip: boolean };
  replaces_marker: boolean;
  days: {
    route_id: string;
    route_revision_id: string;
    points: { point_id: string; name?: string }[];
    tracks: { track_id: string; before: unknown; after: unknown }[];
    issue?: { reason: string };
    publication_restricted: boolean;
  }[];
  preview_token?: string;
};
type PoiReplacementResult = {
  operation_id: string;
  poi_id: string;
  replaced_stops: number;
  routes: { route_id: string; route_revision_id: string }[];
};

function fromEquatorialMetres(lon: number, metres: number): Position {
  return { lon: lon + metres * 180 / (Math.PI * 6_378_137), lat: 0 };
}

const reorderApi = '/routes/{routeId}/reorder';
const reorderPreviewApi = `${reorderApi}/preview`;
const trackDeletionPreviewApi = '/routes/{routeId}/tracks/{trackId}/deletion-preview';
const trackDeletionApi = '/routes/{routeId}/delete-track';
const gapConnectionApi = '/routes/{routeId}/connect-gap';
const recalculateElevationApi = '/routes/{routeId}/recalculate-elevation';
const routeDayCopyApi = '/routes/{routeId}/copy';
const poiReplacementApi = '/trips/{tripId}/poi-replacements';
const poiReplacementPreviewApi = `${poiReplacementApi}/preview`;
const poiReplacementUndoApi = `${poiReplacementApi}/{operationId}/undo`;
const placeSearchApi = '/trips/{tripId}/place-search';
const placeSearchPoiApi = `${placeSearchApi}/pois/{poiId}`;
const routeFilePreviewApi = '/route-files/preview';
const routeFileImportApi = '/routes/{routeId}/file-import';
const routeFileExportApi = '/routes/{routeId}/file-export';
const importedLines = [
  { name: 'Изгиб & берег', geometry: { type: 'LineString', coordinates: [[84.94, 56.48], [84.943, 56.482], [84.946, 56.48]] } },
  { name: 'Финиш', geometry: { type: 'LineString', coordinates: [[84.95, 56.485], [84.953, 56.488], [84.956, 56.485]] } },
] as const;
const gpxRouteFile = `<gpx version="1.1" creator="Tropio fixture" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="56.49" lon="84.96"/>
  <trk><name>Изгиб &amp; берег</name><trkseg>
    <trkpt lat="56.48" lon="84.94"><ele>128</ele><time>2026-07-07T04:05:06Z</time></trkpt>
    <trkpt lat="56.482" lon="84.943"/><trkpt lat="56.48" lon="84.946"/>
  </trkseg></trk>
  <trk><name>Финиш</name><trkseg><trkpt lat="56.485" lon="84.95"/>
    <trkpt lat="56.488" lon="84.953"/><trkpt lat="56.485" lon="84.956"/>
  </trkseg></trk>
</gpx>`;
const geoJsonRouteFile = JSON.stringify({
  type: 'FeatureCollection',
  features: importedLines.map(({ name, geometry }) => ({ type: 'Feature', properties: { name }, geometry })),
});

type RouteFilePreview = { segments: typeof importedLines; ignored: string[] };

function exportRouteFile(path: string, format: string, revision: string) {
  return `${path}/file-export?${new URLSearchParams({ format, route_revision_id: revision })}`;
}

const photonRequests: Request[] = [];
let photonReply: (url: URL) => Response | Promise<Response> = () => photonFeatures();
const livePlaceSearchUrl = process.env.TROPIO_PLACE_SEARCH_LIVE_PHOTON_URL;

configurePlaceSearchFixture(async (input, init) => {
  const request = new Request(input, init);
  photonRequests.push(request);
  return photonReply(new URL(request.url));
});

type PlaceSearchResult = {
  items: ({ kind: 'poi'; poi_id: string; in_trip: boolean } | { kind: 'external'; result_key: string })[];
  external_status: 'ready' | 'partial' | 'unavailable';
};

function photonFeatures(...features: object[]) {
  return Response.json({ type: 'FeatureCollection', features });
}

function externalPlace(name: string, osm_id: number, position: Position = positions[0]) {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [position.lon, position.lat] },
    properties: {
      type: 'house',
      osm_id,
      osm_type: 'N',
      osm_key: 'amenity',
      osm_value: 'restaurant',
      name,
      city: 'Нальчик',
    },
  };
}

function placeSearch(tripId: string, q: string, near?: string) {
  const query = new URLSearchParams({ q, ...(near ? { near } : {}) });
  return `/trips/${tripId}/place-search?${query}`;
}

function selectPlacePoi(tripId: string, poiId: string, scope = 'all') {
  return `/trips/${tripId}/place-search/pois/${poiId}?scope=${scope}`;
}

function connection(start_point_id: string, end_point_id: string, build_mode = 'straight', transport_mode = 'foot') {
  return {
    start_point_id,
    end_point_id,
    build_mode,
    transport_mode,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((fulfill) => {
    resolve = fulfill;
  });
  return { promise, resolve };
}

describe('GIS-04 through the BFF', () => {
  it('copies a whole personal trip once, preserving the program, point-only day, and selected owner media', async () => {
    const cover = await tripCover('png');
    const created = await json<Trip>(await send('POST', '/trips', owner, {
      title: 'Три дня на Томи',
      description: 'Прогулки по берегу',
      timezone: 'Asia/Tomsk',
      start_date: '2027-01-09',
      end_date: '2027-01-13',
      difficulty: 'Легко',
      equipment: [{ label: 'Фонарь', required: true }, { label: 'Кружка', required: false }],
      cover,
    }), 201);
    const tripPath = `/trips/${created.trip_id}`;
    const bound = await json<Trip>(await send('PUT', `/days/${created.days[0]!.day_id}/route`, owner, {
      trip_revision_id: created.trip_revision_id,
    }), 200);
    const firstPath = routePath(bound);
    const allowed = await createPoi(owner, 'private');
    const schedule = { local_date: '2027-01-09', local_time: '10:00', timezone: 'Asia/Tomsk' };
    const first = await json<Route>(await send('PUT', firstPath, owner, {
      ...draftBody([positions[0], positions[1]], ['foot']),
      points: [{
        position: positions[0],
        name: 'Старт',
        schedule,
        poi_id: allowed.poi_id,
      }, { position: positions[1], name: 'Финиш' }],
    }), 200);
    const photo = await tripCover('jpeg');
    const uploaded = await json<{ media_id: string }>(await send('POST', `${firstPath}/media`, owner, {
      ...photo,
      route_revision_id: first.route_revision_id,
      point_id: first.points[0]!.point_id,
    }), 201);
    const restDay = await json<Trip>(await send('POST', `${tripPath}/days`, owner, {
      trip_revision_id: bound.trip_revision_id,
      local_date: '2027-01-11',
      description: 'День отдыха',
      notes: 'Свободная программа',
    }), 201);
    const pointDay = await json<Trip>(await send('POST', `${tripPath}/days`, owner, {
      trip_revision_id: restDay.trip_revision_id,
      local_date: '2027-01-13',
      description: 'Точка будущего маршрута',
    }), 201);
    const withPointRoute = await json<Trip>(await send('PUT', `/days/${pointDay.days[2]!.day_id}/route`, owner, {
      trip_revision_id: pointDay.trip_revision_id,
    }), 200);
    await json<Route>(await send('PUT', `/routes/${withPointRoute.days[2]!.route_id}`, owner, {
      route_revision_id: null,
      points: [{ position: positions[2], name: 'Будущая опора' }],
      tracks: [],
    }), 200);
    const scoped = await json<Poi>(await send('POST', '/pois', owner, {
      category_id: categoryId,
      name: 'Частная подборка у берега',
      position: positions[3],
      visibility: 'trip',
      scope_trip_id: created.trip_id,
    }), 201);
    for (const place of [allowed, scoped]) {
      expect((await send('PUT', `${tripPath}/pois/${place.poi_id}`, owner)).status).toBe(204);
    }
    const source = await json<Trip>(await send('GET', `${tripPath}/draft`, owner), 200);
    const input = { trip_revision_id: source.trip_revision_id, include_photos: true };
    const key = randomUUID();
    type Copy = { trip_id: string; cover_copied: boolean; cover_omitted: boolean; omitted_poi_count: number; copied_photo_count: number };
    const [copy, replay] = await Promise.all([1, 2].map(async () => json<Copy>(await send('POST', `${tripPath}/copy`, owner, input, { key }), 201)));
    expect(copy).toEqual(replay);
    expect(copy).toMatchObject({
      cover_copied: true,
      cover_omitted: false,
      copied_photo_count: 1,
      omitted_poi_count: 1,
    });
    type CopiedDraft = Trip & { cover_id: string | null };
    const target = await json<CopiedDraft>(await send('GET', `/trips/${copy!.trip_id}/draft`, owner), 200);
    expect(target).toMatchObject({
      description: 'Прогулки по берегу',
      timezone: 'Asia/Tomsk',
      publication_id: null,
      start_date: null,
      end_date: null,
      equipment: [{ label: 'Фонарь', required: true }, { label: 'Кружка', required: false }],
      days: [{ local_date: null }, {
        local_date: null,
        route_id: null,
        description: 'День отдыха',
        notes: 'Свободная программа',
      }, { local_date: null }],
    });
    expect(target.days).toHaveLength(3);
    expect(target.days[0]!.day_id).not.toBe(source.days[0]!.day_id);
    const clonedFirst = await json<Route>(await send('GET', routePath(target), owner), 200);
    expect(clonedFirst.tracks[0]).toMatchObject({ geometry: first.tracks[0]!.geometry, distance_m: first.tracks[0]!.distance_m });
    expect(clonedFirst.points[0]).toMatchObject({ schedule: { ...schedule, local_date: null } });
    expect(clonedFirst.points[0]!.point_id).not.toBe(first.points[0]!.point_id);
    const pointOnly = await json<Route>(await send('GET', `/routes/${target.days[2]!.route_id}`, owner), 200);
    expect(pointOnly.points).toMatchObject([{ name: 'Будущая опора', position: positions[2] }]);
    expect(pointOnly.tracks).toEqual([]);
    const media = await json<{ items: { id: string }[] }>(await send('GET', `${routePath(target)}/media?route_revision_id=${clonedFirst.route_revision_id}`, owner), 200);
    expect(media.items).toHaveLength(1);
    expect(media.items[0]!.id).not.toBe(uploaded.media_id);
    expect(target.cover_id).toBeTruthy();
    const loadedCover = await send('GET', `/trips/${copy!.trip_id}/covers/${target.cover_id}`, owner);
    expect(loadedCover.status).toBe(200);
    expect(Buffer.from(await loadedCover.arrayBuffer())).toEqual(Buffer.from(cover.data_base64, 'base64'));
    expect((await send('GET', `/trips/${copy!.trip_id}/covers/${target.cover_id}`, visitor)).status).toBe(404);
    expect((await send('POST', `${tripPath}/copy`, visitor, input)).status).toBe(404);
    expect((await send('POST', `${tripPath}/copy`, owner, { ...input, include_photos: false }, { key })).status).toBe(409);
    const clean = await json<Copy>(await send('POST', `${tripPath}/copy`, owner, { ...input, include_photos: false }), 201);
    expect(clean).toMatchObject({ cover_copied: false, cover_omitted: false, copied_photo_count: 0 });
    expect((await json<CopiedDraft>(await send('GET', `/trips/${clean.trip_id}/draft`, owner), 200)).cover_id).toBeNull();
    const beforeReplay = await json(await send('GET', '/me/trips?collection=created&status=draft&limit=100', owner), 200);
    const restricted = await json<Poi>(await send('PATCH', `/pois/${allowed.poi_id}/visibility`, owner, {
      poi_revision_id: allowed.poi_revision_id,
      visibility: 'trip',
      scope_trip_id: source.trip_id,
    }), 200);
    const blockedReplay = await json(await send('POST', `${tripPath}/copy`, owner, input, { key }), 409);
    expect(blockedReplay).toMatchObject({ code: 'COPY_RESULT_RESTRICTED', blocked_day_number: 1 });
    await json<Poi>(await send('PATCH', `/pois/${allowed.poi_id}/visibility`, owner, {
      poi_revision_id: restricted.poi_revision_id,
      visibility: 'private',
    }), 200);
    expect(await json<Copy>(await send('POST', `${tripPath}/copy`, owner, input, { key }), 201)).toEqual(copy);
    expect(await json(await send('GET', '/me/trips?collection=created&status=draft&limit=100', owner), 200)).toEqual(beforeReplay);
  }, 30_000);

  it('rejects a whole trip copy on a later restricted day without exposing a partial draft', async () => {
    const source = await trip(owner);
    const path = `/trips/${source.trip_id}`;
    await json<Route>(await send('PUT', routePath(source), owner, draftBody([positions[0], positions[1]], ['foot'])), 200);
    const twoDays = await json<Trip>(await send('POST', `${path}/days`, owner, {
      trip_revision_id: source.trip_revision_id,
      description: 'Другой день',
    }), 201);
    const bound = await json<Trip>(await send('PUT', `/days/${twoDays.days[1]!.day_id}/route`, owner, {
      trip_revision_id: twoDays.trip_revision_id,
    }), 200);
    const poi = await createPoi(owner, 'trip', source.trip_id);
    await json<Route>(await send('PUT', `/routes/${bound.days[1]!.route_id}`, owner, {
      ...draftBody([positions[0], positions[3]], ['foot']),
      points: [{ position: positions[0], poi_id: poi.poi_id }, { position: positions[3] }],
    }), 200);
    const current = await json<Trip>(await send('GET', `${path}/draft`, owner), 200);
    const list = '/me/trips?collection=created&status=draft&limit=100';
    const before = await json(await send('GET', list, owner), 200);
    const response = await json<{ code: string; blocked_day_number: number }>(await send('POST', `${path}/copy`, owner, {
      trip_revision_id: current.trip_revision_id,
      include_photos: false,
    }), 422);
    expect(response).toMatchObject({ code: 'ROUTE_GEOMETRY_RESTRICTED', blocked_day_number: 2 });
    expect(await json(await send('GET', list, owner), 200)).toEqual(before);
  }, 30_000);

  it('copies a saved day once, preserves route data and includes owner photos only when requested', async () => {
    const source = await trip(owner);
    const path = routePath(source);
    const poi = await createPoi(owner, 'private');
    const schedule = { local_date: '2026-12-11', local_time: '10:00', timezone: 'Asia/Tomsk' };
    const original = await json<Route>(await send('PUT', path, owner, {
      route_revision_id: null,
      allow_gaps: true,
      points: [
        {
          position: positions[0],
          poi_id: poi.poi_id,
          name: 'Старт',
          schedule,
        },
        { position: positions[1], name: 'Поворот' },
        { position: positions[2], description: 'Финиш' },
      ],
      tracks: [{
        start_point_index: 0,
        transport_mode: 'foot',
        build_mode: 'straight',
        name: 'Тропа',
      }],
    }), 200);
    const photo = await tripCover('png');
    const uploaded = await json<{ route_revision_id: string; media_id: string }>(await send('POST', `${path}/media`, owner, {
      ...photo,
      route_revision_id: original.route_revision_id,
      point_id: original.points[0]!.point_id,
    }), 201);
    const savedTrip = await json<Trip>(await send('GET', `/trips/${source.trip_id}/draft`, owner), 200);
    const command = { trip_revision_id: savedTrip.trip_revision_id, route_revision_id: uploaded.route_revision_id, include_photos: false };
    const key = randomUUID();
    const endpoint = `${path}/copy`;
    type Copy = { trip_id: string; day_id: string; route_id: string; route_revision_id: string; copied_photo_count: number; omitted_photo_count: number };
    const [copy, replay] = await Promise.all([1, 2].map(async () => json<Copy>(await send('POST', endpoint, owner, command, { key }), 201)));
    expect(copy).toEqual(replay);
    expect(copy).toMatchObject({ copied_photo_count: 0, omitted_photo_count: 0 });
    expect(copy!.trip_id).not.toBe(source.trip_id);
    expect(copy!.day_id).not.toBe(source.days[0]!.day_id);
    expect(copy!.route_id).not.toBe(original.route_id);
    expect(copy!.route_revision_id).not.toBe(uploaded.route_revision_id);
    const copiedTrip = await json<Trip>(await send('GET', `/trips/${copy!.trip_id}/draft`, owner), 200);
    expect(copiedTrip).toMatchObject({
      publication_id: null,
      start_date: null,
      end_date: null,
      days: [{ day_id: copy!.day_id, route_id: copy!.route_id, local_date: null }],
    });
    expect(copiedTrip.days).toHaveLength(1);
    const targetPath = `/routes/${copy!.route_id}`;
    const target = await json<Route>(await send('GET', targetPath, owner), 200);
    expect(target.points).toHaveLength(3);
    expect(target.points[0]).toMatchObject({ name: 'Старт', poi_id: poi.poi_id, schedule: { ...schedule, local_date: null } });
    expect(target.points[0]!.point_id).not.toBe(original.points[0]!.point_id);
    expect(target.tracks).toHaveLength(1);
    expect(target.tracks[0]).toMatchObject({
      geometry: original.tracks[0]!.geometry,
      name: 'Тропа',
      distance_m: original.tracks[0]!.distance_m,
      start_point_id: target.points[0]!.point_id,
      end_point_id: target.points[1]!.point_id,
    });
    expect(target.tracks[0]!.track_id).not.toBe(original.tracks[0]!.track_id);
    expect(await json(await send('GET', `${targetPath}/media?route_revision_id=${copy!.route_revision_id}`, owner), 200)).toMatchObject({ items: [] });
    expect((await send('GET', targetPath, visitor)).status).toBe(404);
    expect((await send('PATCH', targetPath, owner, {
      route_revision_id: target.route_revision_id,
      target: { kind: 'point', id: target.points[0]!.point_id },
      changes: { name: 'Новый старт' },
    })).status).toBe(200);
    expect((await json<Route>(await send('GET', path, owner), 200)).points[0]).toMatchObject({ name: 'Старт', schedule });

    await problem(await send('POST', endpoint, owner, { ...command, include_photos: true }, { key }), 'POST', routeDayCopyApi, 409, 'IDEMPOTENCY_KEY_REUSED');
    const noisy = await json<Copy>(await send('POST', endpoint, owner, { ...command, include_photos: true }), 201);
    expect(noisy.copied_photo_count).toBe(1);
    const noisyMedia = await json<{ items: { id: string; href: string }[] }>(await send('GET', `/routes/${noisy.route_id}/media?route_revision_id=${noisy.route_revision_id}`, owner), 200);
    expect(noisyMedia.items).toHaveLength(1);
    expect(noisyMedia.items[0]!.id).not.toBe(uploaded.media_id);
    const copiedImage = await send('GET', noisyMedia.items[0]!.href.replace(/^\/api\/v1/, ''), owner);
    expect(copiedImage.status).toBe(200);
    expect(Buffer.from(await copiedImage.arrayBuffer())).toEqual(Buffer.from(photo.data_base64, 'base64'));
    const restricted = await json<Poi>(await send('PATCH', `/pois/${poi.poi_id}/visibility`, owner, {
      poi_revision_id: poi.poi_revision_id,
      visibility: 'trip',
      scope_trip_id: source.trip_id,
    }), 200);
    await problem(await send('POST', endpoint, owner, command, { key }), 'POST', routeDayCopyApi, 409, 'COPY_RESULT_RESTRICTED');
    await json<Poi>(await send('PATCH', `/pois/${poi.poi_id}/visibility`, owner, {
      poi_revision_id: restricted.poi_revision_id,
      visibility: 'private',
    }), 200);
    expect(await json<Copy>(await send('POST', endpoint, owner, command, { key }), 201)).toEqual(copy);
  }, 30_000);

  it('checks copy access, expected revisions and the destination POI scope without a visible partial trip', async () => {
    const source = await trip(owner);
    const poi = await createPoi(owner, 'trip', source.trip_id);
    const path = routePath(source);
    const route = await json<Route>(await send('PUT', path, owner, {
      route_revision_id: null,
      points: [{ position: positions[0], poi_id: poi.poi_id }, { position: positions[1] }],
      tracks: [{ build_mode: 'straight', transport_mode: 'foot' }],
    }), 200);
    const savedTrip = await json<Trip>(await send('GET', `/trips/${source.trip_id}/draft`, owner), 200);
    const body = { trip_revision_id: savedTrip.trip_revision_id, route_revision_id: route.route_revision_id, include_photos: false };
    const endpoint = `${path}/copy`;
    await problem(await send('POST', endpoint, undefined, body), 'POST', routeDayCopyApi, 401, 'SESSION_REQUIRED');
    await problem(await send('POST', endpoint, owner, body, { csrf: 'invalid' }), 'POST', routeDayCopyApi, 403, 'CSRF_REJECTED');
    await problem(await send('POST', endpoint, visitor, body), 'POST', routeDayCopyApi, 404, 'NOT_FOUND');
    await problem(await send('POST', endpoint, owner, body, { key: false }), 'POST', routeDayCopyApi, 400, 'INVALID_REQUEST');
    await problem(await send('POST', endpoint, owner, { ...body, trip_revision_id: randomUUID() }), 'POST', routeDayCopyApi, 409, 'TRIP_REVISION_CONFLICT');
    await problem(await send('POST', endpoint, owner, { ...body, route_revision_id: randomUUID() }), 'POST', routeDayCopyApi, 409, 'ROUTE_REVISION_CONFLICT');
    const list = '/me/trips?collection=created&status=draft&limit=100';
    const before = await json(await send('GET', list, owner), 200);
    await problem(await send('POST', endpoint, owner, body), 'POST', routeDayCopyApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');
    expect(await json(await send('GET', list, owner), 200)).toEqual(before);
    await problem(await send('POST', endpoint, owner, body, { server: unavailable }), 'POST', routeDayCopyApi, 503, 'DEPENDENCY_UNAVAILABLE');
    const empty = await json<Route>(await send('PUT', path, owner, draftBody([], [], route.route_revision_id)), 200);
    const currentTrip = await json<Trip>(await send('GET', `/trips/${source.trip_id}/draft`, owner), 200);
    const afterClear = await json(await send('GET', list, owner), 200);
    await problem(await send('POST', endpoint, owner, {
      ...body,
      trip_revision_id: currentTrip.trip_revision_id,
      route_revision_id: empty.route_revision_id,
    }), 'POST', routeDayCopyApi, 422, 'INVALID_ROUTE_TOPOLOGY');
    expect(await json(await send('GET', list, owner), 200)).toEqual(afterClear);
  }, 30_000);

  it.each([
    { format: 'gpx', contents: gpxRouteFile, expectedIgnored: ['elevation', 'time', 'other_features'] },
    { format: 'geojson', contents: geoJsonRouteFile, expectedIgnored: [] },
  ])('round-trips $format bends, track names and an unconnected gap', async ({ format, contents, expectedIgnored }) => {
    const path = routePath(await trip(owner));
    const empty = await json<Route>(await send('GET', path, owner), 200);
    const file = { format, contents };
    const preview = await json<RouteFilePreview>(await send('POST', routeFilePreviewApi, owner, file, { key: false }), 200);
    expect(preview.segments).toEqual(importedLines);
    expect([...preview.ignored].sort()).toEqual([...expectedIgnored].sort());
    await expect(json<Route>(await send('GET', path, owner), 200)).resolves.toEqual(empty);

    const body = { ...file, route_revision_id: empty.route_revision_id, transport_mode: 'bicycle' };
    const key = randomUUID();
    const draft = await json<Route>(await send('POST', `${path}/file-import`, owner, body, { key }), 200);
    expect(draft.route_revision_id).not.toBe(empty.route_revision_id);
    expect(draft.points).toHaveLength(4);
    expect(draft.tracks).toHaveLength(2);
    expect(draft.tracks[0]).toMatchObject({
      ...importedLines[0],
      start_point_id: draft.points[0]!.point_id,
      end_point_id: draft.points[1]!.point_id,
      status: 'ready',
      transport_mode: 'bicycle',
    });
    expect(draft.tracks[1]).toMatchObject({
      ...importedLines[1],
      start_point_id: draft.points[2]!.point_id,
      end_point_id: draft.points[3]!.point_id,
      status: 'ready',
      transport_mode: 'bicycle',
    });
    expect(draft.tracks.every(track => track.distance_m > 0 && !track.elevation_profile)).toBe(true);
    await expect(json<Route>(await send('POST', `${path}/file-import`, owner, body, { key }), 200)).resolves.toEqual(draft);

    for (const exportFormat of ['gpx', 'geojson']) {
      const { contents: exported } = await json<{ contents: string }>(
        await send('GET', exportRouteFile(path, exportFormat, draft.route_revision_id), owner), 200,
      );
      const checked = await json<RouteFilePreview>(await send('POST', routeFilePreviewApi, owner, {
        format: exportFormat,
        contents: exported,
      }, { key: false }), 200);
      expect(checked).toEqual({ segments: importedLines, ignored: [] });
    }
  });

  it('protects route file writes and pinned reads against stale revisions, repeated commands and foreign sessions', async () => {
    const path = routePath(await trip(owner));
    const imported = `${path}/file-import`;
    const file = { format: 'geojson', contents: geoJsonRouteFile };
    const key = randomUUID();
    const body = { ...file, route_revision_id: null, transport_mode: 'foot' };
    const [first, second] = await Promise.all([
      send('POST', imported, owner, body, { key }),
      send('POST', imported, owner, body),
    ]);
    const [success, conflict] = first.ok ? [first, second] : [second, first];
    const route = await json<Route>(success, 200);
    expect(await problem(conflict, 'POST', routeFileImportApi, 409, 'ROUTE_REVISION_CONFLICT')).toMatchObject({
      current_route_revision_id: route.route_revision_id,
    });
    const revision = route.route_revision_id;

    const currentBody = { ...body, route_revision_id: revision };
    await problem(await send('POST', imported, owner, currentBody), 'POST', routeFileImportApi, 409, 'ROUTE_IMPORT_NOT_EMPTY');
    const exportPath = exportRouteFile(path, 'gpx', revision);
    await problem(await send('GET', exportRouteFile(path, 'gpx', randomUUID()), owner), 'GET', routeFileExportApi, 409, 'ROUTE_REVISION_CONFLICT');
    for (const [method, api, endpoint, input] of [
      ['POST', routeFileImportApi, imported, currentBody],
      ['GET', routeFileExportApi, exportPath, undefined],
    ] as const) {
      await problem(await send(method, endpoint, visitor, input), method, api, 404, 'NOT_FOUND');
      await problem(await send(method, endpoint, undefined, input), method, api, 401, 'SESSION_REQUIRED');
      await problem(await send(method, endpoint, owner, input, { server: unavailable }), method, api, 503, 'DEPENDENCY_UNAVAILABLE');
    }
    await problem(await send('GET', exportRouteFile(path, 'bad', revision), owner), 'GET', routeFileExportApi, 400, 'INVALID_REQUEST');
    await problem(await send('POST', imported, owner, currentBody, { key: false }), 'POST', routeFileImportApi, 400, 'INVALID_REQUEST');
    await problem(await send('POST', imported, owner, currentBody, { csrf: 'invalid' }), 'POST', routeFileImportApi, 403, 'CSRF_REJECTED');
    const otherKey = randomUUID();
    const other = routePath(await trip(owner));
    await json<Route>(await send('POST', `${other}/file-import`, owner, body, { key: otherKey }), 200);
    await problem(await send('POST', `${other}/file-import`, owner, { ...body, transport_mode: 'car' }, { key: otherKey }),
      'POST', routeFileImportApi, 409, 'IDEMPOTENCY_KEY_REUSED');
    await expect(json<Route>(await send('GET', path, owner), 200)).resolves.toEqual(route);
  });

  it('validates route file contents before persisting any geometry', async () => {
    const file = { format: 'geojson', contents: geoJsonRouteFile };
    await problem(await send('POST', routeFilePreviewApi, undefined, file, { key: false }),
      'POST', routeFilePreviewApi, 401, 'SESSION_REQUIRED');
    await problem(await send('POST', routeFilePreviewApi, owner, file, { key: false, csrf: 'invalid' }),
      'POST', routeFilePreviewApi, 403, 'CSRF_REJECTED');
    await problem(await send('POST', routeFilePreviewApi, owner, { ...file, contents: 'x'.repeat(512 * 1024 + 1) }, { key: false }),
      'POST', routeFilePreviewApi, 400, 'INVALID_REQUEST');
    const brokenLine = { ...file, contents: JSON.stringify({ type: 'LineString', coordinates: [[84.94, 56.48]] }) };
    await problem(await send('POST', routeFilePreviewApi, owner, brokenLine, { key: false }),
      'POST', routeFilePreviewApi, 422, 'INVALID_ROUTE_TOPOLOGY');
    const path = routePath(await trip(owner));
    const empty = await json<Route>(await send('GET', path, owner), 200);
    await problem(await send('POST', `${path}/file-import`, owner, {
      ...brokenLine,
      route_revision_id: empty.route_revision_id,
      transport_mode: 'foot',
    }), 'POST', routeFileImportApi, 422, 'INVALID_ROUTE_TOPOLOGY');
    await expect(json<Route>(await send('GET', path, owner), 200)).resolves.toEqual(empty);

    const emptied = await json<Route>(await send('PUT', path, owner, draftBody([], [])), 200);
    await problem(await send('GET', exportRouteFile(path, 'gpx', emptied.route_revision_id), owner),
      'GET', routeFileExportApi, 422, 'INVALID_ROUTE_TOPOLOGY');

    const disconnectedIdentity = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL!, 'postgresql://127.0.0.1:1/unavailable',
      process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!, 'down');
    await problem(await send('POST', routeFilePreviewApi, owner, file, { key: false, server: disconnectedIdentity }),
      'POST', routeFilePreviewApi, 503, 'DEPENDENCY_UNAVAILABLE');
  });

  it('merges current POI scopes with Photon without exposing closed cards, tokens or writing Geo', async () => {
    const name = `Место для поиска ${randomUUID()}`;
    const editableTrip = await trip(owner);
    const otherOwnerTrip = await trip(owner);
    async function add(viewer: typeof owner, visibility: 'global' | 'private' | 'trip', position: Position, scope_trip_id?: string) {
      return json<Poi>(await send('POST', '/pois', viewer, {
        category_id: categoryId,
        name,
        position,
        visibility,
        ...(scope_trip_id ? { scope_trip_id } : {}),
      }), 201);
    }
    const global = await add(owner, 'global', positions[0]);
    await approve(global);
    const own = await add(owner, 'private', positions[1]);
    const hidden = await add(visitor, 'private', positions[2]);
    const otherScope = await add(owner, 'trip', positions[3], otherOwnerTrip.trip_id);
    await expect(send('PUT', `/trips/${editableTrip.trip_id}/pois/${global.poi_id}`, owner)).resolves.toMatchObject({ status: 204 });
    const counts = () => geoPool.query(`
      SELECT (SELECT count(*) FROM geo.pois) AS pois, (SELECT count(*) FROM geo.poi_revisions) AS revisions,
             (SELECT count(*) FROM geo.trip_pois) AS attachments,
             (SELECT count(*) FROM geo.route_geometry_versions) AS routes
    `).then(result => result.rows[0]);
    const before = await counts();
    const mock = externalPlace(name, 10_961_033_212);
    photonRequests.length = 0;
    photonReply = () => photonFeatures(mock);
    try {
      const response = await send('GET', placeSearch(editableTrip.trip_id, name, '43.61,43.48'), owner);
      const result = await json<PlaceSearchResult>(response, 200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('vary')).toMatch(/\bcookie\b/i);
      expect(result.external_status).toBe('ready');
      expect(result.items).toHaveLength(3);
      expect(result.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: 'poi', poi_id: global.poi_id, in_trip: true }),
        expect.objectContaining({ kind: 'poi', poi_id: own.poi_id, in_trip: false }),
        expect.objectContaining({
          kind: 'external',
          source: 'osm',
          result_key: expect.any(String),
          position: positions[0],
          osm_ref: { object_type: 'node', object_id: '10961033212' },
        }),
      ]));
      expect(JSON.stringify(result)).not.toContain(hidden.poi_id);
      expect(JSON.stringify(result)).not.toContain(otherScope.poi_id);
      expect(JSON.stringify(result)).not.toContain(own.poi_revision_id);
      expect(photonRequests).toHaveLength(2);
      for (const request of photonRequests) {
        expect(request.headers.has('cookie')).toBe(false);
        expect(request.headers.has('authorization')).toBe(false);
        expect(request.url).not.toContain(editableTrip.trip_id);
        expect(request.url).not.toContain(owner.id);
      }
      expect(photonRequests.map(request => new URL(request.url).searchParams.has('lat')).sort()).toEqual([false, true]);
      expect(await counts()).toEqual(before);
    }
    finally {
      photonReply = () => photonFeatures();
    }
  });

  it('requires an editor session and validates search input before contacting Photon', async () => {
    photonRequests.length = 0;
    const url = placeSearch(ownerTrip.trip_id, 'Эльбрус');
    expect((await send('GET', url)).status).toBe(401);
    expect((await send('GET', url, visitor)).status).toBe(404);
    for (const suffix of ['', '?q=+а+', '?q=Эльбрус&near=181,43', '?q=Эльбрус&near=1,2,3', '?q=Эльбрус&q=Казань']) {
      expect((await send('GET', `/trips/${ownerTrip.trip_id}/place-search${suffix}`, owner)).status).toBe(400);
    }
    expect(photonRequests).toHaveLength(0);
  });

  it('keeps readable POI when Photon is partially or fully unavailable and treats success with no hits as ready', async () => {
    const editableTrip = await trip(owner);
    const own = await createPoi(owner, 'private');
    const current = placeSearch(editableTrip.trip_id, own.name, '43.61,43.48');
    const request = (path = current) => send('GET', path, owner).then(response => json<PlaceSearchResult>(response, 200));
    try {
      photonReply = url => url.searchParams.has('lat')
        ? new Response(null, { status: 503 })
        : photonFeatures(externalPlace('Ресторан Эльбрус', 81));
      const partial = await request();
      expect(partial.external_status).toBe('partial');
      expect(partial.items.map(item => item.kind)).toEqual(['poi', 'external']);

      photonReply = () => Response.json({ features: {} });
      expect(await request()).toMatchObject({
        external_status: 'unavailable',
        items: [{ kind: 'poi', poi_id: own.poi_id }],
      });
      const missing = placeSearch(editableTrip.trip_id, randomUUID());
      expect(await request(missing)).toEqual({ items: [], external_status: 'unavailable' });
      photonReply = () => photonFeatures();
      expect(await request(missing)).toEqual({ items: [], external_status: 'ready' });
    }
    finally {
      photonReply = () => photonFeatures();
    }
  });

  it('checks current context, scope and marker membership when resolving a POI result', async () => {
    const first = await trip(owner);
    const second = await trip(owner);
    const place = await createPoi(owner, 'global');
    const approved = await approve(place);
    const target = await createPoi(owner, 'private');
    const resolve = (tripId: string, scope = 'all') => send('GET', selectPlacePoi(tripId, place.poi_id, scope), owner);
    expect(await json(await resolve(first.trip_id, 'global'), 200)).toEqual({ poi_id: place.poi_id, position: positions[0], in_trip: false });
    expect((await resolve(first.trip_id, 'trip')).status).toBe(404);
    await expect(send('PUT', `/trips/${first.trip_id}/pois/${place.poi_id}`, owner)).resolves.toMatchObject({ status: 204 });
    expect(await json(await resolve(first.trip_id, 'trip'), 200)).toEqual({ poi_id: place.poi_id, position: positions[0], in_trip: true });

    const pair = { source_poi_id: place.poi_id, target_poi_id: target.poi_id };
    const replace = `/trips/${first.trip_id}/poi-replacements`;
    const preview = await json<PoiReplacementPreview>(await send('POST', `${replace}/preview`, owner, pair), 200);
    await json(await send('POST', replace, owner, { ...pair, preview_token: preview.preview_token }), 200);
    expect(await json(await resolve(first.trip_id), 200)).toEqual({ poi_id: place.poi_id, position: positions[0], in_trip: false });
    expect((await resolve(first.trip_id, 'trip')).status).toBe(404);

    await json(await send('PATCH', `/pois/${place.poi_id}/visibility`, owner, {
      poi_revision_id: approved.poi_revision_id,
      visibility: 'trip',
      scope_trip_id: second.trip_id,
    }), 200);
    expect((await send('GET', `/pois/${place.poi_id}`, owner)).status).toBe(200);
    expect((await resolve(first.trip_id, 'mine')).status).toBe(404);
    expect(await json(await resolve(second.trip_id, 'trip'), 200)).toEqual({ poi_id: place.poi_id, position: positions[0], in_trip: true });
    expect((await resolve(second.trip_id, 'global')).status).toBe(404);
  });

  it('rechecks the right to edit after waiting on Photon', async () => {
    const editableTrip = await trip(owner);
    const entered = deferred<void>();
    const release = deferred<void>();
    photonReply = async () => {
      entered.resolve();
      await release.promise;
      return photonFeatures(externalPlace('Ресторан Эльбрус', 82));
    };
    const pending = send('GET', placeSearch(editableTrip.trip_id, 'Эльбрус'), owner);
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => {
          throw new Error('Search completed before calling Photon');
        }),
      ]);
      await json(await send('POST', `/trips/${editableTrip.trip_id}/archive`, owner, {
        trip_revision_id: editableTrip.trip_revision_id,
      }), 200);
      release.resolve();
      await problem(await pending, 'GET', placeSearchApi, 404, 'NOT_FOUND');
    }
    finally {
      release.resolve();
      photonReply = () => photonFeatures();
    }
  });

  it('reads current POI visibility after waiting on Photon', async () => {
    const editableTrip = await trip(owner);
    const place = await createPoi(visitor, 'global');
    const approved = await approve(place);
    const entered = deferred<void>();
    const release = deferred<void>();
    photonReply = async () => {
      entered.resolve();
      await release.promise;
      return photonFeatures(externalPlace(place.name, 83));
    };
    const pending = send('GET', placeSearch(editableTrip.trip_id, place.name), owner);
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => {
          throw new Error('Search completed before calling Photon');
        }),
      ]);
      await json(await send('PATCH', `/pois/${place.poi_id}/visibility`, visitor, {
        poi_revision_id: approved.poi_revision_id,
        visibility: 'private',
      }), 200);
      release.resolve();
      const result = await json<PlaceSearchResult>(await pending, 200);
      expect(result.external_status).toBe('ready');
      expect(result.items.map(item => item.kind)).toEqual(['external']);
      expect(JSON.stringify(result)).not.toContain(place.poi_id);
    }
    finally {
      release.resolve();
      photonReply = () => photonFeatures();
    }
  });

  it('limits an editor search burst and sends a retry delay', async () => {
    const editor = await actor();
    const editableTrip = await trip(editor);
    photonRequests.length = 0;
    const results = await Promise.all(Array.from(
      { length: 28 }, () => send('GET', placeSearch(editableTrip.trip_id, 'Эльбрус'), editor),
    ));
    expect(results.some(response => response.status === 200)).toBe(true);
    const limited = results.filter(response => response.status === 429);
    expect(limited.length).toBeGreaterThan(0);
    expect(photonRequests).toHaveLength(results.length - limited.length);
    for (const response of limited) {
      expect(response.headers.get('retry-after')).toMatch(/^[1-5]$/);
      await problem(response, 'GET', placeSearchApi, 429, 'RATE_LIMITED');
    }
    await Promise.all(results.filter(response => response.status !== 429).map(response => json(response, 200)));
  });

  it.skipIf(!livePlaceSearchUrl)('merges both Elbrus summits with the restaurant from the local Photon index', async () => {
    const databaseUrl = process.env.TROPIO_GEO_TEST_DATABASE_URL!;
    const identityUrl = process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!;
    const travelUrl = process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!;
    const photonUrl = new URL(livePlaceSearchUrl!);
    expect(photonUrl.hostname).toBe('127.0.0.1');
    const live = await start(databaseUrl, identityUrl, travelUrl, 'mock', {}, undefined, photonUrl.href);
    const response = await send('GET', placeSearch(ownerTrip.trip_id, 'Эльбрус', '43.61,43.48'), owner, undefined, { server: live });
    const result = await json<PlaceSearchResult>(response, 200);
    expect(result.external_status).toBe('ready');
    expect(result.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'external', osm_ref: { object_type: 'node', object_id: '281936304' } }),
      expect.objectContaining({ kind: 'external', osm_ref: { object_type: 'node', object_id: '281936405' } }),
      expect.objectContaining({ kind: 'external', osm_ref: { object_type: 'relation', object_id: '9635612' } }),
    ]));
  });

  it('replaces an implicit POI marker only in the selected trip and can bring it back', async () => {
    const draft = await trip(owner);
    const source = await createPoi(owner, 'trip', draft.trip_id);
    const target = await createPoi(owner, 'private');
    const base = `/trips/${draft.trip_id}/poi-replacements`;
    const pair = { source_poi_id: source.poi_id, target_poi_id: target.poi_id };
    const attached = () => send('GET', `/pois?scope=trip&trip_id=${draft.trip_id}`, owner)
      .then(result => json<{ items: Poi[] }>(result, 200)).then(result => result.items.map(item => item.poi_id));
    expect(await attached()).toEqual([source.poi_id]);
    const preview = await json<PoiReplacementPreview>(await send('POST', `${base}/preview`, owner, pair), 200);
    expect(preview).toMatchObject({
      replaces_marker: true,
      source: { in_trip: true },
      target: { in_trip: false },
      days: [],
    });
    const replacement = await json<PoiReplacementResult>(await send('POST', base, owner, { ...pair, preview_token: preview.preview_token }), 200);
    expect(replacement).toMatchObject({ poi_id: target.poi_id, replaced_stops: 0, routes: [] });
    expect(await attached()).toEqual([target.poi_id]);
    expect(await json<Poi>(await send('GET', `/pois/${source.poi_id}`, owner), 200)).toEqual(source);
    const undo = await json<PoiReplacementResult>(await send('POST', `${base}/${replacement.operation_id}/undo`, owner), 200);
    expect(undo).toMatchObject({ poi_id: source.poi_id, routes: [] });
    expect(await attached()).toEqual([source.poi_id]);

    const next = await json<PoiReplacementPreview>(await send('POST', `${base}/preview`, owner, pair), 200);
    const repeated = await json<PoiReplacementResult>(await send('POST', base, owner, { ...pair, preview_token: next.preview_token }), 200);
    expect((await send('PUT', `/trips/${draft.trip_id}/pois/${source.poi_id}`, owner)).status).toBe(204);
    expect(await attached()).toEqual(expect.arrayContaining([source.poi_id, target.poi_id]));
    await problem(await send('POST', `${base}/${repeated.operation_id}/undo`, owner),
      'POST', poiReplacementUndoApi, 409, 'POI_REPLACEMENT_CONFLICT');
  });

  it('refuses to undo a replacement when a later replacement uses the same destination marker', async () => {
    const draft = await trip(owner);
    const first = await createPoi(owner, 'trip', draft.trip_id);
    const second = await createPoi(owner, 'trip', draft.trip_id);
    const destination = await createPoi(owner, 'private');
    const base = `/trips/${draft.trip_id}/poi-replacements`;
    async function replace(source: Poi) {
      const pair = { source_poi_id: source.poi_id, target_poi_id: destination.poi_id };
      const preview = await json<PoiReplacementPreview>(await send('POST', `${base}/preview`, owner, pair), 200);
      return json<PoiReplacementResult>(await send('POST', base, owner, { ...pair, preview_token: preview.preview_token }), 200);
    }
    const operation = await replace(first);
    await replace(second);
    await problem(await send('POST', `${base}/${operation.operation_id}/undo`, owner),
      'POST', poiReplacementUndoApi, 409, 'POI_REPLACEMENT_CONFLICT');
    const layer = await json<{ items: Poi[] }>(await send('GET', `/pois?scope=trip&trip_id=${draft.trip_id}`, owner), 200);
    expect(layer.items.map(item => item.poi_id)).toEqual([destination.poi_id]);
  });

  it('keeps the active marker if the original card changed its implicit trip membership', async () => {
    const draft = await trip(owner);
    const source = await createPoi(owner, 'trip', draft.trip_id);
    const destination = await createPoi(owner, 'private');
    const base = `/trips/${draft.trip_id}/poi-replacements`;
    const pair = { source_poi_id: source.poi_id, target_poi_id: destination.poi_id };
    const preview = await json<PoiReplacementPreview>(await send('POST', `${base}/preview`, owner, pair), 200);
    const saved = await json<PoiReplacementResult>(await send('POST', base, owner, { ...pair, preview_token: preview.preview_token }), 200);
    expect((await send('PATCH', `/pois/${source.poi_id}/visibility`, owner, { poi_revision_id: source.poi_revision_id, visibility: 'private' })).status).toBe(200);
    await problem(await send('POST', `${base}/${saved.operation_id}/undo`, owner),
      'POST', poiReplacementUndoApi, 409, 'POI_REPLACEMENT_CONFLICT');
    const layer = await json<{ items: Poi[] }>(await send('GET', `/pois?scope=trip&trip_id=${draft.trip_id}`, owner), 200);
    expect(layer.items.map(item => item.poi_id)).toEqual([destination.poi_id]);
  });

  it('replaces stops in two days as one operation and preserves the earlier publication', async () => {
    const geo = server.app.get(GeoPublicationService);
    const initial = await trip(owner);
    const withDay = await json<Trip>(await send('POST', `/trips/${initial.trip_id}/days`, owner, { trip_revision_id: initial.trip_revision_id }), 201);
    const draft = await json<Trip>(await send('PUT', `/days/${withDay.days[1]!.day_id}/route`, owner, { trip_revision_id: withDay.trip_revision_id }), 200);
    const source = await createPoi(owner, 'global');
    const target = await json<Poi>(await send('POST', '/pois', owner, {
      category_id: categoryId,
      name: 'Западная опора замены',
      position: positions[1],
      visibility: 'global',
    }), 201);
    await approve(source);
    await approve(target);
    expect((await send('PUT', `/trips/${draft.trip_id}/pois/${source.poi_id}`, owner)).status).toBe(204);
    const base = `/trips/${draft.trip_id}/poi-replacements`;
    const pair = { source_poi_id: source.poi_id, target_poi_id: target.poi_id };
    const original: Route[] = [];
    const build = draftBody([positions[0], positions[3]], ['foot']);
    for (const day of draft.days) {
      original.push(await json<Route>(await send('PUT', `/routes/${day.route_id}`, owner, {
        ...build,
        points: [{ ...build.points[0], poi_id: source.poi_id, name: 'Остановка у воды' }, build.points[1]],
      }), 200));
    }
    const manifest = {
      operationId: randomUUID(),
      tripId: draft.trip_id,
      routes: draft.days.map((item, index) => ({ day_id: item.day_id, route_id: item.route_id, route_revision_id: original[index]!.route_revision_id })),
      poiIds: [source.poi_id],
    };
    await geo.prepare(manifest);
    const published = await geo.read(manifest);
    expect(published).not.toBeNull();
    const preview = await json<PoiReplacementPreview>(await send('POST', `${base}/preview`, owner, pair), 200);
    expect(preview.days).toHaveLength(2);
    for (const day of preview.days) {
      expect(day.tracks).toHaveLength(1);
      expect(day.tracks[0]?.before).not.toEqual(day.tracks[0]?.after);
    }
    expect(preview.preview_token).toMatch(/^[a-f0-9]{64}$/);
    const body = { ...pair, preview_token: preview.preview_token };
    const key = randomUUID();
    await problem(await send('POST', base, owner, { ...pair, preview_token: '0'.repeat(64) }),
      'POST', poiReplacementApi, 409, 'POI_REPLACEMENT_PREVIEW_CHANGED');
    const saved = await json<PoiReplacementResult>(await send('POST', base, owner, body, { key }), 200);
    expect(saved).toMatchObject({ poi_id: target.poi_id, replaced_stops: 2 });
    expect(saved.routes).toHaveLength(2);
    expect(await json<PoiReplacementResult>(await send('POST', base, owner, body, { key }), 200)).toEqual(saved);
    await problem(await send('POST', base, owner, { ...pair, preview_token: '0'.repeat(64) }, { key }),
      'POST', poiReplacementApi, 409, 'IDEMPOTENCY_KEY_REUSED');
    for (const route of original) {
      const current = await json<Route>(await send('GET', `/routes/${route.route_id}`, owner), 200);
      expect(current.points[0]).toMatchObject({ point_id: route.points[0]!.point_id, poi_id: target.poi_id, name: 'Остановка у воды' });
      expect(current.points[1]).toEqual(route.points[1]);
      expect(current.tracks[0]?.track_id).toBe(route.tracks[0]?.track_id);
    }
    expect(await geo.read(manifest)).toEqual(published);
    await expect(geo.prepare({ ...manifest, operationId: randomUUID(), routes: manifest.routes.map(entry => ({
      ...entry,
      route_revision_id: saved.routes.find(route => route.route_id === entry.route_id)!.route_revision_id,
    })) })).rejects.toMatchObject({ code: 'POI_PUBLICATION_RESTRICTED' });
    const undoPath = `${base}/${saved.operation_id}/undo`;
    const undoKey = randomUUID();
    await problem(await send('POST', undoPath, owner, undefined, { key }),
      'POST', poiReplacementUndoApi, 409, 'IDEMPOTENCY_KEY_REUSED');
    const undone = await json<PoiReplacementResult>(await send('POST', undoPath, owner, undefined, { key: undoKey }), 200);
    expect(undone).toMatchObject({ poi_id: source.poi_id, replaced_stops: 2 });
    expect(await json<PoiReplacementResult>(await send('POST', undoPath, owner, undefined, { key: undoKey }), 200)).toEqual(undone);
    for (const route of original) {
      const current = await json<Route>(await send('GET', `/routes/${route.route_id}`, owner), 200);
      expect(current.points).toEqual(route.points);
      expect(current.tracks).toEqual(route.tracks);
    }
    expect(await geo.read(manifest)).toEqual(published);
  });

  it('refuses scope changes and obsolete position dependencies before replacing or undoing POIs', async () => {
    const draft = await trip(owner);
    const other = await trip(owner);
    const source = await createPoi(owner, 'trip', draft.trip_id);
    const foreign = await createPoi(owner, 'trip', other.trip_id);
    const target = await createPoi(owner, 'private');
    const path = routePath(draft);
    const base = `/trips/${draft.trip_id}/poi-replacements`;
    const pair = { source_poi_id: source.poi_id, target_poi_id: target.poi_id };
    const forbidden = { ...pair, target_poi_id: foreign.poi_id };
    const input = draftBody([positions[0], positions[3]], ['foot']);
    await json<Route>(await send('PUT', path, owner, {
      ...input,
      points: [{ ...input.points[0], poi_id: source.poi_id }, input.points[1]],
    }), 200);
    await problem(await send('POST', `${base}/preview`, owner, forbidden), 'POST', poiReplacementPreviewApi, 422, 'POI_SCOPE_RESTRICTED');
    await problem(await send('POST', base, owner, { ...forbidden, preview_token: '0'.repeat(64) }), 'POST', poiReplacementApi, 422, 'POI_SCOPE_RESTRICTED');
    const preview = await json<PoiReplacementPreview>(await send('POST', `${base}/preview`, owner, pair), 200);
    const body = { ...pair, preview_token: preview.preview_token };
    const saved = await json<PoiReplacementResult>(await send('POST', base, owner, body), 200);
    const undo = `${base}/${saved.operation_id}/undo`;
    const setVisibility = (revision: string, visibility: 'trip' | 'private', scope?: string) => send('PATCH', `/pois/${target.poi_id}/visibility`, owner, {
      poi_revision_id: revision,
      visibility,
      ...(scope && { scope_trip_id: scope }),
    }).then(result => json<{ poi_revision_id: string }>(result, 200));
    const hidden = await setVisibility(target.poi_revision_id!, 'trip', other.trip_id);
    await problem(await send('POST', undo, owner), 'POST', poiReplacementUndoApi, 422, 'POI_SCOPE_RESTRICTED');
    await setVisibility(hidden.poi_revision_id, 'private');
    await json<Poi>(await send('PATCH', `/pois/${source.poi_id}`, owner, { poi_revision_id: source.poi_revision_id, position: positions[1] }), 200);
    await problem(await send('POST', undo, owner), 'POST', poiReplacementUndoApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');

    const restrictedDraft = await trip(owner);
    const restrictedSource = await createPoi(owner, 'trip', restrictedDraft.trip_id);
    const restrictedBase = `/trips/${restrictedDraft.trip_id}/poi-replacements`;
    await json<Route>(await send('PUT', routePath(restrictedDraft), owner, {
      ...input,
      points: [{ ...input.points[0], poi_id: restrictedSource.poi_id }, input.points[1]],
    }), 200);
    await json<Poi>(await send('PATCH', `/pois/${restrictedSource.poi_id}`, owner, { poi_revision_id: restrictedSource.poi_revision_id, position: positions[1] }), 200);
    const invalidated = { ...pair, source_poi_id: restrictedSource.poi_id };
    await problem(await send('POST', `${restrictedBase}/preview`, owner, invalidated), 'POST', poiReplacementPreviewApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');
    await problem(await send('POST', restrictedBase, owner, { ...invalidated, preview_token: '0'.repeat(64) }), 'POST', poiReplacementApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');
  }, 15_000);

  it('ranks readable search results, keeps trip membership, and searches across the antimeridian', async () => {
    const searchTrip = await trip(visitor);
    const body = { category_id: categoryId, visibility: 'global' };
    const add = (name: string, position: Position) => send('POST', '/pois', owner, { ...body, name, position })
      .then(result => json<Poi>(result, 201));
    const exact = await add('«Ёлочный»', fromEquatorialMetres(115, 300));
    const leading = await add('Зал Елочный', fromEquatorialMetres(115, 100));
    const partial = await add('Староёлочный', fromEquatorialMetres(115, 0));
    const pending = await add('Елочный', fromEquatorialMetres(118, 0));
    await approve(exact);
    await approve(leading);
    await approve(partial);
    const query = '/pois/search?scope=global&q=' + encodeURIComponent('  ЕЛОЧНЫЙ  ') + '&near=115,0';
    const found = await json<PoiSearchResult>(await send('GET', query), 200);
    expect(found.items.map(({ poi }) => poi.poi_id)).toEqual([exact.poi_id, leading.poi_id, partial.poi_id]);
    expect(found.items[0]).toMatchObject({ category_label: expect.any(String), in_trip: false, distance_m: 300 });
    expect(found.items[0]?.poi.poi_revision_id).toBeUndefined();
    const bounded = await json<PoiSearchResult>(await send('GET', query + '&bbox=114.999,-1,115.001,1'), 200);
    expect(bounded.items.map(({ poi }) => poi.poi_id)).toEqual([leading.poi_id, partial.poi_id]);
    await expect(send('PUT', `/trips/${searchTrip.trip_id}/pois/${exact.poi_id}`, visitor)).resolves.toMatchObject({ status: 204 });
    const tripHits = await json<PoiSearchResult>(await send('GET', `${query}&trip_id=${searchTrip.trip_id}`, visitor), 200);
    expect(tripHits.items[0]).toMatchObject({ poi: { poi_id: exact.poi_id }, in_trip: true });
    const mine = await json<PoiSearchResult>(await send('GET', query.replace('scope=global', 'scope=mine'), owner), 200);
    expect(mine.items.map(({ poi }) => poi.poi_id)).toContain(pending.poi_id);
    const scopeQuery = `/pois/search?scope=trip&trip_id=${searchTrip.trip_id}&q=${encodeURIComponent('елочный')}`;
    expect((await json<PoiSearchResult>(await send('GET', scopeQuery, visitor), 200)).items.map(({ poi }) => poi.poi_id))
      .toEqual([exact.poi_id]);

    const east = await add('Мыс переход', { lon: 179.99, lat: 0 });
    const west = await add('Мыс переход', { lon: -179.99, lat: 0 });
    await approve(east);
    await approve(west);
    const crossing = await json<PoiSearchResult>(await send('GET', `/pois/search?scope=global&bbox=179,-1,-179,1&q=${encodeURIComponent('мыс переход')}`), 200);
    expect(crossing.items.map(({ poi }) => poi.poi_id).sort()).toEqual([east.poi_id, west.poi_id].sort());
  });

  it('requires an up-to-date explicit duplicate decision at write time and replays its receipt', async () => {
    const body = {
      category_id: categoryId,
      visibility: 'private',
      name: 'Лесной приют',
      position: fromEquatorialMetres(116, 0),
    };
    const first = await json<Poi>(await send('POST', '/pois', owner, body), 201);
    const check = (metres: number, name = body.name) => send('POST', '/pois/duplicate-check', owner, {
      ...body,
      name,
      position: fromEquatorialMetres(116, metres),
    }).then(result => json<PoiDuplicateResult>(result, 200));
    expect((await check(24.99)).items).toEqual([expect.objectContaining({ poi: expect.objectContaining({ poi_id: first.poi_id }), kind: 'likely' })]);
    expect((await check(25.01)).items[0]?.kind).toBe('similar');
    expect((await check(99.99)).items[0]?.kind).toBe('similar');
    expect((await check(100.01)).items).toEqual([]);
    expect((await check(0, 'Лесной приюд')).items[0]?.kind).toBe('similar');
    expect((await check(0, 'Лесной приют 2')).items).toEqual([]);
    expect((await check(0, 'Водопад')).items).toEqual([]);
    const categories = await json<{ items: { category_id: string }[] }>(await send('GET', '/poi-categories'), 200);
    const otherType = categories.items.find(item => item.category_id !== categoryId)!;
    await json<Poi>(await send('POST', '/pois', owner, { ...body, category_id: otherType.category_id }), 201);
    await problem(await send('POST', '/pois', owner, body), 'POST', '/pois', 409, 'POI_DUPLICATE_CONFIRMATION_REQUIRED');
    const reviewed = await check(0);
    await problem(await send('POST', '/pois', owner, { ...body, duplicate_confirmation: { review_token: reviewed.review_token } }),
      'POST', '/pois', 409, 'POI_DUPLICATE_CONFIRMATION_REQUIRED');
    const changed = await json<Poi>(await send('PATCH', `/pois/${first.poi_id}`, owner, { poi_revision_id: first.poi_revision_id, description: 'Проверили описание' }), 200);
    const confirmation = { review_token: reviewed.review_token, reason: 'Отдельный вход рядом' };
    await problem(await send('POST', '/pois', owner, { ...body, duplicate_confirmation: confirmation }),
      'POST', '/pois', 409, 'POI_DUPLICATE_CONFIRMATION_REQUIRED');
    const confirmedBody = { ...body, duplicate_confirmation: { ...confirmation, review_token: (await check(0)).review_token } };
    const key = randomUUID();
    const second = await json<Poi>(await send('POST', '/pois', owner, confirmedBody, { key }), 201);
    expect(second.poi_id).not.toBe(first.poi_id);
    expect(await json<Poi>(await send('POST', '/pois', owner, confirmedBody, { key }), 201)).toEqual(second);
    const lastReview = { ...confirmation, review_token: (await check(0)).review_token };
    for (const { poi_id, poi_revision_id } of [changed, second]) {
      expect((await send('DELETE', `/pois/${poi_id}`, owner, { poi_revision_id })).status).toBe(204);
    }
    expect((await check(0)).items).toEqual([]);
    await problem(await send('POST', '/pois', owner, { ...body, duplicate_confirmation: lastReview }),
      'POST', '/pois', 409, 'POI_DUPLICATE_CONFIRMATION_REQUIRED');
    await json<Poi>(await send('POST', '/pois', owner, body), 201);
  });

  it('rechecks the displayed candidates when reusing an existing POI', async () => {
    const { trip_id: tripId } = await trip(owner);
    const name = 'Вид с перевала'.padEnd(120, 'я');
    const place = { category_id: categoryId, name, position: fromEquatorialMetres(115, 0) };
    const poi = await json<Poi>(await send('POST', '/pois', owner, { ...place, visibility: 'private' }), 201);
    const path = `/trips/${tripId}/pois/${poi.poi_id}`;
    const check = () => send('POST', '/pois/duplicate-check', owner, { ...place, visibility: 'trip', scope_trip_id: tripId })
      .then(result => json<PoiDuplicateResult>(result, 200));
    const searchPath = `/pois/search?scope=mine&trip_id=${tripId}&q=${encodeURIComponent(name)}`;
    const search = () => send('GET', searchPath, owner).then(result => json<PoiSearchResult>(result, 200));
    const previous = await check();
    expect(previous.items[0]?.poi.poi_id).toBe(poi.poi_id);
    expect((await search()).items[0]).toMatchObject({ poi: { poi_id: poi.poi_id }, in_trip: false });
    await json<Poi>(await send('PATCH', `/pois/${poi.poi_id}`, owner, { poi_revision_id: poi.poi_revision_id, position: fromEquatorialMetres(115, 45) }), 200);
    await problem(await send('PUT', path, owner, { ...place, review_token: previous.review_token }),
      'PUT', '/trips/{tripId}/pois/{poiId}', 409, 'POI_DUPLICATE_CONFIRMATION_REQUIRED');
    expect((await search()).items[0]?.in_trip).toBe(false);
    const review = { ...place, review_token: (await check()).review_token };
    const invalidBody = await fetch(`${server.origin}/api/v1${path}`, {
      method: 'PUT',
      headers: {
        'origin': browserOrigin,
        'cookie': owner.cookie,
        'x-csrf-token': owner.csrf,
        'idempotency-key': randomUUID(),
        'content-type': 'text/plain',
      },
      body: JSON.stringify(review),
    });
    await problem(invalidBody, 'PUT', '/trips/{tripId}/pois/{poiId}', 400, 'INVALID_REQUEST');
    expect((await search()).items[0]?.in_trip).toBe(false);
    const key = randomUUID();
    expect((await send('PUT', path, owner, review, { key })).status).toBe(204);
    expect((await send('PUT', path, owner, review, { key })).status).toBe(204);
    await problem(await send('PUT', path, owner, { ...review, review_token: previous.review_token }, { key }),
      'PUT', '/trips/{tripId}/pois/{poiId}', 409, 'IDEMPOTENCY_KEY_REUSED');
    expect((await search()).items[0]).toMatchObject({ poi: { poi_id: poi.poi_id }, in_trip: true });
  });

  it('keeps hidden places out of duplicate signals and serializes parallel creates by the same author', async () => {
    const body = {
      category_id: categoryId,
      visibility: 'private',
      name: 'Станция на мысе',
      position: fromEquatorialMetres(117, 0),
    };
    const review = () => send('POST', '/pois/duplicate-check', visitor, body).then(result => json<PoiDuplicateResult>(result, 200));
    const before = await review();
    const secret = await json<Poi>(await send('POST', '/pois', owner, body), 201);
    expect(await review()).toEqual(before);
    expect(before.items).toEqual([]);
    const responses = await Promise.all([send('POST', '/pois', visitor, body), send('POST', '/pois', visitor, body)]);
    expect(responses.map(result => result.status).sort()).toEqual([201, 409]);
    for (const response of responses) {
      if (response.status === 409) {
        await problem(response, 'POST', '/pois', 409, 'POI_DUPLICATE_CONFIRMATION_REQUIRED');
      }
      else {
        const created = await json<Poi>(response, 201);
        expect(created.poi_id).not.toBe(secret.poi_id);
        expect((await review()).items.map(({ poi }) => poi.poi_id)).toEqual([created.poi_id]);
      }
    }
  });

  it('previews and deletes a track, keeps its shared points and old publication, and reconnects only its gap', async () => {
    const geo = server.app.get(GeoPublicationService);
    const draft = await trip(owner);
    const path = routePath(draft);
    const day = draft.days[0]!;
    const place = await createPoi(owner, 'global');
    await approve(place);
    await send('PUT', `/trips/${draft.trip_id}/pois/${place.poi_id}`, owner).then(result => expect(result.status).toBe(204));
    const pointPositions = [{ lon: 84.935, lat: 56.48 }, ...positions.slice(1), { lon: 84.965, lat: 56.48 }];
    const input = draftBody(pointPositions, ['foot', 'foot', 'foot', 'foot']);
    const original = await json<Route>(await send('PUT', path, owner, {
      ...input,
      points: input.points.map((point, index) => index === 1 ? { ...point, poi_id: place.poi_id, name: 'Площадка' } : point),
    }), 200);
    const [a, b, c, d, e] = original.points.map(point => point.point_id) as [string, string, string, string, string];
    const [ab, bc, cd, de] = original.tracks as [Track, Track, Track, Track];
    const photo = await tripCover('png');
    const media = await json<{ route_revision_id: string; media_id: string }>(await send('POST', `${path}/media`, owner, {
      ...photo,
      route_revision_id: original.route_revision_id,
      track_id: bc.track_id,
    }), 201);
    const manifest = {
      operationId: randomUUID(),
      tripId: draft.trip_id,
      poiIds: [place.poi_id],
      routes: [{ day_id: day.day_id, route_id: day.route_id, route_revision_id: media.route_revision_id }],
    };
    await geo.prepare(manifest);
    const pinned = await geo.read(manifest);
    expect(pinned?.days[0]?.legs).toHaveLength(4);
    const previewPath = `${path}/tracks/${bc.track_id}/deletion-preview`;
    const previewQuery = `${previewPath}?route_revision_id=${media.route_revision_id}`;
    const deletion = { route_revision_id: media.route_revision_id, track_id: bc.track_id };
    expect(await json(await send('GET', previewQuery, owner), 200)).toEqual({
      route_id: original.route_id,
      ...deletion,
      removed_point_ids: [],
      remaining_point_ids: [a, b, c, d, e],
      gap: { start_point_id: b, end_point_id: c },
    });
    expect((await json<Route>(await send('GET', path, owner), 200)).route_revision_id).toBe(media.route_revision_id);
    const key = randomUUID();
    const deleted = await json<Route>(await send('POST', `${path}/delete-track`, owner, deletion, { key }), 200);
    expect(deleted).toEqual({ ...original, route_revision_id: deleted.route_revision_id, tracks: [ab, cd, de] });
    expect(await json(await send('POST', `${path}/delete-track`, owner, deletion, { key }), 200)).toEqual(deleted);
    await problem(await send('GET', previewQuery, owner), 'GET', trackDeletionPreviewApi, 409, 'ROUTE_REVISION_CONFLICT');
    await problem(await send('POST', `${path}/delete-track`, owner, deletion), 'POST', trackDeletionApi, 409, 'ROUTE_REVISION_CONFLICT');
    await problem(await send('POST', `${path}/delete-track`, owner, { ...deletion, track_id: cd.track_id }, { key }),
      'POST', trackDeletionApi, 409, 'IDEMPOTENCY_KEY_REUSED');
    expect(await geo.read(manifest)).toEqual(pinned);
    expect(await geo.readRouteTrack(manifest, original.route_id, media.route_revision_id, bc.track_id))
      .toMatchObject({ geometry: bc.geometry });
    const incomplete = { ...manifest, operationId: randomUUID(), routes: [{ ...manifest.routes[0]!, route_revision_id: deleted.route_revision_id }] };
    await expect(geo.prepare(incomplete)).rejects.toMatchObject({ code: 'ROUTE_NOT_READY' });
    expect(await json(await send('GET', `${path}/route-view`, owner), 200)).toEqual({ mode: 'complete', draft: deleted });
    const reorder = { route_revision_id: deleted.route_revision_id, point_ids: [a, b, c, d, e], connections: [] };
    await problem(await send('POST', `${path}/reorder`, owner, reorder), 'POST', reorderApi, 422, 'ROUTE_HAS_GAPS');
    await problem(await send('POST', `${path}/reorder/preview`, owner, reorder), 'POST', reorderPreviewApi, 422, 'ROUTE_HAS_GAPS');
    const mediaPath = (revision: string) => `${path}/media?route_revision_id=${revision}`;
    expect(await json(await send('GET', mediaPath(deleted.route_revision_id), owner), 200)).toEqual({ items: [] });
    const restored = await json<Route>(await send('POST', `${path}/restore`, owner, {
      route_revision_id: deleted.route_revision_id,
      target_revision_id: media.route_revision_id,
    }), 200);
    expect(restored).toEqual({ ...original, route_revision_id: restored.route_revision_id });
    expect(await json(await send('GET', mediaPath(restored.route_revision_id), owner), 200)).toMatchObject({ items: [{ id: media.media_id }] });
    const redone = await json<Route>(await send('POST', `${path}/restore`, owner, {
      route_revision_id: restored.route_revision_id,
      target_revision_id: deleted.route_revision_id,
    }), 200);
    const update = await json<Route>(await send('PUT', path, owner, {
      route_revision_id: redone.route_revision_id,
      allow_gaps: true,
      points: redone.points.map(({ point_id, position, poi_id }) => ({ point_id, position, poi_id })),
      tracks: redone.tracks.map(({ track_id, build_mode, transport_mode }, index) => ({
        track_id,
        build_mode,
        transport_mode,
        start_point_index: [0, 2, 3][index],
      })),
    }), 200);
    expect(update.tracks).toEqual([ab, cd, de]);
    const connector = { route_revision_id: update.route_revision_id, ...connection(b, c) };
    await problem(await send('POST', `${path}/connect-gap`, owner, { ...connector, end_point_id: d }),
      'POST', gapConnectionApi, 422, 'INVALID_ROUTE_GAP');
    await problem(await send('POST', `${path}/connect-gap`, owner, { ...connector, route_revision_id: deleted.route_revision_id }),
      'POST', gapConnectionApi, 409, 'ROUTE_REVISION_CONFLICT');
    const connectionKey = randomUUID();
    const connected = await json<Route>(await send('POST', `${path}/connect-gap`, owner, connector, { key: connectionKey }), 200);
    expect(connected.points).toEqual(original.points);
    expect(connected.tracks).toEqual([ab, expect.objectContaining(connection(b, c)), cd, de]);
    expect(await json(await send('POST', `${path}/connect-gap`, owner, connector, { key: connectionKey }), 200)).toEqual(connected);
    await problem(await send('POST', `${path}/connect-gap`, owner, { ...connector, transport_mode: 'car' }, { key: connectionKey }),
      'POST', gapConnectionApi, 409, 'IDEMPOTENCY_KEY_REUSED');
    const cleared = await json<Route>(await send('PUT', path, owner, {
      route_revision_id: connected.route_revision_id,
      points: [],
      tracks: [],
    }), 200);
    expect(cleared).toMatchObject({ points: [], tracks: [] });
    expect(await json(await send('GET', `/pois?scope=trip&trip_id=${draft.trip_id}`, owner), 200))
      .toMatchObject({ items: [expect.objectContaining({ poi_id: place.poi_id })] });
    expect(await geo.read(manifest)).toEqual(pinned);
  });

  it('removes an empty end, preserves an end with a photo, and leaves the start after deleting an empty only track', async () => {
    const path = routePath(await trip(owner));
    const original = await json<Route>(await send('PUT', path, owner, draftBody([...positions], ['foot', 'foot', 'foot'])), 200);
    const [a, b, c, d] = original.points.map(point => point.point_id) as [string, string, string, string];
    const [ab, bc, cd] = original.tracks as [Track, Track, Track];
    const media = await json<{ route_revision_id: string; media_id: string }>(await send('POST', `${path}/media`, owner, {
      ...await tripCover('png'),
      route_revision_id: original.route_revision_id,
      point_id: d,
    }), 201);
    const preview = (trackId: string, revision: string) => send('GET', `${path}/tracks/${trackId}/deletion-preview?route_revision_id=${revision}`, owner);
    const remove = (trackId: string, revision: string) => send('POST', `${path}/delete-track`, owner, { track_id: trackId, route_revision_id: revision });
    expect(await json(await preview(ab.track_id, media.route_revision_id), 200)).toMatchObject({
      removed_point_ids: [a],
      remaining_point_ids: [b, c, d],
      gap: null,
    });
    const trimmed = await json<Route>(await remove(ab.track_id, media.route_revision_id), 200);
    expect(trimmed.points).toEqual(original.points.slice(1));
    expect(trimmed.tracks).toEqual([bc, cd]);
    expect(await json(await preview(cd.track_id, trimmed.route_revision_id), 200)).toMatchObject({
      removed_point_ids: [],
      remaining_point_ids: [b, c, d],
      gap: { start_point_id: c, end_point_id: d },
    });
    const protectedEnd = await json<Route>(await remove(cd.track_id, trimmed.route_revision_id), 200);
    expect(protectedEnd.tracks).toEqual([bc]);
    expect(await json(await send('GET', `${path}/media?route_revision_id=${protectedEnd.route_revision_id}`, owner), 200))
      .toMatchObject({ items: [{ id: media.media_id, object_id: d }] });
    const soloPath = routePath(await trip(owner));
    const solo = await json<Route>(await send('PUT', soloPath, owner, draftBody(positions.slice(0, 2), ['foot'])), 200);
    const emptied = await json<Route>(await send('POST', `${soloPath}/delete-track`, owner, {
      route_revision_id: solo.route_revision_id,
      track_id: solo.tracks[0]!.track_id,
    }), 200);
    expect(emptied.points).toEqual(solo.points.slice(0, 1));
    expect(emptied.tracks).toEqual([]);
  });

  it('reports the unavailable fixed gap and protects restricted route and media in all new operations', async () => {
    const path = routePath(await trip(owner));
    const place = await createPoi(owner, 'private');
    const original = await json<Route>(await send('PUT', path, owner, {
      route_revision_id: null,
      points: [{ position: positions[0], poi_id: place.poi_id }, { position: { lon: 85, lat: 56.48 }, name: 'Финиш' }],
      tracks: [{ build_mode: 'straight', transport_mode: 'foot' }],
    }), 200);
    const trackId = original.tracks[0]!.track_id;
    const deleted = await json<Route>(await send('POST', `${path}/delete-track`, owner, {
      route_revision_id: original.route_revision_id,
      track_id: trackId,
    }), 200);
    expect(deleted).toMatchObject({ points: original.points, tracks: [] });
    const [start, end] = deleted.points.map(point => point.point_id) as [string, string];
    const gap = { route_revision_id: deleted.route_revision_id, ...connection(start, end, 'automatic', 'car') };
    const failure = await problem(await send('POST', `${path}/connect-gap`, owner, gap), 'POST', gapConnectionApi, 422, 'ROUTE_GAP_CONNECTION_UNAVAILABLE');
    expect(failure.route_connection).toEqual({ start_point_id: start, end_point_id: end, reason: 'snap_required' });
    expect(await json(await send('GET', path, owner), 200)).toEqual(deleted);
    expect((await send('DELETE', `/pois/${place.poi_id}`, owner, { poi_revision_id: place.poi_revision_id })).status).toBe(204);
    await problem(await send('GET', `${path}/tracks/${trackId}/deletion-preview?route_revision_id=${deleted.route_revision_id}`, owner),
      'GET', trackDeletionPreviewApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');
    await problem(await send('POST', `${path}/delete-track`, owner, { route_revision_id: deleted.route_revision_id, track_id: trackId }),
      'POST', trackDeletionApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');
    await problem(await send('POST', `${path}/connect-gap`, owner, gap), 'POST', gapConnectionApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');
  });

  it('reorders points in one revision, preserves unchanged tracks and restores the original media', async () => {
    const path = routePath(await trip(owner));
    const endpoint = `${path}/reorder`;
    const place = await createPoi(owner, 'private');
    const schedule = { local_date: '2027-01-02', local_time: '10:00', timezone: 'Asia/Tomsk' };
    const input = draftBody([...positions, { lon: 84.965, lat: 56.48 }], ['foot', 'car', 'foot', 'foot']);
    const initial = await json<Route>(await send('PUT', path, owner, {
      ...input,
      points: input.points.map((point, index) => index === 0 ? { ...point, poi_id: place.poi_id, schedule } : point),
      tracks: input.tracks.map((track, index) => ({ ...track, name: `Участок ${index + 1}` })),
    }), 200);
    expect(initial.points[0]).toMatchObject({ poi_id: place.poi_id, schedule });
    const pointIds = initial.points.map(point => point.point_id);
    const [a, b, c, d, e] = pointIds as [string, string, string, string, string];
    const [ab, bc, cd, de] = initial.tracks as [Track, Track, Track, Track];
    const order = [d, e, a, c, b];
    const photo = await tripCover('png');
    let revision = initial.route_revision_id;
    const addPhoto = async (target: { track_id: string } | { point_id: string }) => {
      const saved = await json<{ route_revision_id: string; media_id: string }>(
        await send('POST', `${path}/media`, owner, { ...photo, route_revision_id: revision, ...target }), 201,
      );
      revision = saved.route_revision_id;
      return saved.media_id;
    };
    const first = await addPhoto({ track_id: ab.track_id });
    const second = await addPhoto({ track_id: ab.track_id });
    const reversedPhoto = await addPhoto({ track_id: bc.track_id });
    const third = await addPhoto({ track_id: cd.track_id });
    const retainedPhoto = await addPhoto({ track_id: de.track_id });
    const pointPhoto = await addPhoto({ point_id: a });
    const body = {
      route_revision_id: revision,
      point_ids: order,
      connections: [
        connection(e, a),
        {
          ...connection(a, c),
          source_track_ids: [cd.track_id, ab.track_id],
          media_ids: [third, second, first],
          name: 'Новый участок',
          description: 'Обход вдоль берега',
        },
        { ...connection(c, b, 'automatic', 'car'), source_track_ids: [bc.track_id] },
      ],
    };
    const mediaList = async (revision: string) => (await json<{ items: { id: string; object_id: string }[] }>(
      await send('GET', `${path}/media?route_revision_id=${revision}`, owner), 200,
    )).items.map(({ id, object_id }) => [id, object_id]);
    const versions = async () => (await geoPool.query(
      'SELECT 1 FROM geo.route_geometry_versions WHERE route_id = $1', [initial.route_id],
    )).rowCount;
    const before = await versions();
    const initialMedia = await mediaList(revision);
    const routing = vi.spyOn(server.app.get(GeoProviders), 'preview');
    try {
      for (const invalid of [
        { ...body, point_ids: [d, e, a, c, c] },
        { ...body, connections: [body.connections[0], { ...body.connections[1], media_ids: [pointPhoto] }, body.connections[2]] },
        { ...body, connections: [body.connections[0], { ...body.connections[1], source_track_ids: [de.track_id] }, body.connections[2]] },
      ]) {
        await problem(await send('POST', endpoint, owner, invalid), 'POST', reorderApi, 422, 'INVALID_ROUTE_REORDER');
        await problem(await send('POST', `${endpoint}/preview`, owner, invalid, { key: false }),
          'POST', reorderPreviewApi, 422, 'INVALID_ROUTE_REORDER');
      }
      expect(await versions()).toBe(before);
      expect(routing).not.toHaveBeenCalled();

      const preview = await json<Pick<Route, 'route_id' | 'route_revision_id' | 'points' | 'tracks'>>(
        await send('POST', `${endpoint}/preview`, owner, body, { key: false }), 200,
      );
      expect(preview.route_id).toBe(initial.route_id);
      expect(preview.route_revision_id).toBe(revision);
      expect(await versions()).toBe(before);
      expect(await mediaList(revision)).toEqual(initialMedia);
      expect(await json<Route>(await send('GET', path, owner), 200)).toEqual({ ...initial, route_revision_id: revision });
      expect(routing).toHaveBeenCalledOnce();
      routing.mockClear();

      const key = randomUUID();
      const saved = await json<Route>(await send('POST', endpoint, owner, body, { key }), 200);
      expect(saved.route_revision_id).not.toBe(revision);
      expect(saved.points).toEqual(order.map(id => initial.points.find(point => point.point_id === id)));
      expect(preview.points).toEqual(saved.points);
      expect(preview.tracks[0]).toEqual(de);
      expect(preview.tracks).toEqual(saved.tracks.map((track, index) => ({ ...track, track_id: preview.tracks[index]?.track_id })));
      const [kept, connector, transferred, reversed] = saved.tracks as [Track, Track, Track, Track];
      expect(kept).toEqual(de);
      expect(saved.tracks.map(({ start_point_id, end_point_id }) => [start_point_id, end_point_id]))
        .toEqual([[d, e], [e, a], [a, c], [c, b]]);
      for (const track of [connector, transferred, reversed]) {
        expect(initial.tracks.map(track => track.track_id)).not.toContain(track.track_id);
      }
      expect(transferred).toMatchObject({ name: 'Новый участок', description: 'Обход вдоль берега' });
      expect(reversed).toMatchObject({
        name: 'Участок 2',
        build_mode: 'automatic',
        transport_mode: 'car',
        status: 'ready',
      });
      expect(routing).toHaveBeenCalledOnce();
      expect(routing).toHaveBeenCalledWith(expect.objectContaining({ from: positions[2], to: positions[1], transport_mode: 'car' }));
      const reorderedMedia = await mediaList(saved.route_revision_id);
      expect(reorderedMedia).toEqual([
        [retainedPhoto, de.track_id],
        [pointPhoto, a],
        [first, transferred.track_id],
        [second, transferred.track_id],
        [third, transferred.track_id],
        [reversedPhoto, reversed.track_id],
      ]);
      expect(await json<Route>(await send('POST', endpoint, owner, body, { key }), 200)).toEqual(saved);
      expect(await versions()).toBe(before! + 1);
      expect(routing).toHaveBeenCalledOnce();
      await problem(await send('POST', endpoint, owner, { ...body, point_ids: order.toReversed() }, { key }),
        'POST', reorderApi, 409, 'IDEMPOTENCY_KEY_REUSED');
      const stale = await problem(await send('POST', endpoint, owner, body), 'POST', reorderApi, 409, 'ROUTE_REVISION_CONFLICT');
      expect(stale.current_route_revision_id).toBe(saved.route_revision_id);
      const stalePreview = await problem(await send('POST', `${endpoint}/preview`, owner, body, { key: false }),
        'POST', reorderPreviewApi, 409, 'ROUTE_REVISION_CONFLICT');
      expect(stalePreview.current_route_revision_id).toBe(saved.route_revision_id);

      const restored = await json<Route>(await send('POST', `${path}/restore`, owner, {
        route_revision_id: saved.route_revision_id,
        target_revision_id: revision,
      }), 200);
      expect(restored.points).toEqual(initial.points);
      expect(restored.tracks).toEqual(initial.tracks);
      expect(await mediaList(restored.route_revision_id)).toEqual(initialMedia);
      expect(await json<Route>(await send('POST', endpoint, owner, body, { key }), 200)).toEqual(saved);
      expect(await json<Route>(await send('GET', path, owner), 200)).toEqual(restored);
      const reapplied = await json<Route>(await send('POST', `${path}/restore`, owner, {
        route_revision_id: restored.route_revision_id,
        target_revision_id: saved.route_revision_id,
      }), 200);
      expect(reapplied.points).toEqual(saved.points);
      expect(reapplied.tracks).toEqual(saved.tracks);
      expect(await mediaList(reapplied.route_revision_id)).toEqual(reorderedMedia);
    }
    finally {
      routing.mockRestore();
    }
  }, 20_000);

  it('identifies the failing reordered pair and preserves the current revision when routing or snapping fails', async () => {
    const path = routePath(await trip(owner));
    const endpoint = `${path}/reorder`;
    const snap = { lon: 85, lat: 56.48 };
    const unreachable = { lon: 85.15, lat: 56.48 };
    const initial = await json<Route>(await send('PUT', path, owner,
      draftBody([positions[0], snap, unreachable], ['foot', 'foot'])), 200);
    const [a, b, c] = initial.points.map(point => point.point_id) as [string, string, string];
    const reorder = async (reason: string, connections: ReturnType<typeof connection>[], pair: { start_point_id: string; end_point_id: string }) => {
      const body = {
        route_revision_id: initial.route_revision_id,
        point_ids: [b, a, c],
        connections,
      };
      for (const [pathname, api] of [[endpoint, reorderApi], [`${endpoint}/preview`, reorderPreviewApi]] as const) {
        const response = await send('POST', pathname, owner, body, api === reorderPreviewApi ? { key: false } : undefined);
        expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json(?:;|$)/);
        expect(await json(response, 422)).toEqual({
          status: 422,
          code: 'ROUTE_REORDER_CONNECTION_UNAVAILABLE',
          type: 'urn:tropio:problem:route_reorder_connection_unavailable',
          title: expect.any(String),
          request_id: response.headers.get('x-request-id'),
          route_connection: { ...pair, reason },
        });
        seen.add(`POST ${api} 422 ROUTE_REORDER_CONNECTION_UNAVAILABLE`);
      }
      expect(await json<Route>(await send('GET', path, owner), 200)).toEqual(initial);
    };
    await reorder('unavailable', [connection(b, a), connection(a, c, 'automatic', 'car')], {
      start_point_id: a,
      end_point_id: c,
    });
    await reorder('snap_required', [connection(b, a, 'automatic', 'car'), connection(a, c)], {
      start_point_id: b,
      end_point_id: a,
    });
    expect((await geoPool.query('SELECT 1 FROM geo.route_geometry_versions WHERE route_id = $1', [initial.route_id])).rowCount).toBe(1);
  });

  it('identifies a new connection shorter than the minimum route distance', async () => {
    const path = routePath(await trip(owner));
    const nearStart = { lon: positions[0]!.lon + 0.0000003, lat: positions[0]!.lat };
    const initial = await json<Route>(await send('PUT', path, owner,
      draftBody([positions[0]!, positions[1]!, nearStart], ['foot', 'foot'])), 200);
    const [a, b, c] = initial.points.map(point => point.point_id) as [string, string, string];
    const response = await send('POST', `${path}/reorder`, owner, {
      route_revision_id: initial.route_revision_id,
      point_ids: [b, a, c],
      connections: [connection(b, a), connection(a, c)],
    });

    expect(await json(response, 422)).toMatchObject({
      code: 'ROUTE_REORDER_CONNECTION_UNAVAILABLE',
      route_connection: { start_point_id: a, end_point_id: c, reason: 'coincident_points' },
    });
    expect(await json<Route>(await send('GET', path, owner), 200)).toEqual(initial);
  });

  it('keeps the active revision until the recalculated lines match the preview', async () => {
    const path = routePath(await trip(owner));
    const initial = await json<Route>(await send('PUT', path, owner,
      draftBody(positions.slice(0, 3), ['foot', 'foot'])), 200);
    const [a, b, c] = initial.points.map(point => point.point_id) as [string, string, string];
    const body = {
      route_revision_id: initial.route_revision_id,
      point_ids: [b, a, c],
      connections: [connection(b, a, 'automatic', 'foot'), connection(a, c)],
    };
    type Preview = { geometry_fingerprint: string; tracks: Track[] };
    const first = await json<Preview>(await send('POST', `${path}/reorder/preview`, owner, body, { key: false }), 200);
    expect(first.geometry_fingerprint).toMatch(/^[a-f0-9]{64}$/);
    const repeated = await json<Preview>(await send('POST', `${path}/reorder/preview`, owner, {
      ...body,
      preview_geometry_fingerprint: '0'.repeat(64),
    }, { key: false }), 200);
    expect(repeated.geometry_fingerprint).toBe(first.geometry_fingerprint);
    expect(repeated.tracks[0]?.track_id).not.toBe(first.tracks[0]?.track_id);

    const calculator = server.app.get(GeoProviders);
    const calculate = calculator.preview.bind(calculator);
    const routing = vi.spyOn(calculator, 'preview').mockImplementationOnce(async (input) => {
      const result = await calculate(input);
      const line = result.geometry!;
      return { ...result, geometry: [line[0]!, [84.9425, 56.4803], line.at(-1)!] };
    });
    const command = { ...body, preview_geometry_fingerprint: first.geometry_fingerprint };
    const key = randomUUID();
    try {
      await problem(await send('POST', `${path}/reorder`, owner, command, { key }),
        'POST', reorderApi, 422, 'ROUTE_REORDER_PREVIEW_CHANGED');
      expect(await json<Route>(await send('GET', path, owner), 200)).toEqual(initial);
      expect((await geoPool.query('SELECT 1 FROM geo.route_geometry_versions WHERE route_id = $1', [initial.route_id])).rowCount).toBe(1);

      const saved = await json<Route>(await send('POST', `${path}/reorder`, owner, command, { key }), 200);
      expect(saved.tracks.map(track => track.geometry)).toEqual(first.tracks.map(track => track.geometry));
      expect(await json<Route>(await send('POST', `${path}/reorder`, owner, command, { key }), 200)).toEqual(saved);
    }
    finally {
      routing.mockRestore();
    }
  });

  it('discards a reorder preview when the current revision changes during calculation', async () => {
    const path = routePath(await trip(owner));
    const initial = await json<Route>(await send('PUT', path, owner,
      draftBody(positions.slice(0, 3), ['foot', 'foot'])), 200);
    const [a, b, c] = initial.points.map(point => point.point_id) as [string, string, string];
    const calculator = server.app.get(GeoProviders);
    const preview = calculator.preview.bind(calculator);
    const started = deferred<void>();
    const release = deferred<void>();
    const routing = vi.spyOn(calculator, 'preview').mockImplementationOnce(async (input) => {
      started.resolve();
      await release.promise;
      return preview(input);
    });
    const pending = send('POST', `${path}/reorder/preview`, owner, {
      route_revision_id: initial.route_revision_id,
      point_ids: [b, a, c],
      connections: [connection(b, a, 'automatic', 'foot'), connection(a, c)],
    }, { key: false });

    try {
      await started.promise;
      const updated = await json<RouteTextResult>(await send('PATCH', path, owner, {
        route_revision_id: initial.route_revision_id,
        target: { kind: 'point', id: a },
        changes: { name: 'Новое название' },
      }), 200);
      release.resolve();
      const rejected = await problem(await pending, 'POST', reorderPreviewApi, 409, 'ROUTE_REVISION_CONFLICT');
      expect(rejected.current_route_revision_id).toBe(updated.route_revision_id);
      expect((await geoPool.query('SELECT 1 FROM geo.route_geometry_versions WHERE route_id = $1', [initial.route_id])).rowCount).toBe(2);
    }
    finally {
      release.resolve();
      await pending;
      routing.mockRestore();
    }
  });

  it('cancels a reorder whose client disconnects during road calculation', async () => {
    const path = routePath(await trip(owner));
    const initial = await json<Route>(await send('PUT', path, owner, draftBody(positions.slice(0, 3), ['foot', 'foot'])), 200);
    const [a, b, c] = initial.points.map(point => point.point_id) as [string, string, string];
    const calculator = server.app.get(GeoProviders);
    const preview = calculator.preview.bind(calculator);
    const started = deferred<AbortSignal | undefined>();
    const release = deferred<void>();
    const routing = vi.spyOn(calculator, 'preview').mockImplementationOnce(async (input) => {
      started.resolve(input.signal);
      await release.promise;
      return preview({ ...input, signal: undefined });
    });
    const routes = server.app.get(RouteService);
    const reorder = routes.reorder.bind(routes);
    const finished = deferred<void>();
    const operation = vi.spyOn(routes, 'reorder').mockImplementationOnce(async (...args) => {
      try {
        return await reorder(...args);
      }
      finally {
        finished.resolve();
      }
    });
    const client = new AbortController();
    const request = fetch(`${server.origin}/api/v1${path}/reorder`, {
      method: 'POST',
      signal: client.signal,
      headers: {
        'cookie': owner.cookie,
        'origin': browserOrigin,
        'content-type': 'application/json',
        'x-csrf-token': owner.csrf,
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({
        route_revision_id: initial.route_revision_id,
        point_ids: [b, a, c],
        connections: [connection(b, a, 'automatic', 'foot'), connection(a, c)],
      }),
    }).catch((error: unknown) => error);

    try {
      const signal = await started.promise;
      expect(signal?.aborted).toBe(false);
      client.abort();
      await expect(request).resolves.toMatchObject({ name: 'AbortError' });
      await vi.waitFor(() => expect(signal?.aborted).toBe(true));
      release.resolve();
      await finished.promise;
      expect(await json<Route>(await send('GET', path, owner), 200)).toEqual(initial);
      expect((await geoPool.query('SELECT 1 FROM geo.route_geometry_versions WHERE route_id = $1', [initial.route_id])).rowCount).toBe(1);
    }
    finally {
      client.abort();
      release.resolve();
      routing.mockRestore();
      operation.mockRestore();
    }
  });

  it('merges mixed tracks without routing and restores both geometries and photo associations', async () => {
    const draft = await trip(owner);
    const path = routePath(draft);
    const offset = { lon: positions[1].lon, lat: positions[1].lat + 0.0005 };
    const initial = await json<Route>(await send('PUT', path, owner, draftBody([positions[0], offset, positions[3]], ['car', 'foot'])), 200);
    const before = initial.tracks.flatMap((track, index) => track.geometry.coordinates.slice(index ? 1 : 0));
    const mergePath = `${path}/merge`;
    const mergeApi = '/routes/{routeId}/merge';
    const pointId = initial.points[1]!.point_id;
    const photo = await tripCover('png');
    let revision = initial.route_revision_id;
    const photoIds: string[] = [];
    for (const [index, track] of initial.tracks.entries()) {
      for (let count = 0; count < (index === 0 ? 11 : 10); count++) {
        const saved = await json<{ route_revision_id: string; media_id: string }>(
          await send('POST', `${path}/media`, owner, { ...photo, route_revision_id: revision, track_id: track.track_id }), 201,
        );
        revision = saved.route_revision_id;
        photoIds.push(saved.media_id);
      }
    }

    const retained = photoIds.filter((_, index) => index !== 4);
    const body = {
      route_revision_id: revision,
      point_id: pointId,
      build_mode: 'automatic',
      transport_mode: 'bicycle',
      name: 'Путь вдоль Томи',
      description: '🌿'.repeat(4000),
      media_ids: retained.toReversed(),
    };
    const key = randomUUID();
    const routing = vi.spyOn(server.app.get(GeoProviders), 'preview');
    try {
      await problem(await send('POST', mergePath, owner, { ...body, media_ids: [randomUUID()] }),
        'POST', mergeApi, 422, 'INVALID_ROUTE_MERGE');
      const merged = await json<{ route_id: string; route_revision_id: string; track_id: string }>(await send('POST', mergePath, owner, body, { key }), 200);
      const read = await json<Route>(await send('GET', path, owner), 200);
      expect(read.points).toEqual(initial.points.filter(point => point.point_id !== pointId));
      expect(read.tracks).toEqual([expect.objectContaining({
        track_id: merged.track_id,
        geometry: { type: 'LineString', coordinates: before },
        geometry_preserved: true,
        build_mode: 'automatic',
        transport_mode: 'bicycle',
        name: body.name,
        description: body.description,
      })]);
      expect(read.tracks[0]!.distance_m).toBeCloseTo(initial.tracks.reduce((distance, track) => distance + track.distance_m, 0), 5);
      expect(await json(await send('POST', mergePath, owner, body, { key }), 200)).toEqual(merged);
      await problem(await send('POST', mergePath, owner, { ...body, description: 'Изменение' }, { key }),
        'POST', mergeApi, 409, 'IDEMPOTENCY_KEY_REUSED');
      await problem(await send('POST', mergePath, owner, body),
        'POST', mergeApi, 409, 'ROUTE_REVISION_CONFLICT');
      const mediaList = async (version: string) => (await json<{ items: { id: string; object_id: string }[] }>(
        await send('GET', `${path}/media?route_revision_id=${version}`, owner), 200,
      )).items;
      expect(await mediaList(merged.route_revision_id)).toMatchObject(retained.map(id => ({ id, object_id: merged.track_id })));
      const restored = await json<Route>(await send('POST', `${path}/restore`, owner, {
        route_revision_id: merged.route_revision_id,
        target_revision_id: revision,
      }), 200);
      expect(restored.points).toEqual(initial.points);
      expect(restored.tracks).toEqual(initial.tracks);
      expect((await mediaList(restored.route_revision_id)).map(media => media.id)).toEqual(photoIds);
      const reapplied = await json<Route>(await send('POST', `${path}/restore`, owner, {
        route_revision_id: restored.route_revision_id,
        target_revision_id: merged.route_revision_id,
      }), 200);
      expect(reapplied.tracks).toEqual(read.tracks);
      expect((await mediaList(reapplied.route_revision_id)).map(media => media.id)).toEqual(retained);
      const settings = { track_id: merged.track_id, build_mode: body.build_mode, transport_mode: 'foot' };
      const updated = await json<Route>(await send('PUT', path, owner, {
        route_revision_id: reapplied.route_revision_id,
        points: reapplied.points,
        tracks: [settings],
      }), 200);
      expect(updated.tracks[0]).toEqual({ ...read.tracks[0], transport_mode: 'foot' });
      expect(routing).not.toHaveBeenCalled();
      const rebuilt = await json<Route>(await send('PUT', path, owner, {
        route_revision_id: updated.route_revision_id,
        points: updated.points,
        tracks: [{
          ...settings,
          rebuild_preserved_geometry: true,
        }],
      }), 200);
      expect(rebuilt.tracks[0]).toMatchObject({
        track_id: merged.track_id,
        geometry: { type: 'LineString', coordinates: [[positions[0].lon, positions[0].lat], [positions[3].lon, positions[3].lat]] },
        build_mode: 'automatic',
        transport_mode: 'foot',
        status: 'ready',
      });
      expect(rebuilt.tracks[0]).not.toHaveProperty('geometry_preserved');
      expect((await mediaList(rebuilt.route_revision_id)).map(media => media.id)).toEqual(retained);
    }
    finally {
      routing.mockRestore();
    }
  }, 20_000);

  it('AT-01 saves an ordered auto → auto → straight foot route', async () => {
    const path = routePath(ownerTrip);
    const empty = await json<Route>(await send('GET', path, owner), 200);
    expect(empty).toMatchObject({
      route_revision_id: null,
      points: [],
      tracks: [],
      trip_type: null,
    });
    const built = await json<Route>(await send('PUT', path, owner, draftBody([...positions], ['car', 'car', 'foot'])), 200);
    expect(built.trip_type).toBe('combined');
    expect(built.points).toHaveLength(4);
    expect(built.tracks.map(track => [track.build_mode, track.transport_mode, track.status])).toEqual([
      ['automatic', 'car', 'ready'], ['automatic', 'car', 'ready'], ['straight', 'foot', 'ready'],
    ]);
    expect(built.tracks.map(track => track.estimated_duration_s)).toEqual([121, 121, undefined]);
    for (const [index, track] of built.tracks.entries()) {
      expect(track.start_point_id).toBe(built.points[index]!.point_id);
      expect(track.end_point_id).toBe(built.points[index + 1]!.point_id);
      expect(track.distance_m).toBeGreaterThan(0);
    }
    const hidden = await problem(await send('GET', path, visitor), 'GET', '/routes/{routeId}', 404, 'NOT_FOUND');
    expect(hidden.current_route_revision_id).toBeUndefined();
  });

  it('opens a large draft by overview and reads a scheme and crossing track for the current revision', async () => {
    const path = routePath(await trip(owner));
    const view = path + '/route-view';
    const empty = await json<Route>(await send('GET', path, owner), 200);
    expect(await json(await send('GET', view, owner), 200)).toEqual({ mode: 'complete', draft: empty });

    const waypoints = [
      { lon: 84.92, lat: 56.48 },
      ...Array.from({ length: 500 }, (_, index) => ({ lon: 84.96 + index / 10_000, lat: 56.48 })),
    ];
    const initial = await json<Route>(await send('PUT', path, owner, draftBody(waypoints, Array.from({ length: 500 }, () => 'foot'))), 200);
    const revision = initial.route_revision_id;
    const overview = await json(await send('GET', view, owner), 200);
    expect(overview).toMatchObject({
      mode: 'viewport',
      route_id: initial.route_id,
      route_revision_id: revision,
      bounds: [waypoints[0]!.lon, 56.48, waypoints.at(-1)!.lon, 56.48],
      start: { point_id: initial.points[0]!.point_id, position: [84.92, 56.48], name: null },
      finish: { point_id: initial.points.at(-1)!.point_id, position: [waypoints.at(-1)!.lon, 56.48], name: null },
      transport_mode: 'foot',
      overview: [{ type: 'LineString', coordinates: [[84.92, 56.48], [waypoints.at(-1)!.lon, 56.48]] }],
    });
    expect(overview).not.toHaveProperty('draft');

    const scheme = (id: string) => `${path}/scheme?route_revision_id=${id}`;
    const geometry = (id: string) => `${path}/geometry?route_revision_id=${id}&bbox=84.94,56.47,84.945,56.49&zoom=16`;
    const projection = await json<{ points: Route['points']; tracks: unknown[]; route_revision_id: string }>(await send('GET', scheme(revision), owner), 200);
    expect(projection.route_revision_id).toBe(revision);
    expect(projection.points).toEqual(initial.points);
    expect(projection.tracks).toHaveLength(initial.tracks.length);
    expect(projection.tracks[0]).toEqual({
      track_id: initial.tracks[0]!.track_id,
      start_point_id: initial.points[0]!.point_id,
      end_point_id: initial.points[1]!.point_id,
      distance_m: initial.tracks[0]!.distance_m,
      bounds: [84.92, 56.48, 84.96, 56.48],
      build_mode: 'straight',
      transport_mode: 'foot',
      status: 'ready',
    });
    const packet = await json<{ tracks: { geometry: { coordinates: number[][] } }[] }>(await send('GET', geometry(revision), owner), 200);
    expect(packet).toMatchObject({
      route_id: initial.route_id,
      route_revision_id: revision,
      points: [],
      tracks: [{ track_id: initial.tracks[0]!.track_id, dashed: true, part: 0 }],
      next_cursor: null,
    });
    expect(packet.tracks[0]!.geometry.coordinates[0]![0]).toBeCloseTo(84.9395, 8);
    expect(packet.tracks[0]!.geometry.coordinates[1]![0]).toBeCloseTo(84.9455, 8);
    const world = `${path}/geometry?route_revision_id=${revision}&bbox=-180,-90,180,90&zoom=0`;
    const selectedTrack = world + '&track_id=' + initial.tracks[0]!.track_id;
    expect(await json(await send('GET', selectedTrack, owner), 200)).toMatchObject({
      route_id: initial.route_id,
      route_revision_id: revision,
      coverage: [-180, -90, 180, 90],
      points: [],
      tracks: [{
        track_id: initial.tracks[0]!.track_id,
        geometry: initial.tracks[0]!.geometry,
      }],
      next_cursor: null,
    });
    expect(await json(await send('GET', world + '&track_id=' + randomUUID(), owner), 200)).toMatchObject({
      points: [],
      tracks: [],
      next_cursor: null,
    });
    const widePacket = await json<{ next_cursor: string | null }>(await send('GET', world, owner), 200);
    expect(widePacket.next_cursor).toBeTruthy();
    await problem(await send('GET', selectedTrack + '&cursor=' + widePacket.next_cursor, owner),
      'GET', '/routes/{routeId}/geometry', 400, 'INVALID_REQUEST');
    await problem(await send('GET', world + '&track_id=bad', owner),
      'GET', '/routes/{routeId}/geometry', 400, 'INVALID_REQUEST');
    const saved = await json<RouteTextResult>(await send('PATCH', path, owner, {
      route_revision_id: revision,
      target: { kind: 'point', id: initial.points.at(-1)!.point_id },
      changes: { name: 'Финиш' },
    }), 200);
    for (const [suffix, request] of [['scheme', scheme], ['geometry', geometry]] as const) {
      const conflict = await problem(await send('GET', request(revision), owner),
        'GET', `/routes/{routeId}/${suffix}`, 409, 'ROUTE_REVISION_CONFLICT');
      expect(conflict.current_route_revision_id).toBe(saved.route_revision_id);
      await problem(await send('GET', request(revision), visitor), 'GET', `/routes/{routeId}/${suffix}`, 404, 'NOT_FOUND');
    }
    expect(await json(await send('GET', view, owner), 200)).toMatchObject({
      mode: 'viewport',
      route_revision_id: saved.route_revision_id,
      finish: { name: 'Финиш' },
    });
    const full = await json<Route>(await send('GET', path, owner), 200);
    expect(full.route_revision_id).toBe(saved.route_revision_id);
    expect(full.points).toHaveLength(waypoints.length);
    expect(full.tracks).toEqual(initial.tracks);
  }, 20_000);

  it('AT-02 splits twice, replays the original result, preserves the previous revision and writes one event per split', async () => {
    const draft = await trip(owner);
    const path = routePath(draft);
    const original = await json<Route>(await send('PUT', path, owner, draftBody([positions[0], positions[3]], ['foot'])), 200);
    const firstTrack = original.tracks[0]!;
    const route_id = original.route_id;
    const splitPath = `/tracks/${firstTrack.track_id}/split`;
    const key = randomUUID();
    const body = { route_id, route_revision_id: original.route_revision_id, split_position: { lon: 84.95, lat: 56.48 } };
    const first = await json<{ track_ids: string[]; route_revision_id: string }>(
      await send('POST', splitPath, owner, body, { key }), 200,
    );
    expect(first.track_ids).toHaveLength(2);
    const second = await json<{ track_ids: string[]; route_revision_id: string }>(
      await send('POST', `/tracks/${first.track_ids[0]}/split`, owner, {
        route_id,
        route_revision_id: first.route_revision_id,
        split_position: { lon: 84.945, lat: 56.48 },
      }), 200,
    );
    const current = await json<Route>(await send('GET', path, owner), 200);
    expect(current.points).toHaveLength(4);
    expect(current.tracks).toHaveLength(3);
    expect(await json(await send('POST', splitPath, owner, body, { key }), 200)).toEqual(first);
    await problem(await send('POST', splitPath, owner, { ...body, split_position: positions[1] }, { key }),
      'POST', '/tracks/{trackId}/split', 409, 'IDEMPOTENCY_KEY_REUSED');
    await problem(await send('POST', `/tracks/${second.track_ids[0]}/split`, owner, {
      route_id,
      route_revision_id: second.route_revision_id,
      split_position: positions[0],
    }), 'POST', '/tracks/{trackId}/split', 422, 'INVALID_SPLIT_POSITION');

    const { rows } = await geoPool.query<{ envelope: Buffer }>('SELECT envelope FROM geo.outbox_events WHERE aggregate_id = $1', [route_id]);
    expect(rows).toHaveLength(2);
    for (const { envelope } of rows) {
      const value = JSON.parse(envelope.toString());
      expect(value).toMatchObject({ event_type: 'route.track.split', producer: 'geo', aggregate_id: route_id });
    }
    const restored = await json<Route>(await send('POST', `${path}/restore`, owner, {
      route_revision_id: current.route_revision_id,
      target_revision_id: original.route_revision_id,
    }), 200);
    expect(restored.route_revision_id).not.toBe(original.route_revision_id);
    expect(restored.tracks).toEqual(original.tracks);
  });

  it('replaces a day route with an empty revision and restores its points and tracks', async () => {
    const draft = await trip(owner);
    const path = routePath(draft);
    const original = await json<Route>(await send('PUT', path, owner, draftBody(positions.slice(0, 2), ['foot'])), 200);
    const cleared = await json<Route>(await send('PUT', path, owner, {
      route_revision_id: original.route_revision_id,
      points: [],
      tracks: [],
    }), 200);

    expect(cleared.route_id).toBe(original.route_id);
    expect(cleared.route_revision_id).not.toBe(original.route_revision_id);
    expect(cleared.points).toEqual([]);
    expect(cleared.tracks).toEqual([]);
    expect(await json<Route>(await send('GET', path, owner), 200)).toEqual(cleared);

    const restored = await json<Route>(await send('POST', `${path}/restore`, owner, {
      route_revision_id: cleared.route_revision_id,
      target_revision_id: original.route_revision_id,
    }), 200);
    expect(restored.points).toEqual(original.points);
    expect(restored.tracks).toEqual(original.tracks);
  });

  it('saves text on a large route whose full replacement exceeds the body limit', async () => {
    const path = routePath(await trip(owner));
    const seed = draftBody(Array.from({ length: 1001 }, (_, index) => ({
      lon: 84.94 + index * 0.00001,
      lat: 56.48,
    })), Array.from({ length: 1000 }, () => 'foot'));
    const initial = await json<Route>(await send('PUT', path, owner, {
      ...seed,
      points: seed.points.map(point => ({ ...point, name: 'Точка', description: 'x'.repeat(100) })),
    }), 200);
    const full = {
      route_revision_id: initial.route_revision_id,
      points: initial.points,
      tracks: initial.tracks.map(({ track_id, build_mode, transport_mode }) => ({ track_id, build_mode, transport_mode })),
    };
    expect(Buffer.byteLength(JSON.stringify(full))).toBeGreaterThan(256 * 1024);
    await problem(await send('PUT', path, owner, full), 'PUT', '/routes/{routeId}', 400, 'INVALID_REQUEST');
    const description = '🧭'.repeat(4000);
    const pointTarget = { kind: 'point' as const, id: initial.points[0]!.point_id };
    const pointText = await json<RouteTextResult>(await send('PATCH', path, owner, {
      route_revision_id: initial.route_revision_id,
      target: pointTarget,
      changes: { description },
    }), 200);
    expect(pointText).toEqual({
      route_id: initial.route_id,
      route_revision_id: expect.any(String),
      target: pointTarget,
      changes: { description },
    });
    const trackTarget = { kind: 'track' as const, id: initial.tracks[0]!.track_id };
    const trackBody = {
      route_revision_id: pointText.route_revision_id,
      target: trackTarget,
      changes: { name: '  К перевалу  ', description: '  Через лес  ' },
    };
    const trackText = await json<RouteTextResult>(await send('PATCH', path, owner, trackBody), 200);
    expect(trackText).toEqual({
      route_id: initial.route_id,
      route_revision_id: expect.any(String),
      target: trackTarget,
      changes: { name: 'К перевалу', description: 'Через лес' },
    });
    expect(new Set([initial.route_revision_id, pointText.route_revision_id, trackText.route_revision_id]).size).toBe(3);
    expect(await json<Route>(await send('GET', path, owner), 200)).toEqual({
      ...initial,
      route_revision_id: trackText.route_revision_id,
      points: [{ ...initial.points[0], description }, ...initial.points.slice(1)],
      tracks: [{ ...initial.tracks[0], name: 'К перевалу', description: 'Через лес' }, ...initial.tracks.slice(1)],
    });
    const tooLarge = await fetch(`${server.origin}/api/v1${path}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        'cookie': owner.cookie,
        'origin': browserOrigin,
        'x-csrf-token': owner.csrf,
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ ...trackBody, route_revision_id: trackText.route_revision_id }).padEnd(64 * 1024 + 1),
    });
    await problem(tooLarge, 'PATCH', '/routes/{routeId}', 400, 'INVALID_REQUEST');
  }, 30_000);

  it('saves track attributes without routing and restores them by revision', async () => {
    const path = routePath(await trip(owner));
    const api = '/routes/{routeId}';
    const original = await json<Route>(await send('PUT', path, owner, draftBody(positions.slice(0, 3), ['bicycle', 'foot'])), 200);
    const target = { kind: 'track', id: original.tracks[0]!.track_id };
    const attributes = { difficulty: 'medium', surface_override: 'gravel' };
    const body = { route_revision_id: original.route_revision_id, target, changes: attributes };

    await problem(await send('PATCH', path, visitor, body), 'PATCH', api, 404, 'NOT_FOUND');
    await problem(await send('PATCH', path, owner, {
      ...body,
      target: { kind: 'point', id: original.points[0]!.point_id },
    }), 'PATCH', api, 400, 'INVALID_REQUEST');

    const key = randomUUID();
    const routingDown = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL!, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
      process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!, 'down');
    const updated = await json<RouteTextResult>(await send('PATCH', path, owner, body, { key, server: routingDown }), 200);
    expect(updated.changes).toEqual(attributes);
    expect(await json(await send('PATCH', path, owner, body, { key }), 200)).toEqual(updated);
    await problem(await send('PATCH', path, owner, body), 'PATCH', api, 409, 'ROUTE_REVISION_CONFLICT');
    const stored = await json<Route>(await send('GET', path, owner), 200);
    expect(stored).toEqual({
      ...original,
      route_revision_id: updated.route_revision_id,
      tracks: [{ ...original.tracks[0], ...attributes }, original.tracks[1]],
    });
    const scheme = await json<{ tracks: unknown[] }>(await send('GET', `${path}/scheme?route_revision_id=${updated.route_revision_id}`, owner), 200);
    expect(scheme.tracks[0]).toMatchObject({ track_id: target.id, ...attributes });
    expect(scheme.tracks[1]).not.toHaveProperty('surface_override');

    const cleared = await json<RouteTextResult>(await send('PATCH', path, owner, {
      ...body,
      route_revision_id: updated.route_revision_id,
      changes: { difficulty: null },
    }), 200);
    expect(cleared.changes).toEqual({ difficulty: null });
    const afterClear = await json<Route>(await send('GET', path, owner), 200);
    expect(afterClear.tracks[0]).not.toHaveProperty('difficulty');
    expect(afterClear.tracks[0]).toHaveProperty('surface_override', 'gravel');
    const restored = await json<Route>(await send('POST', `${path}/restore`, owner, {
      route_revision_id: cleared.route_revision_id,
      target_revision_id: updated.route_revision_id,
    }), 200);
    expect(restored.tracks).toEqual(stored.tracks);
  });

  it('records one compact result per key and preserves the latest revision after replay', async () => {
    const path = routePath(await trip(owner));
    const api = '/routes/{routeId}';
    const original = await json<Route>(await send('PUT', path, owner, draftBody(positions.slice(0, 2), ['foot'])), 200);
    const target = { kind: 'track', id: original.tracks[0]!.track_id };
    const body = { route_revision_id: original.route_revision_id, target, changes: { name: 'Первое название' } };
    const key = randomUUID();
    const other = randomUUID();
    const attempts = await Promise.all([
      send('PATCH', path, owner, body, { key }),
      send('PATCH', path, owner, body, { key: other }),
    ]);
    const winner = attempts.findIndex(response => response.status === 200);
    expect(winner).toBeGreaterThanOrEqual(0);
    const accepted = await json<RouteTextResult>(attempts[winner]!, 200);
    const conflict = await problem(attempts[1 - winner]!, 'PATCH', api, 409, 'ROUTE_REVISION_CONFLICT');
    expect(conflict.current_route_revision_id).toBe(accepted.route_revision_id);
    const winnerKey = winner === 0 ? key : other;
    const cleared = await json<RouteTextResult>(await send('PATCH', path, owner, {
      ...body,
      route_revision_id: accepted.route_revision_id,
      changes: { name: '   ' },
    }), 200);
    expect(cleared.changes).toEqual({ name: null });
    expect(await json(await send('PATCH', path, owner, body, { key: winnerKey }), 200)).toEqual(accepted);
    await problem(await send('PATCH', path, owner, { ...body, changes: { name: 'Другое название' } }, { key: winnerKey }),
      'PATCH', api, 409, 'IDEMPOTENCY_KEY_REUSED');
    await problem(await send('PATCH', path, visitor, body, { key: winnerKey }),
      'PATCH', api, 404, 'NOT_FOUND');
    await problem(await send('PATCH', path, owner, {
      ...body,
      route_revision_id: cleared.route_revision_id,
      target: { kind: 'point', id: target.id },
    }), 'PATCH', api, 404, 'NOT_FOUND');
    const foreign = await json<Route>(await send('PUT', routePath(await trip(visitor)), visitor,
      draftBody(positions.slice(1, 3), ['foot'])), 200);
    await problem(await send('PATCH', path, owner, {
      ...body,
      route_revision_id: cleared.route_revision_id,
      target: { kind: 'track', id: foreign.tracks[0]!.track_id },
    }), 'PATCH', api, 404, 'NOT_FOUND');
    expect(await json<Route>(await send('GET', path, owner), 200)).toEqual({
      ...original,
      route_revision_id: cleared.route_revision_id,
    });
    const { rows } = await geoPool.query<{ count: number }>(
      'SELECT count(*)::int FROM geo.route_geometry_versions WHERE route_id = $1',
      [original.route_id],
    );
    expect(rows[0]?.count).toBe(3);
  });

  it('checks revoked POI access before a conflict or compact replay', async () => {
    const place = await createPoi(owner, 'global');
    const approved = await approve(place);
    const path = routePath(await trip(visitor));
    const draft = draftBody(positions.slice(0, 2), ['foot']);
    const original = await json<Route>(await send('PUT', path, visitor, {
      ...draft,
      points: [{ position: positions[0], poi_id: place.poi_id }, draft.points[1]],
    }), 200);
    const body = {
      route_revision_id: original.route_revision_id,
      target: { kind: 'point', id: original.points[0]!.point_id },
      changes: { description: 'Остановка для фотографий' },
    };
    const key = randomUUID();
    await json<RouteTextResult>(await send('PATCH', path, visitor, body, { key }), 200);
    await json(await send('PATCH', `/pois/${place.poi_id}/visibility`, owner, {
      poi_revision_id: approved.poi_revision_id,
      visibility: 'private',
    }), 200);
    for (const retryKey of [key, randomUUID()]) {
      const problemResponse = await problem(await send('PATCH', path, visitor, body, { key: retryKey }),
        'PATCH', '/routes/{routeId}', 422, 'ROUTE_GEOMETRY_RESTRICTED');
      expect(problemResponse.current_route_revision_id).toBeUndefined();
    }
  });

  it('AT-03 preserves an off-network requested point and explicitly offers a manual continuation', async () => {
    const payload = { from: positions[0], to: { lon: 85.15, lat: 56.48 }, transport_mode: 'car' };
    const result = await json<{ status: string; reason?: string; to: { requested: Position }; alternatives: { build_mode: string }[] }>(
      await send('POST', '/routing/calculate', owner, payload), 200,
    );
    expect(result).toMatchObject({ status: 'unavailable', reason: 'no_edge', to: { requested: payload.to } });
    expect(result.alternatives).toEqual(expect.arrayContaining([expect.objectContaining({ build_mode: 'straight' })]));
    await problem(await send('POST', '/routing/calculate', owner, { ...payload, to: positions[1] }, { server: unavailable }),
      'POST', '/routing/calculate', 503, 'DEPENDENCY_UNAVAILABLE');

    const path = routePath(await trip(owner));
    const contractPath = '/routes/{routeId}';
    const requestedEnd = { lon: 85, lat: 56.48 };
    const available = await json<{ graph_version: string; from: { snapped: Position }; to: { snapped: Position };
      alternatives: { build_mode: string; connection?: string; geometry: number[][] }[]; }>(
      await send('POST', '/routing/calculate', owner, { ...payload, to: requestedEnd }), 200,
    );
    expect(available.alternatives).toEqual(expect.arrayContaining([expect.objectContaining({
      build_mode: 'straight',
      connection: 'snapped_finish',
      geometry: [[available.to.snapped.lon, available.to.snapped.lat], [requestedEnd.lon, requestedEnd.lat]],
    })]));
    const body = draftBody([positions[0], requestedEnd], ['car']);
    await problem(await send('PUT', path, owner, body), 'PUT', contractPath, 422, 'SNAP_CONFIRMATION_REQUIRED');
    const confirmSnap = (graph_version: string, to: Position) => ({ ...body, tracks: [{
      ...body.tracks[0],
      confirm_snap: { from: available.from.snapped, to, graph_version },
    }] });
    await problem(await send('PUT', path, owner, confirmSnap('outdated', available.to.snapped)),
      'PUT', contractPath, 422, 'SNAP_CONFIRMATION_REQUIRED');
    await problem(await send('PUT', path, owner, confirmSnap(available.graph_version, requestedEnd)),
      'PUT', contractPath, 422, 'SNAP_CONFIRMATION_REQUIRED');
    const saved = await json<Route>(await send('PUT', path, owner,
      confirmSnap(available.graph_version, available.to.snapped)), 200);
    expect(saved.points[1]).toMatchObject({ position: available.to.snapped, requested_position: requestedEnd, snapped_position: available.to.snapped });
  });

  it('AT-04 moves a shared point and connects each affected track to the new location', async () => {
    const path = routePath(await trip(owner));
    const base = await json<Route>(await send('PUT', path, owner, draftBody([...positions.slice(0, 3)], ['car', 'car'])), 200);
    const moved = { lon: 84.946, lat: 56.481 };
    const body = {
      route_revision_id: base.route_revision_id,
      points: base.points.map((point, index) => ({ point_id: point.point_id, position: index === 1 ? moved : point.position })),
      tracks: base.tracks.map(track => ({ track_id: track.track_id, build_mode: track.build_mode, transport_mode: track.transport_mode })),
    };
    const edited = await json<Route>(await send('PUT', path, owner, body), 200);
    expect(edited.points[1]?.position).toEqual(moved);
    expect(edited.tracks[0]?.geometry.coordinates.at(-1)).toEqual([moved.lon, moved.lat]);
    expect(edited.tracks[1]?.geometry.coordinates[0]).toEqual([moved.lon, moved.lat]);
    const conflict = await problem(await send('PUT', path, owner, body), 'PUT', '/routes/{routeId}', 409, 'ROUTE_REVISION_CONFLICT');
    expect(conflict.current_route_revision_id).toBe(edited.route_revision_id);
  });

  it('AT-05 links one approved POI to multiple trips, while pending POI are absent from global', async () => {
    const poi = await createPoi(owner, 'global');
    const id = poi.poi_id;
    await problem(await send('GET', `/pois/${id}`), 'GET', '/pois/{poiId}', 404, 'NOT_FOUND');
    const pendingList = await json<{ items: Poi[] }>(await send('GET', '/pois?scope=global', owner), 200);
    expect(pendingList.items.map(item => item.poi_id)).not.toContain(id);
    await approve(poi);
    expect((await json<Poi>(await send('GET', `/pois/${id}`), 200)).poi_id).toBe(id);
    for (const [editor, draft] of [[owner, ownerTrip], [visitor, visitorTrip]] as const) {
      const attach = `/trips/${draft.trip_id}/pois/${id}`;
      const key = randomUUID();
      expect((await send('PUT', attach, editor, undefined, { key })).status).toBe(204);
      expect((await send('PUT', attach, editor, undefined, { key })).status).toBe(204);
      const page = await json<{ items: Poi[] }>(await send('GET', `/pois?scope=trip&trip_id=${draft.trip_id}`, editor), 200);
      expect(page.items.map(item => item.poi_id)).toEqual([id]);
    }
    expect((await geoPool.query('SELECT id FROM geo.pois WHERE id = $1', [id])).rowCount).toBe(1);
    expect((await geoPool.query('SELECT 1 FROM geo.trip_pois WHERE poi_id = $1', [id])).rowCount).toBe(2);

    const placeInTrip = await createPoi(owner, 'trip', ownerTrip.trip_id);
    const page = await json<{ items: Poi[] }>(await send('GET', `/pois?scope=trip&trip_id=${ownerTrip.trip_id}`, owner), 200);
    expect(page.items.map(item => item.poi_id)).toContain(placeInTrip.poi_id);
  });

  it('AT-06 hides closed POI and all dependent geometry from another route owner', async () => {
    const poi = await createPoi(owner, 'global');
    const approved = await approve(poi);
    const path = routePath(visitorTrip);
    const key = randomUUID();
    const route = {
      route_revision_id: null,
      points: [{ position: positions[0], poi_id: poi.poi_id }, { position: positions[3] }],
      tracks: [{ build_mode: 'straight', transport_mode: 'foot' }],
    };
    const draft = await json<Route>(await send('PUT', path, visitor, route, { key }), 200);
    const poiPath = `/pois/${poi.poi_id}`;
    const attach = `/trips/${visitorTrip.trip_id}/pois/${poi.poi_id}`;
    expect((await send('PUT', attach, visitor)).status).toBe(204);

    const mediaId = randomUUID();
    const mediaPath = `${poiPath}/media/${mediaId}`;
    await geoPool.query(`INSERT INTO geo.poi_media (id, poi_id, object_key, media_type, moderation_status, position)
      VALUES ($1,$2,'test.png','image/png','approved',0)`, [mediaId, poi.poi_id]);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/b5kAAAAASUVORK5CYII=', 'base64');
    let mediaGets = 0;
    const storage = createServer((request, response) => {
      if (!request.headers.authorization?.startsWith('AWS4-HMAC-SHA256 ') || request.url !== '/tropio-media/test.png') {
        response.writeHead(403).end();
        return;
      }
      mediaGets++;
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(png);
    });
    await new Promise<void>(resolve => storage.listen(0, '127.0.0.1', resolve));
    const address = storage.address();
    if (!address || typeof address === 'string') {
      throw new Error('Missing storage port');
    }
    vi.stubEnv('TROPIO_S3_URL', `http://127.0.0.1:${address.port}`);
    vi.stubEnv('TROPIO_S3_BUCKET', 'tropio-media');
    vi.stubEnv('TROPIO_S3_ACCESS_KEY_ID', 'test-key');
    vi.stubEnv('TROPIO_S3_SECRET_ACCESS_KEY', 'test-secret');

    let closed: { poi_revision_id: string };
    try {
      const media = await send('GET', `${mediaPath}?scope=global`, visitor);
      expect(media.status).toBe(200);
      expect(media.headers.get('content-type')).toBe('image/png');
      expect(Buffer.from(await media.arrayBuffer())).toEqual(png);
      closed = await json(await send('PATCH', `${poiPath}/visibility`, owner, {
        poi_revision_id: approved.poi_revision_id,
        visibility: 'private',
      }), 200);
      await problem(await send('GET', mediaPath, visitor), 'GET', '/pois/{poiId}/media/{mediaId}', 404, 'NOT_FOUND');
      await problem(await send('GET', `${mediaPath}?scope=global`, owner), 'GET', '/pois/{poiId}/media/{mediaId}', 404, 'NOT_FOUND');
      expect(mediaGets).toBe(1);
    }
    finally {
      vi.unstubAllEnvs();
      await new Promise<void>(resolve => storage.close(() => resolve()));
    }

    await problem(await send('GET', poiPath, visitor), 'GET', '/pois/{poiId}', 404, 'NOT_FOUND');
    await problem(await send('GET', `${poiPath}?scope=global`, owner), 'GET', '/pois/{poiId}', 404, 'NOT_FOUND');
    expect((await send('GET', poiPath, owner)).status).toBe(200);
    await problem(await send('PUT', attach, visitor), 'PUT', '/trips/{tripId}/pois/{poiId}', 404, 'NOT_FOUND');
    for (const query of ['scope=global&q=Томь', `scope=trip&trip_id=${visitorTrip.trip_id}`]) {
      const page = await json<{ items: Poi[] }>(await send('GET', `/pois?${query}`, visitor), 200);
      expect(page.items.map(item => item.poi_id)).not.toContain(poi.poi_id);
    }
    const summaries = await server.app.get(GeoPublicationService).readOwnedSummaries(visitor.id, [{
      trip_id: visitorTrip.trip_id,
      route_ids: [draft.route_id],
      archived: false,
    }]);
    expect(summaries.get(visitorTrip.trip_id)).toEqual({ total_distance_m: null, trip_type: null });
    expect(await json<Route>(await send('GET', path, visitor), 200)).toEqual({
      availability: 'geometry_restricted',
      route_id: draft.route_id,
      route_revision_id: draft.route_revision_id,
    });
    expect(await json(await send('GET', `${path}/route-view`, visitor), 200)).toEqual({
      mode: 'complete',
      draft: {
        availability: 'geometry_restricted',
        route_id: draft.route_id,
        route_revision_id: draft.route_revision_id,
      },
    });
    const pinned = `route_revision_id=${draft.route_revision_id}`;
    await problem(await send('GET', `${path}/scheme?${pinned}`, visitor),
      'GET', '/routes/{routeId}/scheme', 422, 'ROUTE_GEOMETRY_RESTRICTED');
    await problem(await send('GET', `${path}/geometry?${pinned}&bbox=84,56,85,57&zoom=16`, visitor),
      'GET', '/routes/{routeId}/geometry', 422, 'ROUTE_GEOMETRY_RESTRICTED');
    await problem(await send('GET', exportRouteFile(path, 'geojson', draft.route_revision_id), visitor),
      'GET', routeFileExportApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');
    await problem(await send('POST', `${path}/recalculate-elevation`, visitor, { route_revision_id: draft.route_revision_id }),
      'POST', recalculateElevationApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');
    await problem(await send('POST', `${path}/file-import`, visitor, {
      format: 'geojson',
      contents: geoJsonRouteFile,
      route_revision_id: draft.route_revision_id,
      transport_mode: 'foot',
    }, { key }), 'POST', routeFileImportApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');
    await problem(await send('PUT', path, visitor, route, { key }),
      'PUT', '/routes/{routeId}', 422, 'ROUTE_GEOMETRY_RESTRICTED');
    await problem(await send('POST', `/tracks/${draft.tracks[0]!.track_id}/split`, visitor, {
      route_id: draft.route_id,
      route_revision_id: draft.route_revision_id,
      split_position: positions[1],
    }), 'POST', '/tracks/{trackId}/split', 422, 'ROUTE_GEOMETRY_RESTRICTED');
    await problem(await send('POST', `${path}/merge`, visitor, {
      route_revision_id: draft.route_revision_id,
      point_id: draft.points[0]!.point_id,
      build_mode: 'straight',
      transport_mode: 'foot',
      media_ids: [],
    }), 'POST', '/routes/{routeId}/merge', 422, 'ROUTE_GEOMETRY_RESTRICTED');
    const [first, last] = draft.points;
    const reorder = {
      route_revision_id: draft.route_revision_id,
      point_ids: [last!.point_id, first!.point_id],
      connections: [connection(last!.point_id, first!.point_id)],
    };
    await problem(await send('POST', `${path}/reorder`, visitor, reorder), 'POST', reorderApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');
    await problem(await send('POST', `${path}/reorder/preview`, visitor, reorder, { key: false }),
      'POST', reorderPreviewApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');
    expect((await send('GET', poiPath, owner)).status).toBe(200);
    const published = await json<{ poi_revision_id: string }>(await send('PATCH', `${poiPath}/visibility`, owner, {
      poi_revision_id: closed.poi_revision_id,
      visibility: 'global',
    }), 200);
    const moved = await json<Poi>(await send('PATCH', poiPath, owner, {
      poi_revision_id: published.poi_revision_id,
      position: positions[1],
    }), 200);
    await approve(moved);
    expect(await json(await send('GET', poiPath, visitor), 200)).toMatchObject({ position: positions[1] });
    await problem(await send('POST', `${path}/restore`, visitor, {
      route_revision_id: draft.route_revision_id,
      target_revision_id: draft.route_revision_id,
    }), 'POST', '/routes/{routeId}/restore', 422, 'ROUTE_GEOMETRY_RESTRICTED');
  });

  it('calculates complete and partial profiles on the saved lines and preserves a no-coverage receipt', async () => {
    const path = routePath(await trip(owner));
    const endpoint = `${path}/recalculate-elevation`;
    const draft = await json<Route>(await send('PUT', path, owner, draftBody(positions.slice(0, 3), ['foot', 'foot'])), 200);
    const input = { route_revision_id: draft.route_revision_id };
    const key = randomUUID();
    await problem(await send('POST', endpoint, owner, input, { key }), 'POST', recalculateElevationApi, 503, 'DEPENDENCY_UNAVAILABLE');
    const profileMetadata = {
      source: 'copernicus-dem-glo-30-public',
      version: 'test-dem',
      vertical_datum: 'EGM2008' as const,
      method: 'wgs84-30m-bilinear-median3-v1',
    };
    const missing = {
      ...profileMetadata,
      ascent_m: null,
      descent_m: null,
      min_elevation_m: null,
      max_elevation_m: null,
      covered_distance_m: 0,
      profile: [{ distance_m: 0, elevation_m: null }],
    };
    const complete = {
      ...missing,
      ascent_m: 4,
      descent_m: 0,
      min_elevation_m: 120,
      max_elevation_m: 124,
      covered_distance_m: 30,
      profile: [{ distance_m: 0, elevation_m: 120 }, { distance_m: 30, elevation_m: 124 }],
    };
    const partial = {
      ...complete,
      ascent_m: null,
      descent_m: null,
      profile: [...complete.profile, { distance_m: 60, elevation_m: null }],
    };
    const elevation = vi.spyOn(server.app.get(GeoProviders), 'elevation').mockResolvedValue(missing);
    try {
      await problem(await send('POST', endpoint, visitor, input), 'POST', recalculateElevationApi, 404, 'NOT_FOUND');
      expect(elevation).not.toHaveBeenCalled();
      expect(await json(await send('POST', endpoint, owner, input, { key }), 200)).toEqual(draft);
      expect(elevation.mock.calls.map(([line]) => line)).toEqual(draft.tracks.map(track => track.geometry.coordinates));
      elevation.mockClear().mockResolvedValueOnce(complete).mockResolvedValueOnce(partial);

      const calculationKey = randomUUID();
      const saved = await json<Route>(await send('POST', endpoint, owner, input, { key: calculationKey }), 200);
      expect(saved.route_revision_id).not.toBe(draft.route_revision_id);
      expect(saved.points).toEqual(draft.points);
      expect(saved.tracks).toEqual(draft.tracks.map((track, index) => {
        const profile = index === 0 ? complete : partial;
        return {
          ...track,
          ascent_m: profile.ascent_m,
          descent_m: profile.descent_m,
          min_elevation_m: profile.min_elevation_m,
          max_elevation_m: profile.max_elevation_m,
          elevation_profile: profile,
        };
      }));
      expect(await json(await send('GET', path, owner), 200)).toEqual(saved);
      elevation.mockClear();
      expect(await json(await send('POST', endpoint, owner, input, { key: calculationKey }), 200)).toEqual(saved);
      expect(await json(await send('POST', endpoint, owner, input, { key }), 200)).toEqual(draft);
      await problem(await send('POST', endpoint, owner, input), 'POST', recalculateElevationApi, 409, 'ROUTE_REVISION_CONFLICT');
      const current = { route_revision_id: saved.route_revision_id };
      await problem(await send('POST', endpoint, owner, current, { key }), 'POST', recalculateElevationApi, 409, 'IDEMPOTENCY_KEY_REUSED');
      expect(await json(await send('POST', endpoint, owner, current), 200)).toEqual(saved);
      expect(elevation).not.toHaveBeenCalled();
    }
    finally {
      elevation.mockRestore();
    }
  });

  it.runIf(process.env.TROPIO_GEO_PILOT_CHECK === '1')('saves and rereads a Valhalla track with the real Copernicus profile', async () => {
    const pilot = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL!, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
      process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!, 'pilot');
    const from = { lon: 84.95, lat: 56.4846 };
    const to = { lon: 84.9514, lat: 56.4846 };
    const preview = await json<{ status: string; graph_version: string; duration_s: number;
      from: { snapped: Position }; to: { snapped: Position }; elevation_profile: Track['elevation_profile']; }>(
      await send('POST', '/routing/calculate', owner, { from, to, transport_mode: 'car' }, { server: pilot }), 200,
    );
    expect(preview.status).toBe('available');
    expect(preview.elevation_profile).toMatchObject({ source: 'copernicus-dem-glo-30-public', vertical_datum: 'EGM2008' });
    expect(preview.elevation_profile?.profile.length).toBeGreaterThan(2);
    expect(preview.elevation_profile?.profile.every(item => item.elevation_m !== null)).toBe(true);
    const path = routePath(await trip(owner));
    const body = draftBody([from, to], ['car']);
    const saved = await json<Route>(await send('PUT', path, owner, { ...body, tracks: [{ ...body.tracks[0], confirm_snap: { from: preview.from.snapped, to: preview.to.snapped, graph_version: preview.graph_version } }] }, { server: pilot }), 200);
    expect(saved.tracks[0]?.estimated_duration_s).toBe(Math.round(preview.duration_s));
    expect(saved.tracks[0]?.elevation_profile).toEqual(preview.elevation_profile);
    expect(await json(await send('GET', path, owner, undefined, { server: pilot }), 200)).toEqual(saved);

    const savedPath = routePath(await trip(owner));
    const withoutHeights = await json<Route>(await send('PUT', savedPath, owner, draftBody([from, to], ['foot'])), 200);
    expect(withoutHeights.tracks[0]?.elevation_profile?.profile).toEqual([]);
    const withHeights = await json<Route>(await send('POST', `${savedPath}/recalculate-elevation`, owner,
      { route_revision_id: withoutHeights.route_revision_id }, { server: pilot }), 200);
    const track = withHeights.tracks[0]!;
    expect(withHeights.route_revision_id).not.toBe(withoutHeights.route_revision_id);
    expect(track.geometry).toEqual(withoutHeights.tracks[0]?.geometry);
    expect(track.elevation_profile).toMatchObject({ source: 'copernicus-dem-glo-30-public', vertical_datum: 'EGM2008' });
    expect(track.elevation_profile?.profile.length).toBeGreaterThan(2);
    expect(track.elevation_profile?.profile.every(item => item.elevation_m !== null)).toBe(true);
  });

  it('validates input, session, Origin, visibility and dependency failures for every Geo operation', async () => {
    const path = routePath(await trip(owner));
    const valid = draftBody([positions[0], positions[3]], ['foot']);
    const route = await json<Route>(await send('PUT', path, owner, valid), 200);
    const routeId = route.route_id;
    const routeRevision = route.route_revision_id;
    const place = await createPoi(owner, 'private');
    const global = await createPoi(owner, 'global');
    const poi = `/pois/${place.poi_id}`;
    const poiBody = { poi_revision_id: place.poi_revision_id };
    const preview = { from: positions[0], to: positions[1], transport_mode: 'car' };
    const create = {
      category_id: categoryId,
      name: 'Посёлок',
      position: positions[0],
      visibility: 'private',
    };
    const operations: ErrorProbe[] = [
      ...[poiReplacementPreviewApi, poiReplacementApi, poiReplacementUndoApi].map(api => ({
        method: 'POST' as const,
        path: api,
        endpoint: api.replace('{tripId}', ownerTrip.trip_id).replace('{operationId}', randomUUID()),
        actor: owner,
        foreignActor: visitor,
        body: api === poiReplacementUndoApi
          ? undefined
          : {
              source_poi_id: place.poi_id,
              target_poi_id: randomUUID(),
              ...(api === poiReplacementApi && { preview_token: '0'.repeat(64) }),
            },
      })),
      {
        method: 'GET',
        path: '/routes/{routeId}',
        endpoint: path,
        actor: owner,
        foreignActor: visitor,
        badEndpoint: '/routes/bad',
      },
      ...([
        ['route-view', '', '/routes/bad/route-view'],
        ['scheme', `?route_revision_id=${routeRevision}`, `${path}/scheme?route_revision_id=bad`],
        ['geometry', `?route_revision_id=${routeRevision}&bbox=84,56,85,57&zoom=16`, `${path}/geometry?route_revision_id=${routeRevision}&bbox=85,56,85,57&zoom=16`],
      ].map(([suffix, query, badEndpoint]) => ({
        method: 'GET' as const,
        path: `/routes/{routeId}/${suffix}`,
        endpoint: `${path}/${suffix}${query}`,
        actor: owner,
        foreignActor: visitor,
        badEndpoint,
      }))),
      {
        method: 'PUT',
        path: '/routes/{routeId}',
        endpoint: path,
        actor: owner,
        foreignActor: visitor,
        body: valid,
      },
      {
        method: 'PATCH',
        path: '/routes/{routeId}',
        endpoint: path,
        actor: owner,
        foreignActor: visitor,
        body: {
          route_revision_id: routeRevision,
          target: { kind: 'point', id: route.points[0]!.point_id },
          changes: { name: 'Новая подпись' },
        },
      },
      {
        method: 'POST',
        path: '/routes/{routeId}/restore',
        endpoint: `${path}/restore`,
        actor: owner,
        foreignActor: visitor,
        body: { route_revision_id: routeRevision, target_revision_id: routeRevision },
      },
      {
        method: 'POST',
        path: '/tracks/{trackId}/split',
        endpoint: `/tracks/${route.tracks[0]!.track_id}/split`,
        actor: owner,
        foreignActor: visitor,
        body: { route_id: routeId, route_revision_id: routeRevision, split_position: positions[1] },
      },
      {
        method: 'POST',
        path: '/routes/{routeId}/merge',
        endpoint: `${path}/merge`,
        actor: owner,
        foreignActor: visitor,
        body: {
          route_revision_id: routeRevision,
          point_id: route.points[0]!.point_id,
          build_mode: 'straight',
          transport_mode: 'foot',
          media_ids: [],
        },
      },
      {
        method: 'GET',
        path: trackDeletionPreviewApi,
        endpoint: `${path}/tracks/${route.tracks[0]!.track_id}/deletion-preview?route_revision_id=${routeRevision}`,
        badEndpoint: `${path}/tracks/${route.tracks[0]!.track_id}/deletion-preview?route_revision_id=bad`,
        actor: owner,
        foreignActor: visitor,
      },
      {
        method: 'POST',
        path: trackDeletionApi,
        endpoint: `${path}/delete-track`,
        actor: owner,
        foreignActor: visitor,
        body: { route_revision_id: routeRevision, track_id: route.tracks[0]!.track_id },
      },
      {
        method: 'POST',
        path: gapConnectionApi,
        endpoint: `${path}/connect-gap`,
        actor: owner,
        foreignActor: visitor,
        body: { route_revision_id: routeRevision, ...connection(route.points[0]!.point_id, route.points[1]!.point_id) },
      },
      {
        method: 'POST',
        path: recalculateElevationApi,
        endpoint: `${path}/recalculate-elevation`,
        actor: owner,
        foreignActor: visitor,
        body: { route_revision_id: routeRevision },
      },
      ...([['reorder', reorderApi], ['reorder/preview', reorderPreviewApi]] as const).map(([suffix, api]) => ({
        method: 'POST' as const,
        path: api,
        endpoint: `${path}/${suffix}`,
        actor: owner,
        foreignActor: visitor,
        body: {
          route_revision_id: routeRevision,
          point_ids: route.points.map(point => point.point_id).reverse(),
          connections: [connection(route.points[1]!.point_id, route.points[0]!.point_id)],
        },
      })),
      {
        method: 'POST',
        path: '/routing/calculate',
        endpoint: '/routing/calculate',
        actor: owner,
        body: preview,
      },
      { method: 'GET', path: '/poi-categories', endpoint: '/poi-categories' },
      {
        method: 'GET',
        path: '/pois',
        endpoint: `/pois?scope=trip&trip_id=${ownerTrip.trip_id}`,
        actor: owner,
        foreignActor: visitor,
        badEndpoint: '/pois?scope=bad',
      },
      {
        method: 'POST',
        path: '/pois',
        endpoint: '/pois',
        actor: owner,
        body: create,
      },
      {
        method: 'GET',
        path: '/pois/search',
        endpoint: `/pois/search?scope=trip&q=Tom&trip_id=${ownerTrip.trip_id}`,
        actor: owner,
        foreignActor: visitor,
        badEndpoint: '/pois/search?scope=trip&q=Tom',
      },
      {
        method: 'GET',
        path: placeSearchApi,
        endpoint: placeSearch(ownerTrip.trip_id, 'Эльбрус'),
        actor: owner,
        foreignActor: visitor,
        badEndpoint: placeSearch(ownerTrip.trip_id, 'Эльбрус', '181,43'),
      },
      {
        method: 'GET',
        path: placeSearchPoiApi,
        endpoint: selectPlacePoi(ownerTrip.trip_id, place.poi_id),
        actor: owner,
        foreignActor: visitor,
        badEndpoint: selectPlacePoi(ownerTrip.trip_id, place.poi_id, 'bad'),
      },
      {
        method: 'POST',
        path: '/pois/duplicate-check',
        endpoint: '/pois/duplicate-check',
        actor: owner,
        body: create,
      },
      {
        method: 'GET',
        path: '/pois/{poiId}',
        endpoint: poi,
        actor: owner,
        foreignActor: visitor,
        badEndpoint: '/pois/bad',
      },
      {
        method: 'PATCH',
        path: '/pois/{poiId}',
        endpoint: poi,
        actor: owner,
        foreignActor: visitor,
        body: { ...poiBody, name: 'Водопад' },
      },
      {
        method: 'DELETE',
        path: '/pois/{poiId}',
        endpoint: poi,
        actor: owner,
        foreignActor: visitor,
        body: poiBody,
      },
      {
        method: 'PATCH',
        path: '/pois/{poiId}/visibility',
        endpoint: `${poi}/visibility`,
        actor: owner,
        foreignActor: visitor,
        body: { ...poiBody, visibility: 'global' },
      },
      {
        method: 'POST',
        path: '/pois/{poiId}/moderation',
        endpoint: `/pois/${global.poi_id}/moderation`,
        actor: moderator,
        foreignActor: visitor,
        body: { poi_revision_id: global.poi_revision_id, decision: 'approved' },
      },
      {
        method: 'PUT',
        path: '/trips/{tripId}/pois/{poiId}',
        endpoint: `/trips/${ownerTrip.trip_id}/pois/${place.poi_id}`,
        actor: owner,
        foreignActor: visitor,
      },
      {
        method: 'GET',
        path: '/pois/{poiId}/media/{mediaId}',
        endpoint: `${poi}/media/${randomUUID()}`,
        actor: owner,
        foreignActor: visitor,
        badEndpoint: `${poi}/media/bad`,
      },
    ];
    for (const { method, path, endpoint, actor, body, badEndpoint, foreignActor } of operations) {
      const check = (response: Promise<Response>, status: number, code: string) => response.then(result =>
        problem(result, method, path, status, code));
      await check(send(method, endpoint, actor, body, { server: unavailable }), 503, 'DEPENDENCY_UNAVAILABLE');
      if (foreignActor) {
        await check(send(method, endpoint, foreignActor, body), 404, 'NOT_FOUND');
      }
      if (badEndpoint) {
        await check(send(method, badEndpoint, actor), 400, 'INVALID_REQUEST');
      }
      if (actor && (method !== 'GET' || path.startsWith('/routes/{routeId}') || path.startsWith(placeSearchApi) || path === '/pois' || path === '/pois/search')) {
        await check(send(method, endpoint, undefined, body), 401, 'SESSION_REQUIRED');
      }
      if (method !== 'GET') {
        await check(send(method, endpoint, actor, body, { origin: 'https://invalid.example' }), 403, 'CSRF_REJECTED');
        if (path === '/routing/calculate' || path === reorderPreviewApi || path === '/pois/duplicate-check' || path === poiReplacementPreviewApi) {
          await check(send(method, endpoint, actor, {}), 400, 'INVALID_REQUEST');
        }
        else {
          await check(send(method, endpoint, actor, body, { key: false }), 400, 'INVALID_REQUEST');
        }
      }
    }
    await problem(await send('PUT', path, owner, { ...valid, extra: 'x'.repeat(256 * 1024) }),
      'PUT', '/routes/{routeId}', 400, 'INVALID_REQUEST');
  });

  it('checks every declared semantic error, including a concurrent route revision and POI receipts', async () => {
    const path = routePath(await trip(owner));
    const routeApi = '/routes/{routeId}';
    const valid = draftBody([positions[0], positions[3]], ['foot']);
    await problem(await send('PUT', path, owner, { ...valid, tracks: [] }), 'PUT', routeApi, 422, 'INVALID_ROUTE_TOPOLOGY');
    const impossible = draftBody([positions[0], { lon: 85.15, lat: 56.48 }], ['car']);
    await problem(await send('PUT', path, owner, impossible), 'PUT', routeApi, 422, 'ROUTE_BUILD_UNAVAILABLE');
    const legitimate = await createPoi(owner, 'trip', ownerTrip.trip_id);
    const foreignScope = { ...valid, points: [{ position: positions[0], poi_id: legitimate.poi_id }, valid.points[1]] };
    await problem(await send('PUT', path, owner, foreignScope), 'PUT', routeApi, 422, 'POI_SCOPE_RESTRICTED');

    const key = randomUUID();
    const sibling = randomUUID();
    const responses = await Promise.all([send('PUT', path, owner, valid, { key }), send('PUT', path, owner, valid, { key: sibling })]);
    const winner = responses.findIndex(response => response.status === 200);
    expect(winner).toBeGreaterThanOrEqual(0);
    const route = await json<Route>(responses[winner]!, 200);
    const conflict = await problem(responses[1 - winner]!, 'PUT', routeApi, 409, 'ROUTE_REVISION_CONFLICT');
    expect(conflict.current_route_revision_id).toBe(route.route_revision_id);
    const winnerKey = winner === 0 ? key : sibling;
    await problem(await send('PUT', path, owner, { ...valid, points: [{ position: positions[1] }, valid.points[1]] }, { key: winnerKey }),
      'PUT', routeApi, 409, 'IDEMPOTENCY_KEY_REUSED');
    const stale = randomUUID();
    await problem(await send('POST', `/tracks/${route.tracks[0]!.track_id}/split`, owner, {
      route_id: route.route_id,
      route_revision_id: stale,
      split_position: positions[1],
    }), 'POST', '/tracks/{trackId}/split', 409, 'ROUTE_REVISION_CONFLICT');
    const protectedPath = routePath(await trip(owner));
    const protectedInput = draftBody([positions[0], positions[1], positions[3]], ['foot', 'foot']);
    const protectedRoute = await json<Route>(await send('PUT', protectedPath, owner, {
      ...protectedInput,
      points: protectedInput.points.map((point, index) => index === 1 ? { ...point, name: 'Обед' } : point),
    }), 200);
    const mergeProtectedPoint = {
      route_revision_id: protectedRoute.route_revision_id,
      point_id: protectedRoute.points[1]!.point_id,
      build_mode: 'straight',
      transport_mode: 'foot',
      media_ids: [],
    };
    await problem(await send('POST', `${protectedPath}/merge`, owner, mergeProtectedPoint),
      'POST', '/routes/{routeId}/merge', 422, 'ROUTE_MERGE_POINT_HAS_DATA');
    const cleared = await json<RouteTextResult>(await send('PATCH', protectedPath, owner, {
      route_revision_id: protectedRoute.route_revision_id,
      target: { kind: 'point', id: mergeProtectedPoint.point_id },
      changes: { name: '' },
    }), 200);
    const protectedPhoto = await json<{ route_revision_id: string }>(await send('POST', `${protectedPath}/media`, owner, {
      ...await tripCover('png'),
      point_id: mergeProtectedPoint.point_id,
      route_revision_id: cleared.route_revision_id,
    }), 201);
    await problem(await send('POST', `${protectedPath}/merge`, owner, {
      ...mergeProtectedPoint,
      route_revision_id: protectedPhoto.route_revision_id,
    }), 'POST', '/routes/{routeId}/merge', 422, 'ROUTE_MERGE_POINT_HAS_DATA');
    const restore = { route_revision_id: route.route_revision_id, target_revision_id: route.route_revision_id };
    const restoreApi = '/routes/{routeId}/restore';
    await problem(await send('POST', `${path}/restore`, owner, { ...restore, route_revision_id: stale }),
      'POST', restoreApi, 409, 'ROUTE_REVISION_CONFLICT');
    await problem(await send('POST', `${path}/restore`, owner, restore, { key: winnerKey }),
      'POST', restoreApi, 409, 'IDEMPOTENCY_KEY_REUSED');

    const createApi = '/pois';
    const poiApi = '/pois/{poiId}';
    const visibilityApi = `${poiApi}/visibility`;
    const moderationApi = `${poiApi}/moderation`;
    const createBody = {
      category_id: categoryId,
      name: 'Черновик POI',
      position: positions[0],
      visibility: 'global',
    };
    await problem(await send('POST', '/pois', owner, { ...createBody, category_id: stale }),
      'POST', createApi, 422, 'INVALID_POI_CATEGORY');
    await problem(await send('POST', '/pois/duplicate-check', owner, { ...createBody, category_id: stale }),
      'POST', '/pois/duplicate-check', 422, 'INVALID_POI_CATEGORY');
    const deniedScope = { visibility: 'trip', scope_trip_id: visitorTrip.trip_id };
    await problem(await send('POST', '/pois', owner, { ...createBody, ...deniedScope }),
      'POST', createApi, 422, 'POI_SCOPE_RESTRICTED');
    await problem(await send('POST', '/pois/duplicate-check', owner, { ...createBody, ...deniedScope }),
      'POST', '/pois/duplicate-check', 422, 'POI_SCOPE_RESTRICTED');
    const createKey = randomUUID();
    const poi = await json<Poi>(await send('POST', '/pois', owner, createBody, { key: createKey }), 201);
    await problem(await send('POST', '/pois', owner, { ...createBody, name: 'Другое место' }, { key: createKey }),
      'POST', createApi, 409, 'IDEMPOTENCY_KEY_REUSED');
    const item = `/pois/${poi.poi_id}`;
    await problem(await send('PATCH', item, owner, { poi_revision_id: poi.poi_revision_id, category_id: stale }),
      'PATCH', poiApi, 422, 'INVALID_POI_CATEGORY');
    await problem(await send('PATCH', `${item}/visibility`, owner, { poi_revision_id: poi.poi_revision_id, ...deniedScope }),
      'PATCH', visibilityApi, 422, 'POI_SCOPE_RESTRICTED');
    await problem(await send('PUT', `/trips/${(await trip(owner)).trip_id}/pois/${legitimate.poi_id}`, owner),
      'PUT', '/trips/{tripId}/pois/{poiId}', 422, 'POI_SCOPE_RESTRICTED');

    let revision = poi.poi_revision_id;
    const mutations = [
      {
        endpoint: item,
        api: poiApi,
        actor: owner,
        values: { name: 'Обновлено' },
        diff: { name: 'Различие' },
      },
      {
        endpoint: `${item}/moderation`,
        api: moderationApi,
        actor: moderator,
        values: { decision: 'approved' },
        diff: { decision: 'rejected' },
      },
      {
        endpoint: `${item}/visibility`,
        api: visibilityApi,
        actor: owner,
        values: { visibility: 'private' },
        diff: { visibility: 'global' },
      },
    ];
    for (const mutation of mutations) {
      const method = mutation.actor === moderator ? 'POST' : 'PATCH';
      const options = { key: randomUUID() };
      const change = { poi_revision_id: revision, ...mutation.values };
      const conflict = await problem(await send(method, mutation.endpoint, mutation.actor, { ...change, poi_revision_id: stale }),
        method, mutation.api, 409, 'POI_REVISION_CONFLICT');
      expect(conflict.current_poi_revision_id).toBe(mutation.actor === moderator ? undefined : revision);
      revision = (await json<Poi>(await send(method, mutation.endpoint, mutation.actor, change, options), 200)).poi_revision_id;
      await problem(await send(method, mutation.endpoint, mutation.actor, { ...change, ...mutation.diff }, options),
        method, mutation.api, 409, 'IDEMPOTENCY_KEY_REUSED');
    }
    const deleteKey = randomUUID();
    await problem(await send('DELETE', item, owner, { poi_revision_id: stale }, { key: deleteKey }),
      'DELETE', poiApi, 409, 'POI_REVISION_CONFLICT');
    expect((await send('DELETE', item, owner, { poi_revision_id: revision }, { key: deleteKey })).status).toBe(204);
    await problem(await send('DELETE', item, owner, { poi_revision_id: stale }, { key: deleteKey }),
      'DELETE', poiApi, 409, 'IDEMPOTENCY_KEY_REUSED');
    await problem(await send('POST', '/pois', owner, createBody, { key: createKey }), 'POST', createApi, 404, 'NOT_FOUND');
    expect([...seen].sort()).toEqual(declaredErrors().filter(entry => !entry.endsWith(' POI_MERGED')).sort());
  }, 20_000);
});

describe('Geo publication holds', () => {
  it('keeps ferry proof through edits and calculates heights for the adjacent Trulya tracks', async () => {
    const privateTrip = await trip(owner);
    const { day_id, route_id } = privateTrip.days[0]!;
    const routePath = `/routes/${route_id}`;
    const from = randomUUID();
    const to = randomUUID();
    const geometryVersion = 'fixture-crossing/1';
    const proofId = randomUUID();
    const imports = server.app.get(AiRouteImports);
    const revision = await imports.write({
      routeId: route_id,
      ownerId: owner.id,
      operationId: randomUUID(),
      graphVersion: 'fixture-roads/1',
      stops: [0, 1, 2, 3].map(index => ({
        name: `Точка ${index + 1}`,
        position: positions[index]!,
        ...(index === 1 ? { terminalId: from } : index === 2 ? { terminalId: to } : { sourceUrl: `https://www.openstreetmap.org/node/${index + 1}` }),
      })),
      segments: [0, 1, 2].map(index => ({
        geometry: [positions[index]!, positions[index + 1]!].map(({ lon, lat }) => [lon, lat]),
        distance_m: 2_000,
        duration_s: 1_200,
        ...(index === 1
          ? {
              transportMode: 'ferry',
              ferry: {
                crossingId: randomUUID(),
                fromTerminalId: from,
                toTerminalId: to,
                geometryVersion,
                serviceDate: '2027-07-15',
                departureAt: '2027-07-15T12:00:00+07:00',
                arrivalAt: '2027-07-15T12:20:00+07:00',
                boardingCutoffAt: '2027-07-15T11:30:00+07:00',
                timezone: 'Asia/Tomsk',
                proofId,
                checkedAt: '2027-07-15T02:00:00Z',
                validUntil: '2027-07-15T02:15:00Z',
                sourceUrl: 'https://example.org/crossing',
              },
            }
          : { transportMode: 'car' }),
      })),
    });
    const initial = await json<Route>(await send('GET', routePath, owner), 200);
    expect(initial.route_revision_id).toBe(revision);
    const trackId = initial.tracks[1]!.track_id;
    const { route_revision_id } = await json<RouteTextResult>(await send('PATCH', routePath, owner, {
      route_revision_id: revision,
      target: { kind: 'track', id: trackId },
      changes: { name: 'Переход' },
    }), 200);
    const renaming = await json<Route>(await send('GET', routePath, owner), 200);
    expect(renaming.tracks[1]).toMatchObject({
      track_id: trackId,
      name: 'Переход',
      route_source_version: geometryVersion,
      ferry: { service_date: '2027-07-15' },
    });
    expect(JSON.stringify(renaming)).not.toContain(proofId);
    const profile = {
      source: 'copernicus-dem-glo-30-public',
      version: 'test-dem',
      vertical_datum: 'EGM2008' as const,
      method: 'wgs84-30m-bilinear-median3-v1',
      ascent_m: 4,
      descent_m: 0,
      min_elevation_m: 120,
      max_elevation_m: 124,
      covered_distance_m: 30,
      profile: [{ distance_m: 0, elevation_m: 120 }, { distance_m: 30, elevation_m: 124 }],
    };
    const elevation = vi.spyOn(server.app.get(GeoProviders), 'elevation').mockResolvedValue(profile);
    let withHeights: Route;
    try {
      withHeights = await json<Route>(await send('POST', `${routePath}/recalculate-elevation`, owner, { route_revision_id }), 200);
      expect(elevation.mock.calls.map(([line]) => line)).toEqual([renaming.tracks[0]!.geometry.coordinates, renaming.tracks[2]!.geometry.coordinates]);
    }
    finally {
      elevation.mockRestore();
    }
    expect(withHeights.tracks[1]).toEqual(renaming.tracks[1]);
    expect(withHeights.tracks[0]?.elevation_profile).toEqual(profile);
    expect(withHeights.tracks[2]?.elevation_profile).toEqual(profile);
    const operationId = randomUUID();
    const geo = server.app.get(GeoPublicationService);
    const manifest = {
      operationId,
      tripId: privateTrip.trip_id,
      routes: [{ day_id, route_id, route_revision_id: withHeights.route_revision_id }],
      poiIds: [],
    };
    await expect(geo.prepare(manifest)).rejects.toMatchObject({ code: 'PUBLICATION_PRECONDITION_FAILED' });
    await expect(geo.verify(manifest)).rejects.toMatchObject({ code: 'PUBLICATION_PRECONDITION_FAILED' });
    expect((await geoPool.query('SELECT 1 FROM geo.route_geometry_holds WHERE travel_operation_id = $1', [operationId])).rows).toEqual([]);
  });

  it('serves point and track photos from the held revision and keeps them through later edits', async () => {
    const geo = server.app.get(GeoPublicationService);
    const draft = await trip(owner);
    const path = routePath(draft);
    const route = await json<Route>(await send('PUT', path, owner, draftBody([positions[0], positions[3]], ['foot'])), 200);
    const manifest = {
      operationId: randomUUID(),
      tripId: draft.trip_id,
      routes: [{ day_id: draft.days[0]!.day_id, route_id: route.route_id, route_revision_id: route.route_revision_id }],
      poiIds: [],
    };
    await geo.prepare(manifest);
    const photo = await largeTripCover();
    const originalBytes = Buffer.from(photo.data_base64, 'base64');
    const point = { ...photo, route_revision_id: route.route_revision_id, point_id: route.points[0]!.point_id };
    const key = randomUUID();
    type PhotoSaved = { route_id: string; route_revision_id: string; media_id: string };
    expect((await send('POST', `${path}/media`, visitor, point)).status).toBe(404);
    const pointSaved = await json<PhotoSaved>(await send('POST', `${path}/media`, owner, point, { key }), 201);
    expect(await json(await send('POST', `${path}/media`, owner, point, { key }), 201)).toEqual(pointSaved);
    expect((await send('POST', `${path}/media`, owner, point)).status).toBe(409);
    const track = { ...photo, route_revision_id: pointSaved.route_revision_id, track_id: route.tracks[0]!.track_id };
    const trackSaved = await json<PhotoSaved>(await send('POST', `${path}/media`, owner, track), 201);
    const changed = await json<RouteTextResult>(await send('PATCH', path, owner, {
      route_revision_id: trackSaved.route_revision_id,
      target: { kind: 'point', id: route.points[0]!.point_id },
      changes: { name: 'Место встречи' },
    }), 200);
    const nextManifest = {
      ...manifest,
      operationId: randomUUID(),
      routes: [{ ...manifest.routes[0]!, route_revision_id: changed.route_revision_id }],
    };
    await geo.prepare(nextManifest);
    await expect(geo.readFeedMedia(manifest)).resolves.toEqual([]);
    await expect(geo.readFeedImage(manifest, pointSaved.media_id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const expected = [
      { id: pointSaved.media_id, source: 'point' },
      { id: trackSaved.media_id, source: 'track' },
    ];
    await expect(geo.readFeedMedia(nextManifest)).resolves.toEqual(expected);
    await expect(geo.readFeedImage(nextManifest, trackSaved.media_id)).resolves.toEqual({
      bytes: originalBytes,
      contentType: 'image/png',
    });
    const suffix = `?route_revision_id=${changed.route_revision_id}`;
    expect((await send('GET', `${path}/media${suffix}`, visitor)).status).toBe(404);
    const list = await json<{ items: { id: string }[] }>(await send('GET', `${path}/media${suffix}`, owner), 200);
    expect(list.items.map(item => item.id)).toEqual(expected.map(item => item.id));
    const original = await send('GET', `${path}/media/${pointSaved.media_id}${suffix}`, owner);
    expect(original.status).toBe(200);
    expect(Buffer.from(await original.arrayBuffer())).toEqual(originalBytes);

    const { route_revision_id: dividedRevision, track_ids: [firstTrack] } = await json<{
      route_revision_id: string;
      track_ids: string[];
    }>(await send('POST', `/tracks/${route.tracks[0]!.track_id}/split`, owner, {
      route_id: route.route_id,
      route_revision_id: changed.route_revision_id,
      split_position: positions[1],
    }), 200);
    const divided = await json<{ items: { id: string; object_id: string }[] }>(
      await send('GET', `${path}/media?route_revision_id=${dividedRevision}`, owner), 200,
    );
    expect(divided.items[1]).toMatchObject({ id: trackSaved.media_id, object_id: firstTrack });
    const restored = await json<Route>(await send('POST', `${path}/restore`, owner, {
      route_revision_id: dividedRevision,
      target_revision_id: pointSaved.route_revision_id,
    }), 200);
    const restoredList = await json<{ items: { id: string }[] }>(
      await send('GET', `${path}/media?route_revision_id=${restored.route_revision_id}`, owner), 200,
    );
    expect(restoredList.items.map(item => item.id)).toEqual([pointSaved.media_id]);
    await expect(geo.readFeedMedia(nextManifest)).resolves.toEqual(expected);
  });

  it('checks POI media membership and rechecks visibility after requesting the original', async () => {
    const geo = server.app.get(GeoPublicationService);
    const draft = await trip(owner);
    const place = await createPoi(owner, 'global');
    const other = await createPoi(owner, 'global');
    const approved = await approve(place);
    await approve(other);
    const route = await json<Route>(await send('PUT', routePath(draft), owner, draftBody([positions[0], positions[3]], ['foot'])), 200);
    expect((await send('PUT', `/trips/${draft.trip_id}/pois/${place.poi_id}`, owner)).status).toBe(204);
    const manifest = {
      operationId: randomUUID(),
      tripId: draft.trip_id,
      routes: [{ day_id: draft.days[0]!.day_id, route_id: route.route_id, route_revision_id: route.route_revision_id }],
      poiIds: [place.poi_id],
    };
    await geo.prepare(manifest);
    const approvedId = randomUUID();
    const unrelatedId = randomUUID();
    await geoPool.query(
      `INSERT INTO geo.poi_media (id,poi_id,object_key,media_type,moderation_status,position)
       VALUES ($1,$2,'test.png','image/png','approved',0),($3,$4,'test.png','image/png','approved',0)`,
      [approvedId, place.poi_id, unrelatedId, other.poi_id],
    );
    await expect(geo.readFeedMedia(manifest)).resolves.toEqual([{ id: approvedId, source: 'poi' }]);
    await expect(geo.readFeedImage(manifest, unrelatedId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const bytes = Buffer.from((await tripCover('png')).data_base64, 'base64');
    let revokeOnRead = false;
    const storage = createServer((_request, response) => {
      const change = revokeOnRead
        ? send('PATCH', `/pois/${place.poi_id}/visibility`, owner, {
            poi_revision_id: approved.poi_revision_id,
            visibility: 'private',
          })
        : Promise.resolve(new Response(null, { status: 200 }));
      void change.then(result => response.writeHead(result.status, { 'Content-Type': 'image/png' }).end(bytes))
        .catch(() => response.writeHead(500).end());
    });
    await new Promise<void>(resolve => storage.listen(0, '127.0.0.1', resolve));
    const address = storage.address();
    if (!address || typeof address === 'string') {
      throw new Error('Missing storage port');
    }
    vi.stubEnv('TROPIO_S3_URL', `http://127.0.0.1:${address.port}`);
    vi.stubEnv('TROPIO_S3_ACCESS_KEY_ID', 'test-key');
    vi.stubEnv('TROPIO_S3_SECRET_ACCESS_KEY', 'test-secret');
    try {
      await expect(geo.readFeedImage(manifest, approvedId)).resolves.toEqual({ bytes, contentType: 'image/png' });
      revokeOnRead = true;
      await expect(geo.readFeedImage(manifest, approvedId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(geo.readFeedMedia(manifest)).resolves.toEqual([]);
    }
    finally {
      vi.unstubAllEnvs();
      await new Promise<void>(resolve => storage.close(() => resolve()));
    }
  });

  it('clips a held crossing at the antimeridian and preserves its original vertices', async () => {
    const geo = server.app.get(GeoPublicationService);
    const draft = await trip(owner);
    const route = await json<Route>(await send('PUT', routePath(draft), owner, draftBody([
      { lon: 178, lat: -2 }, { lon: -178, lat: 2 },
    ], ['foot'])), 200);
    const manifest = {
      operationId: randomUUID(),
      tripId: draft.trip_id,
      routes: [{ day_id: draft.days[0]!.day_id, route_id: route.route_id, route_revision_id: route.route_revision_id }],
      poiIds: [],
    };
    await geo.prepare(manifest);

    const args = [manifest, route.route_id, route.route_revision_id] as const;
    const trackId = route.tracks[0]!.track_id;
    const geometry = await geo.readRouteGeometry(...args, { bbox: [179.8, -1, -179.8, 1], zoom: 16 });
    expect(geometry?.points).toEqual([]);
    expect(geometry?.tracks.map(({ track_id, part }) => [track_id, part])).toEqual([[trackId, 0], [trackId, 1]]);
    expect(geometry?.tracks[0]?.geometry.coordinates.at(-1)).toEqual([180, 0]);
    expect(geometry?.tracks[1]?.geometry.coordinates[0]).toEqual([-180, 0]);
    expect(await geo.readRouteGeometry(...args, { bbox: [-0.2, -1, 0.2, 1], zoom: 16 })).toMatchObject({
      tracks: [],
      points: [],
      next_cursor: null,
    });
    expect((await geo.readRouteScheme(...args))?.tracks[0]?.bounds).toEqual([178, -2, -178, 2]);
    expect((await geo.readRouteTrack(...args, trackId))?.geometry).toEqual(route.tracks[0]!.geometry);
  });

  it('requires a connected route and keeps a moved POI from authorizing its former position', async () => {
    const geo = server.app.get(GeoPublicationService);
    const draft = await trip(owner);
    const day = draft.days[0]!;
    const place = await createPoi(owner, 'global');
    const approved = await approve(place);
    const route = await json<Route>(await send('PUT', routePath(draft), owner, {
      route_revision_id: null,
      points: [{ position: positions[0], poi_id: place.poi_id }],
      tracks: [],
    }), 200);
    const manifest = {
      operationId: randomUUID(),
      tripId: draft.trip_id,
      poiIds: [],
      routes: [{ day_id: day.day_id, route_id: day.route_id, route_revision_id: route.route_revision_id }],
    };
    await expect(geo.prepare(manifest)).rejects.toMatchObject({ code: 'ROUTE_NOT_READY' });
    const ready = await json<Route>(await send('PUT', routePath(draft), owner, {
      route_revision_id: route.route_revision_id,
      points: [{ position: positions[0], poi_id: place.poi_id }, { position: positions[3] }],
      tracks: [{ build_mode: 'straight', transport_mode: 'foot' }],
    }), 200);
    manifest.routes[0]!.route_revision_id = ready.route_revision_id;
    await expect(geo.prepare({ ...manifest, poiIds: [place.poi_id] })).rejects.toMatchObject({ code: 'POI_PUBLICATION_RESTRICTED' });
    await geo.prepare(manifest);
    const moved = await json<Poi>(await send('PATCH', `/pois/${place.poi_id}`, owner, {
      poi_revision_id: approved.poi_revision_id,
      position: positions[1],
    }), 200);
    await approve(moved);
    await expect(geo.read(manifest)).resolves.toBeNull();
    await expect(geo.readSummaries([manifest])).resolves.toEqual([null]);
    await expect(geo.verify(manifest)).rejects.toMatchObject({ code: 'POI_PUBLICATION_RESTRICTED' });
    await expect(geo.prepare({ ...manifest, operationId: randomUUID() })).rejects.toMatchObject({ code: 'POI_PUBLICATION_RESTRICTED' });
  });

  it('pins the entire ordered batch and rejects a stale head without retaining the other days', async () => {
    const geo = server.app.get(GeoPublicationService);
    const draft = await trip(owner);
    const withDay = await json<Trip>(await send('POST', `/trips/${draft.trip_id}/days`, owner, {
      trip_revision_id: draft.trip_revision_id,
    }), 201);
    const secondDay = withDay.days[1]!;
    const bound = await json<Trip>(await send('PUT', `/days/${secondDay.day_id}/route`, owner, {
      trip_revision_id: withDay.trip_revision_id,
    }), 200);
    const routes = [];
    for (const [index, day] of bound.days.entries()) {
      const route = await json<Route>(await send('PUT', `/routes/${day.route_id}`, owner,
        draftBody([positions[index]!, positions[3]], [index ? 'bicycle' : 'foot'])), 200);
      routes.push({ day_id: day.day_id, route_id: day.route_id, route_revision_id: route.route_revision_id });
    }
    const manifest = {
      operationId: randomUUID(),
      tripId: bound.trip_id,
      routes,
      poiIds: [],
    };
    const altered = { ...manifest, routes: routes.map((r, i) => i ? { ...r, route_revision_id: randomUUID() } : r) };
    await expect(geo.prepare(altered)).rejects.toMatchObject({ code: 'ROUTE_REVISION_CONFLICT' });
    const count = async () => (await geoPool.query(
      'SELECT count(*)::int AS n FROM geo.route_geometry_holds WHERE travel_operation_id = $1', [manifest.operationId],
    )).rows[0].n;
    expect(await count()).toBe(0);
    await Promise.all([geo.prepare(manifest), geo.prepare(manifest)]);
    expect(await count()).toBe(2);
    const saved = await geo.read(manifest);
    const total = saved!.days.flatMap(day => day.legs).reduce((sum, leg) => sum + leg.distance_m, 0);
    expect(total).toBeGreaterThan(0);
    expect(saved).toMatchObject({ route_count: 2, total_distance_m: total });
    await expect(geo.readSummaries([manifest])).resolves.toEqual([{ start: positions[0], route_count: 2, total_distance_m: total }]);
    const working = await geo.readOwnedSummaries(owner.id, [{ trip_id: bound.trip_id, archived: false, route_ids: bound.days.map(day => day.route_id) }]);
    expect(working.get(bound.trip_id)).toEqual({ total_distance_m: expect.closeTo(total, 5), trip_type: 'combined' });
    expect(saved?.days.map(day => day.lines[0]!.coordinates[0])).toEqual(positions.slice(0, 2).map(p => [p.lon, p.lat]));
    await expect(geo.verify(manifest)).resolves.toEqual({ start: positions[0], tripType: 'combined' });
    await expect(geo.prepare({ ...manifest, routes: [...routes].reverse() })).rejects.toMatchObject({ code: 'PUBLICATION_PRECONDITION_FAILED' });
    const first = routes[0]!;
    const path = `/routes/${first.route_id}`;
    const current = await json<Route>(await send('GET', path, owner), 200);
    const text = await json<RouteTextResult>(await send('PATCH', path, owner, {
      route_revision_id: first.route_revision_id,
      target: { kind: 'track', id: current.tracks[0]!.track_id },
      changes: { name: 'Новое название' },
    }), 200);
    expect(await geo.read(manifest)).toEqual(saved);
    const republished = {
      ...manifest,
      operationId: randomUUID(),
      routes: [{ ...first, route_revision_id: text.route_revision_id }, ...routes.slice(1)],
    };
    await geo.prepare(republished);
    expect((await geo.read(republished))?.days[0]?.legs[0]?.name).toBe('Новое название');
    await geo.release(republished.operationId, republished.tripId);
    await json(await send('PUT', path, owner, draftBody([positions[1], positions[2]], ['foot'], text.route_revision_id)), 200);
    await geo.prepare(manifest);
    expect(await geo.read(manifest)).toEqual(saved);
    const legacy = { ...manifest, operationId: randomUUID() };
    await geoPool.query('INSERT INTO geo.route_hold_batches (travel_operation_id, trip_id) VALUES ($1, $2)', [legacy.operationId, legacy.tripId]);
    await geoPool.query(`INSERT INTO geo.route_geometry_holds (travel_operation_id, route_id, route_version)
      SELECT $1, route_id, route_version FROM geo.route_geometry_holds WHERE travel_operation_id = $2`, [legacy.operationId, manifest.operationId]);
    expect(await geo.read(legacy)).toEqual(saved);
    await expect(geo.prepare({ ...altered, operationId: legacy.operationId })).rejects.toMatchObject({ code: 'PUBLICATION_PRECONDITION_FAILED' });
    await geo.release(manifest.operationId, manifest.tripId);
    expect(await count()).toBe(0);
    await expect(geo.prepare(manifest)).rejects.toMatchObject({ code: 'PUBLICATION_CANCELLED' });
  });

  it('keeps a release tombstone even when it wins the first prepare race', async () => {
    const geo = server.app.get(GeoPublicationService);
    const draft = await trip(owner);
    const day = draft.days[0]!;
    const route = await json<Route>(await send('PUT', routePath(draft), owner,
      draftBody([positions[1], positions[2]], ['foot'])), 200);
    const manifest = {
      operationId: randomUUID(),
      tripId: draft.trip_id,
      poiIds: [],
      routes: [{ day_id: day.day_id, route_id: day.route_id, route_revision_id: route.route_revision_id }],
    };
    await geo.release(manifest.operationId, manifest.tripId);
    await geo.release(manifest.operationId, manifest.tripId);
    await expect(geo.prepare(manifest)).rejects.toMatchObject({ code: 'PUBLICATION_CANCELLED' });
    const racing = { ...manifest, operationId: randomUUID() };
    const [prepare, release] = await Promise.allSettled([geo.prepare(racing), geo.release(racing.operationId, racing.tripId)]);
    expect(release.status).toBe('fulfilled');
    if (prepare.status === 'rejected') {
      expect(prepare.reason).toMatchObject({ code: 'PUBLICATION_CANCELLED' });
    }
    await expect(geo.verify(racing)).rejects.toMatchObject({ code: 'PUBLICATION_CANCELLED' });
    await expect(geo.prepare(racing)).rejects.toMatchObject({ code: 'PUBLICATION_CANCELLED' });
  });
});
