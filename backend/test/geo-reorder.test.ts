import {
  expect,
  it,
  vi,
} from 'vitest';
import { BffProblem } from '../src/http/bff-problem.js';
import type {
  Elevation,
  Preview,
  PreviewRequest,
} from '../src/geo/providers/index.js';
import type { RouteReorderInput } from '../src/geo/routes/route-input.js';
import type { RouteMediaLink } from '../src/geo/routes/route-media-store.js';
import { reorderSnapshot } from '../src/geo/routes/route-reorder.js';
import type {
  RoutePoint,
  RouteTrack,
  Snapshot,
} from '../src/geo/routes/route-store.js';

function id(number: number) {
  return 'ae902561-d1c4-4aeb-9671-' + String(number).padStart(12, '0');
}

function point(index: number): RoutePoint {
  return { point_id: id(index), position: { lon: 84.9 + index * 0.001, lat: 56.4 + index * 0.001 } };
}

function track(index: number, from: RoutePoint, to: RoutePoint): RouteTrack {
  return {
    track_id: id(10 + index),
    start_point_id: from.point_id,
    end_point_id: to.point_id,
    geometry: {
      type: 'LineString',
      coordinates: [
        [from.position.lon, from.position.lat],
        [to.position.lon, from.position.lat],
        [to.position.lon, to.position.lat],
      ],
    },
    build_mode: 'straight',
    transport_mode: 'foot',
    status: 'ready',
    distance_m: 170,
    ascent_m: 3,
    descent_m: 1,
    min_elevation_m: 80,
    max_elevation_m: 84,
    name: 'Участок ' + index,
    description: 'Описание ' + index,
  };
}

function previewFor({ from, to }: PreviewRequest): Preview {
  return {
    status: 'available',
    from: { requested: from, snapped: from, distance_m: 0 },
    to: { requested: to, snapped: to, distance_m: 0 },
    geometry: [[from.lon, from.lat], [from.lon, to.lat], [to.lon, to.lat]],
    provider: 'valhalla',
    graph_version: 'tomsk',
    duration_s: 140,
    distance_m: 300,
    alternatives: [],
  };
}

function fixture() {
  const [a, b, c, d, e] = [point(1), point(2), point(3), point(4), point(5)];
  b.poi_id = id(50);
  b.requested_position = { lon: 84.94, lat: 56.43 };
  b.snapped_position = b.position;
  b.schedule_start_time = '09:30';
  b.schedule_timezone = 'Asia/Tomsk';
  const first = track(1, a, b);
  const reversed = { ...track(2, b, c), build_mode: 'automatic' as const };
  const third = track(3, c, d);
  const retained = { ...track(4, d, e), geometry_preserved: true };
  const source: Snapshot = {
    points: [a, b, c, d, e],
    tracks: [first, reversed, third, retained],
    dependencies: [{ poi_id: b.poi_id, position_revision_id: id(51) }],
    surfaces: [
      {
        track_id: first.track_id,
        position: 0,
        from_fraction: 0,
        to_fraction: 1,
        surface_type: 'dirt',
        source: 'manual',
      },
      {
        track_id: retained.track_id,
        position: 0,
        from_fraction: 0,
        to_fraction: 1,
        surface_type: 'dirt',
        source: 'manual',
      },
    ],
  };
  const input: RouteReorderInput = {
    route_revision_id: id(60),
    point_ids: [a, c, b, d, e].map(item => item.point_id),
    connections: [
      {
        start_point_id: a.point_id,
        end_point_id: c.point_id,
        build_mode: 'straight',
        transport_mode: 'foot',
      },
      {
        start_point_id: c.point_id,
        end_point_id: b.point_id,
        build_mode: 'automatic',
        transport_mode: 'car',
      },
      {
        start_point_id: b.point_id,
        end_point_id: d.point_id,
        build_mode: 'straight',
        transport_mode: 'foot',
      },
    ],
  };
  const media: RouteMediaLink[] = [
    { source: 'track', object_id: first.track_id, id: id(101) },
    { source: 'point', object_id: b.point_id, id: id(102) },
    { source: 'track', object_id: third.track_id, id: id(103) },
    { source: 'track', object_id: third.track_id, id: id(104) },
    { source: 'track', object_id: retained.track_id, id: id(105) },
  ];
  const providers = {
    preview: vi.fn(async (request: PreviewRequest) => previewFor(request)),
    elevation: vi.fn(async (): Promise<Elevation> => ({
      ascent_m: null,
      descent_m: null,
      min_elevation_m: null,
      max_elevation_m: null,
      profile: [],
      source: null,
      version: null,
      vertical_datum: null,
      method: null,
      covered_distance_m: 0,
    })),
  };
  return {
    source,
    input,
    providers,
    media,
    first,
    third,
    retained,
    b,
    c,
  };
}

it('retains the unchanged directed track and uses the actual fixed endpoints when routing in reverse', async () => {
  const { source, input, providers, media, retained, b, c } = fixture();
  const previous = structuredClone(source);
  providers.preview.mockImplementation(async (request) => {
    const preview = previewFor(request);
    preview.geometry![0]![0] += 0.0000002;
    preview.geometry!.at(-1)![1] -= 0.0000002;
    return preview;
  });
  const result = await reorderSnapshot(providers, source, input, media);

  expect(result.snapshot.points.map(item => item.point_id)).toEqual(input.point_ids);
  expect(result.snapshot.points.find(item => item.point_id === b.point_id)).toEqual(b);
  expect(result.snapshot.dependencies).toEqual(source.dependencies);
  expect(result.snapshot.tracks[3]).toEqual(retained);
  expect(result.snapshot.surfaces.map(surface => surface.track_id)).toEqual([retained.track_id]);
  expect(providers.preview).toHaveBeenCalledExactlyOnceWith({
    from: c.position,
    to: b.position,
    build_mode: 'automatic',
    transport_mode: 'car',
  });
  expect(result.snapshot.tracks[1]).toMatchObject({
    start_point_id: c.point_id,
    end_point_id: b.point_id,
    geometry: { coordinates: [[c.position.lon, c.position.lat], [c.position.lon, b.position.lat], [b.position.lon, b.position.lat]] },
    routing_provider: 'valhalla',
    route_source_version: 'tomsk',
  });
  const oldTrackIds = new Set(source.tracks.map(item => item.track_id));
  expect(result.snapshot.tracks.slice(0, 3).every(item => !oldTrackIds.has(item.track_id))).toBe(true);
  expect(source).toEqual(previous);
});

it('copies explicitly assigned texts and media in the original route order', async () => {
  const { source, input, providers, media, first, third } = fixture();
  Object.assign(input.connections[0]!, { source_track_ids: [third.track_id, first.track_id], name: 'Новый участок' });
  const result = await reorderSnapshot(providers, source, input, media);
  const target = result.snapshot.tracks[0]!;
  expect(target.name).toBe('Новый участок');
  expect(target.description).toBeUndefined();
  expect(result.mediaTransfers).toEqual([{ to: target.track_id, mediaIds: [id(101), id(103), id(104)] }]);

  input.connections[0] = {
    ...input.connections[0]!,
    source_track_ids: [first.track_id],
    name: undefined,
    description: '',
  };
  const revised = await reorderSnapshot(providers, source, input, media);
  expect(revised.snapshot.tracks[0]!.name).toBe(first.name);
  expect(revised.snapshot.tracks[0]!.description).toBeUndefined();
});

it('requires a valid explicit choice when two transferred albums exceed the attachment limit', async () => {
  const { source, input, providers, first, third } = fixture();
  const media: RouteMediaLink[] = [first, third].flatMap((item, index) => Array.from({ length: 11 }, (_, photo) => ({
    source: 'track',
    object_id: item.track_id,
    id: id(101 + index * 11 + photo),
  })));
  input.connections[0] = { ...input.connections[0]!, source_track_ids: [first.track_id, third.track_id] };
  await expect(reorderSnapshot(providers, source, input, media)).rejects.toMatchObject({ code: 'INVALID_ROUTE_REORDER' });
  expect(providers.preview).not.toHaveBeenCalled();

  input.connections[0].media_ids = [id(122), id(101)];
  const result = await reorderSnapshot(providers, source, input, media);
  expect(result.mediaTransfers[0]?.mediaIds).toEqual([id(101), id(122)]);
});

it('rejects invalid permutations, unrequested changes to retained tracks and foreign photo assignments before routing', async () => {
  const { source, input, providers, media, first, retained } = fixture();
  const invalidOrders = [input.point_ids.slice(1), [id(99), ...input.point_ids.slice(1)], source.points.map(item => item.point_id)];
  for (const point_ids of invalidOrders) {
    await expect(reorderSnapshot(providers, source, { ...input, point_ids }, media)).rejects
      .toMatchObject({ code: 'INVALID_ROUTE_REORDER' });
  }
  const [connection, ...remaining] = input.connections;
  for (const connections of [
    remaining,
    [...input.connections, { ...connection!, start_point_id: retained.start_point_id, end_point_id: retained.end_point_id }],
    [{ ...connection!, source_track_ids: [first.track_id], media_ids: [id(102)] }, ...remaining],
    [{ ...connection!, source_track_ids: [retained.track_id] }, ...remaining],
    [{ ...connection!, source_track_ids: [first.track_id] }, ...remaining.map(item => ({ ...item, source_track_ids: [first.track_id] }))],
  ]) {
    await expect(reorderSnapshot(providers, source, { ...input, connections }, media)).rejects
      .toMatchObject({ code: 'INVALID_ROUTE_REORDER' });
  }
  expect(providers.preview).not.toHaveBeenCalled();
});

it('identifies a connection that would require moving a point and leaves the source snapshot intact', async () => {
  const { source, input, providers, media, b, c } = fixture();
  providers.preview.mockImplementation(async (request) => {
    const preview = previewFor(request);
    preview.geometry!.at(-1)![1] += 0.00002;
    return preview;
  });
  const previous = structuredClone(source);
  await expect(reorderSnapshot(providers, source, input, media)).rejects.toMatchObject({
    code: 'ROUTE_REORDER_CONNECTION_UNAVAILABLE',
    details: { routeConnection: { start_point_id: c.point_id, end_point_id: b.point_id, reason: 'snap_required' } },
  });
  expect(source).toEqual(previous);
});

it('identifies the failing connection on both a road refusal and a temporary routing dependency error', async () => {
  const { source, input, providers, media, b, c } = fixture();
  providers.preview.mockImplementationOnce(async request => ({
    ...previewFor(request),
    status: 'unavailable',
    geometry: null,
    reason: 'disconnected',
  }));
  providers.preview.mockRejectedValueOnce(new BffProblem('DEPENDENCY_UNAVAILABLE'));
  const details = { routeConnection: { start_point_id: c.point_id, end_point_id: b.point_id, reason: 'unavailable' } };
  await expect(reorderSnapshot(providers, source, input, media)).rejects.toMatchObject({
    code: 'ROUTE_REORDER_CONNECTION_UNAVAILABLE',
    details,
  });
  await expect(reorderSnapshot(providers, source, input, media)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE', details });
});
