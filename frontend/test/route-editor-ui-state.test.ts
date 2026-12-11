import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import { useRouteEditor } from '../src/features/edit-route';
import type {
  ReadableRouteDraft,
  RouteTrackPreview,
} from '../src/shared/api';

vi.mock('@fsd/shared/api', () => import('../src/shared/api'));

const first = { lon: 84.95, lat: 56.48 };
const last = { lon: 84.96, lat: 56.49 };
const next = { lon: 84.97, lat: 56.50 };
const routeId = 'b79178cb-280c-48df-99fc-ecc0647ae408';
const oldRevision = '555c0433-dd9f-4a90-b03d-93e42278da76';
const newRevision = 'b55650d6-dd81-4912-9d5e-978cbe628836';
const newerRevision = '4dc570fa-7245-4d2b-89f3-067768b5d6d5';
const startId = 'a46820ac-82f4-46c2-b2bc-4720b2d9869d';
const endId = 'f5646e29-7391-44f9-b87d-6b1ed75cb8bf';
const trackId = 'fec1ef98-671f-407c-b9da-a3d9d92118d6';

function route(revision: string, name?: string): ReadableRouteDraft {
  return {
    availability: 'available',
    route_id: routeId,
    route_revision_id: revision,
    trip_type: 'foot',
    points: [
      { point_id: startId, position: first, name },
      { point_id: endId, position: last },
    ],
    tracks: [{
      track_id: trackId,
      start_point_id: startId,
      end_point_id: endId,
      transport_mode: 'foot',
      build_mode: 'straight',
      status: 'ready',
      geometry: { type: 'LineString', coordinates: [[first.lon, first.lat], [last.lon, last.lat]] },
      distance_m: 1256,
      ascent_m: null,
      descent_m: null,
      min_elevation_m: null,
      max_elevation_m: null,
    }],
  };
}

function editor() {
  return useRouteEditor(() => routeId, () => 'csrf');
}

it('retries a day elevation calculation with the same key and undoes the saved profile', async () => {
  const before = route(oldRevision);
  const updated = route(newRevision);
  updated.tracks[0]!.elevation_profile = {
    ascent_m: null,
    descent_m: null,
    min_elevation_m: 100,
    max_elevation_m: 110,
    profile: [
      { distance_m: 0, elevation_m: 100 },
      { distance_m: 610, elevation_m: null },
      { distance_m: 1256, elevation_m: 110 },
    ],
    source: 'copernicus-dem-glo-30-public',
    version: 'pilot',
    covered_distance_m: 0,
    vertical_datum: 'EGM2008',
    method: 'test',
  };
  const fetch = vi.fn()
    .mockRejectedValueOnce(new TypeError('Network unavailable'))
    .mockResolvedValueOnce(Response.json(updated))
    .mockResolvedValueOnce(Response.json(route(newerRevision)));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(before);
  const accepted = vi.fn();

  await model.recalculateElevation(oldRevision, accepted);
  expect(model.changed.value).toBe(true);
  expect(accepted).not.toHaveBeenCalled();
  await model.retry();

  const [[url, firstRequest], [, secondRequest]] = fetch.mock.calls;
  expect(url).toBe(`/api/v1/routes/${routeId}/recalculate-elevation`);
  expect(firstRequest.method).toBe('POST');
  expect(JSON.parse(firstRequest.body)).toEqual({ route_revision_id: oldRevision });
  expect(firstRequest.headers.get('idempotency-key')).toBe(secondRequest.headers.get('idempotency-key'));
  expect(accepted).toHaveBeenCalledWith(updated);
  expect(model.confirmedRoute.value).toEqual(updated);
  await model.undo();
  expect(JSON.parse(fetch.mock.calls[2]![1].body).target_revision_id).toBe(oldRevision);
  expect(model.confirmedRoute.value?.tracks[0]?.elevation_profile).toBeUndefined();
});

it('accepts a day elevation result without changes while preserving the previous history', async () => {
  const original = route(oldRevision);
  const before = route(newRevision);
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(before));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(original);
  model.acceptImportedRoute(before);
  const accepted = vi.fn();

  await model.recalculateElevation(newRevision, accepted);
  expect(accepted).toHaveBeenCalledWith(before);
  expect(model.changed.value).toBe(false);
  expect(model.canUndo.value).toBe(true);
  fetch.mockResolvedValueOnce(Response.json(route(newerRevision)));
  await model.undo();
  expect(JSON.parse(fetch.mock.calls[1]![1].body).target_revision_id).toBe(oldRevision);
});

it('ignores a saved day elevation result after resetting the route', async () => {
  const result = Promise.withResolvers<Response>();
  const fetch = vi.fn().mockReturnValueOnce(result.promise);
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision));
  const accepted = vi.fn();
  const calculating = model.recalculateElevation(oldRevision, accepted);

  model.resetRoute();
  const current = { ...route(newerRevision), route_id: 'fa075fee-f940-4af4-9084-f9c0596ed207' };
  model.resetDraft(current);
  result.resolve(Response.json(route(newRevision)));
  await calculating;

  expect(model.confirmedRoute.value).toEqual(current);
  expect(accepted).not.toHaveBeenCalled();
});

it('applies deletion and connection as revisions and undoes both changes', async () => {
  const before = route(oldRevision);
  const gap = {
    ...before,
    route_revision_id: newRevision,
    tracks: [],
    trip_type: null,
  };
  const connected = route(newerRevision);
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json(gap))
    .mockResolvedValueOnce(Response.json(connected))
    .mockResolvedValueOnce(Response.json({ ...gap, route_revision_id: '28bed010-972b-4533-9b1d-9e249d93d39b' }))
    .mockResolvedValueOnce(Response.json({ ...before, route_revision_id: '2076bce0-05cb-4953-9154-fb1420c61722' }));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(before);
  model.select({ type: 'track', id: trackId });
  await model.deleteTrack(trackId, newRevision);
  expect(fetch).not.toHaveBeenCalled();
  await model.deleteTrack(trackId, oldRevision);
  expect(model.editing.value).toBe(false);
  expect(model.selection.value).toBeNull();
  expect(model.hasGaps.value).toBe(true);
  await model.connectGap(startId, endId, 'straight', 'foot');
  expect(model.hasGaps.value).toBe(false);
  await model.undo();
  expect(model.hasGaps.value).toBe(true);
  await model.undo();
  expect(model.hasGaps.value).toBe(false);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `/api/v1/routes/${routeId}/delete-track`,
    `/api/v1/routes/${routeId}/connect-gap`,
    `/api/v1/routes/${routeId}/restore`,
    `/api/v1/routes/${routeId}/restore`,
  ]);
  const restoreBodies = fetch.mock.calls.slice(2).map(([, request]) => JSON.parse(request.body));
  expect(restoreBodies.map(body => body.target_revision_id)).toEqual([newRevision, oldRevision]);
});

it('ends a track deletion retry on terminal failure without replacing the draft', async () => {
  const fetch = vi.fn()
    .mockRejectedValueOnce(new TypeError('Network unavailable'))
    .mockResolvedValueOnce(Response.json({ code: 'NOT_FOUND' }, { status: 404 }));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision));
  await model.deleteTrack(trackId, oldRevision);
  expect(model.changed.value).toBe(true);
  await model.retry();
  await model.retry();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0]?.[1].headers.get('idempotency-key')).toBe(fetch.mock.calls[1]?.[1].headers.get('idempotency-key'));
  expect(fetch.mock.calls[0]?.[1].body).toBe(fetch.mock.calls[1]?.[1].body);
  expect(model.changed.value).toBe(false);
  expect(model.confirmedRoute.value?.route_revision_id).toBe(oldRevision);
});

it('recalculates the actual linked section when moving a point after a gap', async () => {
  const finishId = '2076bce0-05cb-4953-9154-fb1420c61722';
  const reference = route(oldRevision);
  const before = {
    ...reference,
    points: [...reference.points, { point_id: finishId, position: next }],
    tracks: [{
      ...reference.tracks[0]!,
      start_point_id: endId,
      end_point_id: finishId,
      build_mode: 'automatic' as const,
    }],
  };
  const moved = { lon: 84.965, lat: 56.495 };
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json(routingPreview(moved, moved, next, next)))
    .mockResolvedValueOnce(Response.json({ ...before, route_revision_id: newRevision }));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(before);
  await model.move(endId, moved);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/routing/calculate',
    `/api/v1/routes/${routeId}`,
  ]);
  expect(JSON.parse(fetch.mock.calls[0]?.[1].body)).toMatchObject({ from: moved, to: next });
  expect(JSON.parse(fetch.mock.calls[1]?.[1].body)).toMatchObject({
    allow_gaps: true,
    tracks: [{ start_point_index: 1, track_id: trackId }],
  });
});

it('ends a reorder retry after a terminal denial without replacing the route', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ code: 'DEPENDENCY_UNAVAILABLE' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ code: 'NOT_FOUND' }, { status: 404 }));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  const rejected = vi.fn();
  model.resetDraft(route(oldRevision));

  await model.reorderPoints({
    route_revision_id: oldRevision,
    point_ids: [endId, startId],
    connections: [{
      start_point_id: endId,
      end_point_id: startId,
      build_mode: 'straight',
      transport_mode: 'foot',
    }],
  }, rejected);
  expect(model.changed.value).toBe(true);
  await model.retry();
  expect(model.changed.value).toBe(false);
  expect(rejected).toHaveBeenCalledOnce();
  await model.retry();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `/api/v1/routes/${routeId}/reorder`,
    `/api/v1/routes/${routeId}/reorder`,
  ]);
  expect(model.confirmedRoute.value?.route_revision_id).toBe(oldRevision);
});

it('ends an undo retry after a terminal denial while preserving the previous revision in history', async () => {
  const deleted = { ...route(newRevision), tracks: [] };
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json(deleted))
    .mockResolvedValueOnce(Response.json({ code: 'DEPENDENCY_UNAVAILABLE' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ code: 'NOT_FOUND' }, { status: 404 }));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision));

  await model.deleteTrack(trackId, oldRevision);
  await model.undo();
  expect(model.changed.value).toBe(true);
  await model.retry();
  expect(model.changed.value).toBe(false);
  expect(model.canUndo.value).toBe(true);
  await model.retry();
  expect(fetch.mock.calls.slice(1).map(([url]) => url)).toEqual([
    `/api/v1/routes/${routeId}/restore`,
    `/api/v1/routes/${routeId}/restore`,
  ]);
  expect(model.confirmedRoute.value?.route_revision_id).toBe(newRevision);
});

function pointConfirmation(revision: string, name: string, id = routeId) {
  return {
    route_id: id,
    route_revision_id: revision,
    target: { kind: 'point', id: startId },
    changes: { name },
  };
}

function changeStart(model: ReturnType<typeof editor>) {
  return model.updatePoint({
    id: startId,
    position: first,
    name: 'Мои правки',
    description: '',
  });
}

function routingPreview(
  requestedFrom: typeof first,
  from: typeof first,
  requestedTo: typeof first,
  to: typeof first,
): RouteTrackPreview {
  const geometry: RouteTrackPreview['geometry'] = [[from.lon, from.lat], [to.lon, to.lat]];
  return {
    status: 'available',
    from: { requested: requestedFrom, snapped: from, distance_m: requestedFrom === from ? 0 : 8 },
    to: { requested: requestedTo, snapped: to, distance_m: requestedTo === to ? 0 : 8 },
    geometry,
    distance_m: 1256,
    duration_s: 150,
    provider: 'valhalla',
    graph_version: 'pilot',
    alternatives: [{
      build_mode: 'straight',
      transport_mode: 'car',
      geometry: [[requestedFrom.lon, requestedFrom.lat], [requestedTo.lon, requestedTo.lat]],
      distance_m: 1000,
      duration_s: null,
      warning: 'unverified_passability',
    }],
  };
}

afterEach(() => vi.unstubAllGlobals());

it('marks the first track saved only after the server confirms it', async () => {
  const response = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValue(response.promise);
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.buildMode.value = 'straight';
  model.transportMode.value = 'foot';

  await model.add(first);
  expect(model.draft.value.points).toHaveLength(1);
  expect(fetch).not.toHaveBeenCalled();
  expect(model.status.value).toBe('idle');

  const saving = model.add(last);
  expect(model.status.value).toBe('saving');
  expect(model.changed.value).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]?.[0]).toBe(`/api/v1/routes/${routeId}`);
  expect(fetch.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({
    route_revision_id: null,
    points: [{ position: first }, { position: last }],
    tracks: [{ build_mode: 'straight', transport_mode: 'foot' }],
  }));

  response.resolve(Response.json(route(newRevision)));
  await saving;
  expect(model.status.value).toBe('saved');
  expect(model.changed.value).toBe(false);
  expect(model.draft.value.points.map(point => point.point_id)).toEqual([startId, endId]);
});

it('retries the read after a confirmed merge without resending the operation and restores both tracks with undo', async () => {
  const middleId = 'c89516ec-a103-4604-b0c0-7cab17685576';
  const leftId = '4a42c82b-37b4-4805-9d0d-b5cf13d9028d';
  const rightId = 'ae29801a-1e4f-4e1b-889e-c267ee22bcde';
  const initial = route(oldRevision);
  const middle = { lon: 84.955, lat: 56.489 };
  const [start, end] = initial.points;
  const track = initial.tracks[0]!;
  const shape = [[first.lon, first.lat], [middle.lon, middle.lat], [last.lon, last.lat]] as [number, number][];
  const separated: ReadableRouteDraft = {
    ...initial,
    points: [start!, { position: middle, point_id: middleId }, end!],
    tracks: [
      {
        ...track,
        track_id: leftId,
        end_point_id: middleId,
        geometry: { type: 'LineString', coordinates: shape.slice(0, 2) },
      },
      {
        ...track,
        track_id: rightId,
        start_point_id: middleId,
        geometry: { type: 'LineString', coordinates: shape.slice(1) },
      },
    ],
  };
  const merged: ReadableRouteDraft = {
    ...initial,
    route_revision_id: newRevision,
    tracks: [{ ...track, geometry_preserved: true, geometry: { type: 'LineString', coordinates: shape } }],
  };
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ route_id: routeId, route_revision_id: newRevision, track_id: trackId }))
    .mockResolvedValueOnce(Response.json({ code: 'DEPENDENCY_UNAVAILABLE' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json(merged))
    .mockResolvedValueOnce(Response.json({ ...separated, route_revision_id: newerRevision }));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(separated);

  await model.mergeTracks({
    route_revision_id: oldRevision,
    point_id: middleId,
    build_mode: 'straight',
    transport_mode: 'foot',
    media_ids: [],
  });
  expect(model.status.value).toBe('error');
  expect(model.draft.value.tracks.map(item => item.track_id)).toEqual([leftId, rightId]);

  await model.retry();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `/api/v1/routes/${routeId}/merge`,
    `/api/v1/routes/${routeId}`,
    `/api/v1/routes/${routeId}`,
  ]);
  expect(model.selection.value).toEqual({ type: 'track', id: trackId });
  expect(model.draft.value.tracks[0]?.coordinates).toEqual(shape);
  expect(model.canUndo.value).toBe(true);

  await model.undo();
  expect(fetch.mock.calls.at(-1)?.[0]).toBe(`/api/v1/routes/${routeId}/restore`);
  expect(fetch.mock.calls.at(-1)?.[1]?.body).toBe(JSON.stringify({ route_revision_id: newRevision, target_revision_id: oldRevision }));
  expect(model.draft.value.tracks.map(item => item.track_id)).toEqual([leftId, rightId]);
  expect(model.canRedo.value).toBe(true);
});

it('sends an explicit geometry rebuild with the unchanged settings of a merged straight track', async () => {
  const saved = route(oldRevision);
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(route(newRevision)));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft({
    ...saved,
    tracks: saved.tracks.map(track => ({ ...track, geometry_preserved: true })),
  });

  await model.changeTrack({
    id: trackId,
    build_mode: 'straight',
    transport_mode: 'foot',
    rebuildPreservedGeometry: true,
  });

  expect(fetch.mock.calls.map(([url]) => url)).toEqual([`/api/v1/routes/${routeId}`]);
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)).tracks).toEqual([{
    track_id: trackId,
    build_mode: 'straight',
    transport_mode: 'foot',
    rebuild_preserved_geometry: true,
  }]);
  expect(model.draft.value.tracks[0]?.geometry_preserved).toBeUndefined();
  expect(model.canUndo.value).toBe(true);
});

it('saves new settings for a preserved line without routing it', async () => {
  const saved = route(oldRevision);
  const coordinates: [number, number][] = [[first.lon, first.lat], [84.959, 56.489], [last.lon, last.lat]];
  const tracks = saved.tracks.map(track => ({ ...track, geometry_preserved: true, geometry: { ...track.geometry, coordinates } }));
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({
    ...saved,
    route_revision_id: newRevision,
    tracks: tracks.map(track => ({ ...track, build_mode: 'automatic', transport_mode: 'car' })),
  }));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft({ ...saved, tracks });

  await model.changeTrack({ id: trackId, build_mode: 'automatic', transport_mode: 'car' });

  expect(fetch.mock.calls.map(([url]) => url)).toEqual([`/api/v1/routes/${routeId}`]);
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)).tracks).toEqual([{
    track_id: trackId,
    build_mode: 'automatic',
    transport_mode: 'car',
  }]);
  expect(model.draft.value.tracks[0]).toMatchObject({ geometry_preserved: true, coordinates });
  expect(model.canUndo.value).toBe(true);
});

it('splits a newly drawn track once its first save supplies the server id and revision', async () => {
  const response = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockReturnValueOnce(response.promise)
    .mockResolvedValueOnce(Response.json({ route_revision_id: newerRevision, track_ids: [trackId] }))
    .mockResolvedValueOnce(Response.json(route(newerRevision)));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.buildMode.value = 'straight';
  model.setMode('draw');
  await model.add(first);
  const saving = model.add(last);
  const temporaryId = model.draft.value.tracks[0]!.track_id;
  const position = { lon: 84.955, lat: 56.485 };

  model.requestMapSplit(temporaryId, position);
  model.requestMapSplit(temporaryId, position);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(model.pendingSplitTrackIds.value.has(temporaryId)).toBe(true);

  response.resolve(Response.json(route(newRevision)));
  await saving;

  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch.mock.calls[1]?.[0]).toBe(`/api/v1/tracks/${trackId}/split`);
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
    route_id: routeId,
    route_revision_id: newRevision,
    split_position: position,
  });
  expect(model.pendingSplitTrackIds.value.size).toBe(0);
});

it('drops queued division when the user leaves building before the new track is saved', async () => {
  const response = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValueOnce(response.promise);
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.buildMode.value = 'straight';
  model.setMode('draw');
  await model.add(first);
  const saving = model.add(last);
  model.requestMapSplit(model.draft.value.tracks[0]!.track_id, { lon: 84.955, lat: 56.485 });
  model.setMode('view');

  response.resolve(Response.json(route(newRevision)));
  await saving;

  expect(fetch).toHaveBeenCalledTimes(1);
  expect(model.status.value).toBe('saved');
});

it('clears queued division when the first save fails', async () => {
  const response = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockReturnValueOnce(response.promise)
    .mockResolvedValueOnce(Response.json(route(newRevision)));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.buildMode.value = 'straight';
  model.setMode('draw');
  await model.add(first);
  const saving = model.add(last);
  model.requestMapSplit(model.draft.value.tracks[0]!.track_id, { lon: 84.955, lat: 56.485 });
  response.resolve(Response.json({ code: 'DEPENDENCY_UNAVAILABLE' }, { status: 503 }));
  await saving;

  expect(model.status.value).toBe('error');
  expect(model.pendingSplitTrackIds.value.size).toBe(0);
  await model.retry();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(model.status.value).toBe('saved');
});

it('accepts a fresh split gesture while retrying the new track save', async () => {
  const response = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'DEPENDENCY_UNAVAILABLE' }, { status: 503 }))
    .mockReturnValueOnce(response.promise)
    .mockResolvedValueOnce(Response.json({ route_revision_id: newerRevision, track_ids: [trackId] }))
    .mockResolvedValueOnce(Response.json(route(newerRevision)));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.buildMode.value = 'straight';
  model.setMode('draw');
  await model.add(first);
  await model.add(last);
  const retrying = model.retry();
  const temporaryId = model.draft.value.tracks[0]!.track_id;
  expect(model.pendingSplitTrackIds.value.has(temporaryId)).toBe(true);
  model.requestMapSplit(temporaryId, { lon: 84.955, lat: 56.485 });

  response.resolve(Response.json(route(newRevision)));
  await retrying;
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    `/api/v1/routes/${routeId}`,
    `/api/v1/routes/${routeId}`,
    `/api/v1/tracks/${trackId}/split`,
    `/api/v1/routes/${routeId}`,
  ]);
});

it('keeps an automatic build retryable after a routing outage without saving a straight track', async () => {
  const confirmed = route(newRevision);
  confirmed.tracks[0]!.build_mode = 'automatic';
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'DEPENDENCY_UNAVAILABLE' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json(routingPreview(first, first, last, last)))
    .mockResolvedValueOnce(Response.json(confirmed));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.setMode('draw');
  await model.add(first);
  await model.add(last);

  expect(fetch.mock.calls.map(([path]) => path)).toEqual(['/api/v1/routing/calculate']);
  expect(model.issue.value).toBe('Не удалось построить трек по дорогам и тропам. Повтори расчёт.');
  expect(model.confirmedRoute.value).toBeNull();
  expect(model.draft.value.tracks[0]?.build_mode).toBe('automatic');

  await model.retry();

  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    '/api/v1/routing/calculate',
    '/api/v1/routing/calculate',
    `/api/v1/routes/${routeId}`,
  ]);
  expect(model.draft.value.tracks[0]?.build_mode).toBe('automatic');
  expect(model.status.value).toBe('saved');
});

it('rolls back a rejected route build and lets the user continue from the last saved point', async () => {
  const replacement = { lon: 84.965, lat: 56.495 };
  const savedAgain = route(newerRevision, 'Мои правки');
  savedAgain.points.push({ point_id: 'c480ae04-2aca-4f90-b2d0-99970038d454', position: replacement });
  savedAgain.tracks.push({
    ...savedAgain.tracks[0]!,
    track_id: 'd2e1008f-de87-4cdd-9990-cec6c2658203',
    start_point_id: endId,
    end_point_id: savedAgain.points[2]!.point_id,
    geometry: { type: 'LineString', coordinates: [[last.lon, last.lat], [replacement.lon, replacement.lat]] },
  });
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(pointConfirmation(newRevision, 'Мои правки')))
    .mockResolvedValueOnce(Response.json(routingPreview(last, last, next, next)))
    .mockResolvedValueOnce(Response.json({ code: 'ROUTE_BUILD_UNAVAILABLE' }, { status: 422 }))
    .mockResolvedValueOnce(Response.json(savedAgain));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision));
  await changeStart(model);
  model.setMode('draw');

  await model.add(next);

  expect(model.issue.value).toContain('по выбранной сети');
  expect(model.status.value).toBe('saved');
  expect(model.changed.value).toBe(false);
  expect(model.canUndo.value).toBe(true);
  expect(model.canEdit.value).toBe(true);
  expect(model.mode.value).toBe('draw');
  expect(model.draft.value.points.map(point => point.position)).toEqual([first, last]);
  expect(model.draft.value.tracks.map(track => track.track_id)).toEqual([trackId]);

  model.buildMode.value = 'straight';
  await model.add(replacement);

  expect(fetch).toHaveBeenCalledTimes(4);
  expect(JSON.parse(String(fetch.mock.calls[3]?.[1]?.body))).toMatchObject({
    route_revision_id: newRevision,
    points: [{ position: first }, { position: last }, { position: replacement }],
  });
  expect(model.issue.value).toBeNull();
  expect(model.draft.value.points).toHaveLength(3);
});

it('preserves the first local point when saving the first track is rejected', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'INVALID_ROUTE_TOPOLOGY' }, { status: 422 }));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.setMode('draw');
  model.buildMode.value = 'straight';
  await model.add(first);
  await model.add(last);

  expect(model.status.value).toBe('idle');
  expect(model.changed.value).toBe(true);
  expect(model.canEdit.value).toBe(true);
  expect(model.draft.value.points.map(point => point.position)).toEqual([first]);
  expect(model.draft.value.tracks).toHaveLength(0);
  expect(model.issue.value).toContain('координаты точек');
});

it('exits the temporary split mode after the server rejects the split position', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'INVALID_SPLIT_POSITION' }, { status: 422 }));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision));
  model.select({ type: 'track', id: trackId }, false);
  model.setMode('split');

  await model.split(trackId, first);

  expect(model.mode.value).toBe('view');
  expect(model.status.value).toBe('saved');
  expect(model.changed.value).toBe(false);
  expect(model.issue.value).toContain('не меньше метра');
  expect(model.draft.value.tracks.map(track => track.track_id)).toEqual([trackId]);
  model.select({ type: 'point', id: startId });
  expect(model.editing.value).toBe(true);
});

it('rebuilds the adjacent tracks of a moved point using each track’s stored settings', async () => {
  const before = route(oldRevision);
  const moved = { lon: 84.955, lat: 56.486 };
  const finalId = 'c480ae04-2aca-4f90-b2d0-99970038d454';
  const outgoingId = 'd2e1008f-de87-4cdd-9990-cec6c2658203';
  const incoming = before.tracks[0]!;
  incoming.build_mode = 'automatic';
  incoming.transport_mode = 'bicycle';
  before.points.push({ point_id: finalId, position: next });
  before.tracks.push({
    ...incoming,
    track_id: outgoingId,
    start_point_id: endId,
    end_point_id: finalId,
    build_mode: 'straight',
    transport_mode: 'foot',
    geometry: { type: 'LineString', coordinates: [[last.lon, last.lat], [next.lon, next.lat]] },
  });
  const after = structuredClone(before);
  after.route_revision_id = newRevision;
  after.points[1]!.position = moved;
  after.tracks[0]!.geometry.coordinates[1] = [moved.lon, moved.lat];
  after.tracks[1]!.geometry.coordinates[0] = [moved.lon, moved.lat];
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(routingPreview(first, first, moved, moved)))
    .mockResolvedValueOnce(Response.json(after));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(before);
  model.buildMode.value = 'straight';
  model.transportMode.value = 'car';

  await model.move(endId, moved);

  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    '/api/v1/routing/calculate',
    `/api/v1/routes/${routeId}`,
  ]);
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
    from: first,
    to: moved,
    build_mode: 'automatic',
    transport_mode: 'bicycle',
  });
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toMatchObject({
    route_revision_id: oldRevision,
    points: [{ point_id: startId }, { point_id: endId, position: moved }, { point_id: finalId }],
    tracks: [
      { track_id: trackId, build_mode: 'automatic', transport_mode: 'bicycle' },
      { track_id: outgoingId, build_mode: 'straight', transport_mode: 'foot' },
    ],
  });
  expect(model.canUndo.value).toBe(true);
  expect(model.draft.value.points[1]?.position).toEqual(moved);
});

it('keeps the position of a point linked to a POI when a map move is requested', async () => {
  const before = route(oldRevision);
  before.points[0]!.poi_id = 'eac99812-5f30-4c7f-a2f7-f20a8f210069';
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(before);

  await model.move(startId, next);

  expect(model.draft.value.points[0]).toMatchObject(before.points[0]!);
  expect(model.changed.value).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
});

it('ends position picking for an unchanged or first local point without sending a save', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  await model.add(first);
  const id = model.draft.value.points[0]!.point_id;
  model.select({ type: 'point', id }, false);
  model.setMode('move');

  await model.move(id, first);

  expect(model.mode.value).toBe('view');
  expect(model.draft.value.points[0]?.position).toEqual(first);
  model.setMode('move');

  await model.move(id, next);

  expect(model.mode.value).toBe('view');
  expect(model.draft.value.points[0]?.position).toEqual(next);
  expect(model.changed.value).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});

it('offers explicit alternatives for a moved automatic track but cannot save it without a route', async () => {
  const before = route(oldRevision);
  before.tracks[0]!.build_mode = 'automatic';
  const unavailable: RouteTrackPreview = {
    ...routingPreview(first, first, next, next),
    status: 'unavailable',
    reason: 'no_edge',
    geometry: null,
  };
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(unavailable));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(before);
  model.select({ type: 'point', id: endId }, false);
  model.setMode('move');

  await model.move(endId, next);

  expect(model.preview.value).toMatchObject({ reason: 'no_edge', canKeepUnbuilt: false, alternatives: [{ build_mode: 'straight' }] });
  await model.acceptPreview();
  expect(fetch).toHaveBeenCalledTimes(1);
  model.cancelPreview();
  expect(model.draft.value.points[1]?.position).toEqual(last);
  expect(model.draft.value.tracks[0]?.build_mode).toBe('automatic');
  expect(model.mode.value).toBe('view');
  expect(model.canEdit.value).toBe(true);
});

it('saves on the selected automatic mode when a previously confirmed endpoint is unchanged', async () => {
  const original = { lon: last.lon - 0.0001, lat: last.lat };
  const before = route(oldRevision);
  before.points[1] = {
    point_id: endId,
    position: last,
    requested_position: original,
    snapped_position: last,
  };
  const previousTrack = { ...before.tracks[0]!, build_mode: 'automatic' } as const;
  before.tracks = [previousTrack];
  const nextPointId = '8a14fad5-49d1-4605-af45-8fce2e84e6e0';
  const after: ReadableRouteDraft = {
    ...before,
    route_revision_id: newRevision,
    trip_type: 'combined',
    points: [...before.points, { point_id: nextPointId, position: next }],
    tracks: [previousTrack, {
      ...previousTrack,
      track_id: 'f93751af-e16b-4b03-bc98-7c979ea38520',
      start_point_id: endId,
      end_point_id: nextPointId,
      transport_mode: 'car',
      geometry: { type: 'LineString', coordinates: [[last.lon, last.lat], [next.lon, next.lat]] },
    }],
  };
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(routingPreview(original, last, next, next)))
    .mockResolvedValueOnce(Response.json(after));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(before);

  await model.add(next);

  expect(model.preview.value).toBeNull();
  expect(model.buildMode.value).toBe('automatic');
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({
    from: original,
    to: next,
    build_mode: 'automatic',
    transport_mode: 'car',
  }));
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toMatchObject({
    route_revision_id: oldRevision,
    tracks: [{ track_id: trackId, build_mode: 'automatic', transport_mode: 'foot' }, {
      build_mode: 'automatic',
      transport_mode: 'car',
      confirm_snap: { from: last, to: next, graph_version: 'pilot' },
    }],
  });
  expect(model.status.value).toBe('saved');
  expect(model.draft.value.points[1]).toMatchObject({ position: last, requested_position: original });
  expect(model.draft.value.tracks).toHaveLength(2);
});

it.each(['shifted', 'unavailable'])('asks for a decision when a new automatic route is %s', async (condition) => {
  const proposal = routingPreview(first, first, last, { lon: last.lon - 0.0001, lat: last.lat });
  const result = condition === 'shifted'
    ? proposal
    : {
        ...proposal,
        status: 'unavailable',
        geometry: null,
        reason: 'no_edge',
      };
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(result));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  await model.add(first);
  await model.add(last);

  expect(model.preview.value?.status).toBe(result.status);
  expect(model.preview.value?.alternatives).toHaveLength(1);
  expect(model.draft.value.points[1]?.position).toEqual(last);
  expect(fetch).toHaveBeenCalledOnce();
  model.cancelPreview();
  expect(model.draft.value.points.map(point => point.position)).toEqual([first]);
});

it('clears a saved route in a new revision and keeps undo and redo available', async () => {
  const cleared = {
    ...route(newRevision),
    points: [],
    tracks: [],
    trip_type: null,
  };
  const restored = route(newerRevision);
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(cleared))
    .mockResolvedValueOnce(Response.json(restored))
    .mockResolvedValueOnce(Response.json(cleared));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision));
  model.select({ type: 'track', id: trackId });

  await model.clearRoute();
  expect(fetch.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({
    route_revision_id: oldRevision,
    points: [],
    tracks: [],
  }));
  expect(model.draft.value.points).toHaveLength(0);
  expect(model.draft.value.tracks).toHaveLength(0);
  expect(model.selection.value).toBeNull();
  expect(model.editing.value).toBe(false);
  expect(model.canUndo.value).toBe(true);

  await model.undo();
  expect(fetch.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({
    route_revision_id: newRevision,
    target_revision_id: oldRevision,
  }));
  expect(model.draft.value.tracks).toHaveLength(1);
  expect(model.canRedo.value).toBe(true);

  await model.redo();
  expect(fetch.mock.calls[2]?.[1]?.body).toBe(JSON.stringify({
    route_revision_id: newerRevision,
    target_revision_id: newRevision,
  }));
  expect(model.draft.value.tracks).toHaveLength(0);
});

it('clears a single unsaved point without sending a command or leaving pending changes', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  await model.add(first);
  expect(model.changed.value).toBe(true);

  await model.clearRoute();

  expect(fetch).not.toHaveBeenCalled();
  expect(model.status.value).toBe('idle');
  expect(model.changed.value).toBe(false);
  expect(model.draft.value.points).toHaveLength(0);
});

it('lets the timeline focus a selection without opening details', () => {
  const model = editor();
  model.resetDraft(route(oldRevision));
  const item = { type: 'point', id: startId } as const;
  model.select(item, false);
  expect(model.selection.value).toEqual(item);
  expect(model.editing.value).toBe(false);
  model.select(item);
  expect(model.editing.value).toBe(true);
});

it('keeps the form open and uses the new revision after a photo upload is retried', async () => {
  const receipt = { route_id: routeId, route_revision_id: newRevision, media_id: endId };
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'DEPENDENCY_UNAVAILABLE' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json(receipt, { status: 201 }))
    .mockResolvedValueOnce(Response.json(pointConfirmation(newerRevision, 'Мои правки')));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision, 'Начало'));
  model.select({ type: 'point', id: startId });
  expect(model.photoSource.value).toEqual({ routeId, revisionId: oldRevision });

  const photo = { content_type: 'image/png', data_base64: 'AQ==' } as const;
  await model.addPhoto(photo);
  expect(model.canRetryPhoto.value).toBe(true);
  expect(model.editing.value).toBe(true);

  await model.retry();
  const [path, first] = fetch.mock.calls[0]!;
  const [, second] = fetch.mock.calls[1]!;
  expect(path).toBe(`/api/v1/routes/${routeId}/media`);
  expect(second?.method).toBe('POST');
  expect(second?.body).toBe(JSON.stringify({ ...photo, point_id: startId, route_revision_id: oldRevision }));
  const key = new Headers(first?.headers).get('idempotency-key');
  expect(key).toBeTruthy();
  expect(new Headers(second?.headers).get('idempotency-key')).toBe(key);
  expect(model.photoSource.value).toEqual({ routeId, revisionId: newRevision });
  expect(model.editing.value).toBe(true);
  expect(model.canRetryPhoto.value).toBe(false);
  expect(model.canUndo.value).toBe(true);

  await changeStart(model);
  expect(JSON.parse(String(fetch.mock.calls[2]?.[1]?.body))).toMatchObject({ route_revision_id: newRevision });
});

it('keeps photo uploads unavailable while a route object has only a local id', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  await model.add(first);
  model.select({ type: 'point', id: model.draft.value.points[0]!.point_id });
  expect(model.photoSource.value).toBeUndefined();
  expect(model.canAddPhoto.value).toBe(false);
  await model.addPhoto({ content_type: 'image/webp', data_base64: 'AQ==' });
  expect(fetch).not.toHaveBeenCalled();
});

it('saves only edited point fields and uses the confirmed revision for undo', async () => {
  const before = route(oldRevision, 'Начало');
  before.points[0]!.description = 'Старое описание';
  const response = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockReturnValueOnce(response.promise)
    .mockResolvedValueOnce(Response.json({ ...before, route_revision_id: newerRevision }));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(before);

  const saving = model.updatePoint({
    id: startId,
    position: first,
    name: 'Начало',
    description: ' ',
  });
  expect(model.status.value).toBe('saving');
  expect(model.canUndo.value).toBe(false);
  expect(fetch.mock.calls[0]?.[1]?.method).toBe('PATCH');
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
    route_revision_id: oldRevision,
    target: { kind: 'point', id: startId },
    changes: { description: ' ' },
  });

  response.resolve(Response.json({
    route_id: routeId,
    route_revision_id: newRevision,
    target: { kind: 'point', id: startId },
    changes: { description: null },
  }));
  await saving;
  expect(fetch).toHaveBeenCalledOnce();
  expect(model.status.value).toBe('saved');
  expect(model.draft.value.points[0]).toEqual({ point_id: startId, position: first, name: 'Начало' });
  expect(model.draft.value.tracks[0]?.distance_m).toBe(1256);
  expect(model.canUndo.value).toBe(true);

  await model.undo();
  expect(fetch.mock.calls[1]?.[0]).toBe(`/api/v1/routes/${routeId}/restore`);
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
    route_revision_id: newRevision,
    target_revision_id: oldRevision,
  });
  expect(model.draft.value.points[0]?.description).toBe('Старое описание');
  expect(model.canRedo.value).toBe(true);
});

it('uses the new revision for a compact track edit and keeps routing metadata', async () => {
  const before = route(oldRevision, 'Начало');
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(pointConfirmation(newRevision, 'Мои правки')))
    .mockResolvedValueOnce(Response.json({
      route_id: routeId,
      route_revision_id: newerRevision,
      target: { kind: 'track', id: trackId },
      changes: { description: 'Хвойный лес' },
    }));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(before);

  await changeStart(model);
  await model.changeTrack({
    id: trackId,
    transport_mode: 'foot',
    build_mode: 'straight',
    description: 'Хвойный лес ',
  });

  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1]?.[1]?.method).toBe('PATCH');
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
    route_revision_id: newRevision,
    target: { kind: 'track', id: trackId },
    changes: { description: 'Хвойный лес ' },
  });
  expect(model.draft.value.tracks[0]).toMatchObject({
    transport_mode: 'foot',
    build_mode: 'straight',
    distance_m: 1256,
    coordinates: [[first.lon, first.lat], [last.lon, last.lat]],
    description: 'Хвойный лес',
  });
  expect(model.draft.value.points[0]?.name).toBe('Мои правки');
});

it('keeps unsaved geometry in the full update when text is edited afterwards', async () => {
  const before = route(oldRevision, 'Начало');
  const after = route(newRevision, 'Перенесённая точка');
  after.points[0]!.position = next;
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'INVALID_REQUEST' }, { status: 400 }))
    .mockResolvedValueOnce(Response.json(after));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(before);

  await model.move(startId, next);
  await model.updatePoint({
    id: startId,
    position: next,
    name: 'Перенесённая точка',
    description: '',
  });

  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0]?.[1]?.method).toBe('PUT');
  expect(fetch.mock.calls[1]?.[1]?.method).toBe('PUT');
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toMatchObject({
    route_revision_id: oldRevision,
    points: [{ point_id: startId, position: next, name: 'Перенесённая точка' }, { point_id: endId, position: last }],
  });
  expect(model.status.value).toBe('saved');
});

it.each([
  { code: 'network', status: 'offline' },
  { code: 'DEPENDENCY_UNAVAILABLE', status: 'error', httpStatus: 503 },
  { code: 'INVALID_REQUEST', status: 'error', httpStatus: 400 },
])('keeps a text edit after $code and retries the exact compact command', async ({ code, status, httpStatus }) => {
  const failure = httpStatus
    ? () => Promise.resolve(Response.json({ code }, { status: httpStatus }))
    : () => Promise.reject(new TypeError('Failed to fetch'));
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockImplementationOnce(failure)
    .mockResolvedValueOnce(Response.json(pointConfirmation(newRevision, 'Мои правки')));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision, 'Начало'));

  await changeStart(model);
  expect(model.status.value).toBe(status);
  expect(model.changed.value).toBe(true);
  expect(model.draft.value.points[0]?.name).toBe('Мои правки');
  expect(model.canUndo.value).toBe(false);

  await model.retry();
  const [, original] = fetch.mock.calls[0] ?? [];
  const [, repeated] = fetch.mock.calls[1] ?? [];
  const originalKey = new Headers(original?.headers).get('idempotency-key');
  expect(originalKey).toBeTruthy();
  expect(original?.method).toBe('PATCH');
  expect(repeated?.method).toBe('PATCH');
  expect(new Headers(repeated?.headers).get('idempotency-key')).toBe(originalKey);
  expect(repeated?.body).toBe(original?.body);
  expect(model.status.value).toBe('saved');
  expect(model.changed.value).toBe(false);
});

it.each([
  { case: 'empty body', responseBody: '' },
  { case: 'truncated JSON', responseBody: '{"route_id":' },
  { case: 'missing revision', responseBody: JSON.stringify({ ...pointConfirmation(newRevision, 'Мои правки'), route_revision_id: undefined }) },
  { case: 'old revision', responseBody: JSON.stringify(pointConfirmation(oldRevision, 'Мои правки')) },
  { case: 'wrong route', responseBody: JSON.stringify(pointConfirmation(newRevision, 'Мои правки', endId)) },
  { case: 'wrong target', responseBody: JSON.stringify({ ...pointConfirmation(newRevision, 'Мои правки'), target: { kind: 'point', id: endId } }) },
  { case: 'missing change', responseBody: JSON.stringify({ ...pointConfirmation(newRevision, 'Мои правки'), changes: {} }) },
  { case: 'unexpected change', responseBody: JSON.stringify({ ...pointConfirmation(newRevision, 'Мои правки'), changes: { name: 'Мои правки', description: null } }) },
  { case: 'wrong value type', responseBody: JSON.stringify({ ...pointConfirmation(newRevision, 'Мои правки'), changes: { name: 1 } }) },
])('keeps a PATCH pending and retries it when confirmation has $case', async ({ responseBody }) => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(responseBody, { status: 200 }))
    .mockResolvedValueOnce(Response.json(pointConfirmation(newRevision, 'Мои правки')));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision, 'Начало'));

  await changeStart(model);
  expect(model.status.value).toBe('error');
  expect(model.canEdit.value).toBe(false);
  expect(model.changed.value).toBe(true);
  expect(model.canUndo.value).toBe(false);
  await model.updatePoint({
    id: startId,
    position: first,
    name: 'Начало',
    description: '',
  });
  expect(fetch).toHaveBeenCalledOnce();
  expect(model.draft.value.points[0]?.name).toBe('Мои правки');

  await model.retry();
  const [, original] = fetch.mock.calls[0] ?? [];
  const [, repeated] = fetch.mock.calls[1] ?? [];
  expect(repeated?.method).toBe('PATCH');
  expect(repeated?.body).toBe(original?.body);
  expect(new Headers(repeated?.headers).get('idempotency-key')).toBe(new Headers(original?.headers).get('idempotency-key'));
  expect(model.status.value).toBe('saved');
  expect(model.changed.value).toBe(false);
  expect(model.canUndo.value).toBe(true);
});

it('keeps a corrected text submission compact after a rejected edit', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'INVALID_REQUEST' }, { status: 400 }))
    .mockResolvedValueOnce(Response.json(pointConfirmation(newRevision, 'Исправлено')));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision, 'Начало'));

  await changeStart(model);
  expect(model.canEdit.value).toBe(true);
  const correction = {
    id: startId,
    position: first,
    name: 'Исправлено',
    description: '',
  };
  await model.updatePoint(correction);
  await model.updatePoint(correction);

  expect(fetch).toHaveBeenCalledTimes(2);
  const [, original] = fetch.mock.calls[0] ?? [];
  const [, corrected] = fetch.mock.calls[1] ?? [];
  expect(corrected?.method).toBe('PATCH');
  expect(new Headers(corrected?.headers).get('idempotency-key')).not.toBe(new Headers(original?.headers).get('idempotency-key'));
  expect(JSON.parse(String(corrected?.body))).toEqual({
    route_revision_id: oldRevision,
    target: { kind: 'point', id: startId },
    changes: { name: 'Исправлено' },
  });
  expect(model.status.value).toBe('saved');
});

it('keeps local edits separate when a conflicting server revision is loaded and opened', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'ROUTE_REVISION_CONFLICT' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json(route(newRevision, 'На сервере')));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision, 'Начало'));

  await changeStart(model);
  expect(model.status.value).toBe('conflict');
  expect(model.changed.value).toBe(true);
  expect(model.draft.value.points[0]?.name).toBe('Мои правки');
  await model.retry();
  expect(fetch).toHaveBeenCalledTimes(1);

  await model.loadServer();
  expect(model.conflict.value?.status).toBe('ready');
  expect(model.conflict.value?.local?.points[0]?.name).toBe('Мои правки');
  expect(model.conflict.value?.server?.points[0]?.name).toBe('На сервере');

  model.useServer();
  expect(model.draft.value.points[0]?.name).toBe('На сервере');
  expect(model.localVersion.value?.points[0]?.name).toBe('Мои правки');
  model.keepLocal();
  expect(model.draft.value.points[0]?.name).toBe('Мои правки');
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('refreshes a rejected CSRF token without changing the command body or idempotency key', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'CSRF_REJECTED' }, { status: 403 }))
    .mockResolvedValueOnce(Response.json(pointConfirmation(newRevision, 'Мои правки')));
  const refreshCsrf = vi.fn(async () => 'rotated-csrf');
  vi.stubGlobal('fetch', fetch);
  const model = useRouteEditor(() => routeId, () => 'old-csrf', refreshCsrf);
  model.resetDraft(route(oldRevision));

  await changeStart(model);

  const [, original] = fetch.mock.calls[0] ?? [];
  const [, repeated] = fetch.mock.calls[1] ?? [];
  expect(refreshCsrf).toHaveBeenCalledOnce();
  expect(new Headers(original?.headers).get('x-csrf-token')).toBe('old-csrf');
  expect(new Headers(repeated?.headers).get('x-csrf-token')).toBe('rotated-csrf');
  const key = new Headers(original?.headers).get('idempotency-key');
  expect(key).toBeTruthy();
  expect(new Headers(repeated?.headers).get('idempotency-key')).toBe(key);
  expect(repeated?.body).toBe(original?.body);
  expect(model.status.value).toBe('saved');
});

it('clears the previous day and ignores a save response arriving during the new day save', async () => {
  const previousResponse = Promise.withResolvers<Response>();
  const nextResponse = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(pointConfirmation(newRevision, 'Сохранено в первом дне')))
    .mockReturnValueOnce(previousResponse.promise)
    .mockReturnValueOnce(nextResponse.promise);
  vi.stubGlobal('fetch', fetch);
  let activeRoute = routeId;
  const nextRoute = '4354818c-d569-4faa-9384-dc98591f1213';
  const model = useRouteEditor(() => activeRoute, () => 'csrf');
  model.resetDraft(route(oldRevision));
  await changeStart(model);
  expect(model.canUndo.value).toBe(true);
  model.setMode('draw');

  const previousSave = changeStart(model);
  model.resetRoute();
  expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(model.draft.value.points).toHaveLength(0);
  expect(model.mode.value).toBe('view');
  expect(model.canUndo.value).toBe(false);
  activeRoute = nextRoute;
  model.resetDraft({ ...route(oldRevision, 'Второй день'), route_id: nextRoute });

  const nextSave = changeStart(model);
  previousResponse.resolve(Response.json(pointConfirmation(newerRevision, 'Ответ первого дня')));
  await previousSave;
  expect(model.draft.value.points[0]?.name).toBe('Мои правки');
  expect(model.busy.value).toBe(true);
  expect(model.status.value).toBe('saving');

  nextResponse.resolve(Response.json(pointConfirmation(newRevision, 'Ответ второго дня', nextRoute)));
  await nextSave;
  expect(fetch.mock.calls[2]?.[0]).toBe(`/api/v1/routes/${nextRoute}`);
  expect(model.draft.value.points[0]?.name).toBe('Ответ второго дня');
  expect(model.busy.value).toBe(false);
});

it('does not retry the previous day command after CSRF refresh finishes', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'CSRF_REJECTED' }, { status: 403 }));
  const refreshing = Promise.withResolvers<AbortSignal>();
  const refreshed = Promise.withResolvers<string>();
  vi.stubGlobal('fetch', fetch);
  const model = useRouteEditor(() => routeId, () => 'csrf', (signal) => {
    refreshing.resolve(signal);
    return refreshed.promise;
  });
  model.resetDraft(route(oldRevision));

  const previousSave = changeStart(model);
  const signal = await refreshing.promise;
  model.resetRoute();
  model.resetDraft(route(newRevision, 'Второй день'));
  expect(signal.aborted).toBe(true);
  refreshed.resolve('rotated-csrf');
  await previousSave;

  expect(fetch).toHaveBeenCalledOnce();
  expect(model.draft.value.points[0]?.name).toBe('Второй день');
  expect(model.status.value).toBe('saved');
  expect(model.issue.value).toBeNull();
});

it('compares the newest local work after a second conflict', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'ROUTE_REVISION_CONFLICT' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json(route(newRevision, 'Сервер 1')))
    .mockResolvedValueOnce(Response.json({ code: 'ROUTE_REVISION_CONFLICT' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json(route(newerRevision, 'Сервер 2')));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision));

  await changeStart(model);
  await model.loadServer();
  model.useServer();
  expect(model.localVersion.value?.points[0]?.name).toBe('Мои правки');

  await model.updatePoint({
    id: startId,
    position: first,
    name: 'Вторая правка',
    description: '',
  });
  await model.loadServer();
  expect(model.status.value).toBe('conflict');
  expect(model.conflict.value?.local?.points[0]?.name).toBe('Вторая правка');
  expect(model.conflict.value?.server?.points[0]?.name).toBe('Сервер 2');
});

it('removes displayed geometry and edit controls when access to a route dependency is revoked', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'ROUTE_GEOMETRY_RESTRICTED' }, { status: 422 }));
  vi.stubGlobal('fetch', fetch);
  const model = editor();
  model.resetDraft(route(oldRevision));

  await changeStart(model);

  expect(model.status.value).toBe('error');
  expect(model.readOnly.value).toBe(true);
  expect(model.draft.value.points).toHaveLength(0);
  expect(model.draft.value.tracks).toHaveLength(0);
  expect(model.changed.value).toBe(false);
  expect(model.canUndo.value).toBe(false);
  await model.retry();
  expect(fetch).toHaveBeenCalledOnce();
});
