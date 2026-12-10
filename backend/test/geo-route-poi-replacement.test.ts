import {
  expect,
  it,
  vi,
} from 'vitest';
import { BffProblem } from '../src/http/bff-problem.js';
import type {
  Elevation,
  PreviewRequest,
} from '../src/geo/providers/index.js';
import { buildPoiReplacement } from '../src/geo/routes/route-poi-replacement.js';
import type {
  RouteTrack,
  Snapshot,
} from '../src/geo/routes/route-store.js';

const sourcePoiId = 'c0d0e480-4c93-47ac-ac93-28aab21ce841';
const sourceDependency = { poi_id: sourcePoiId, position_revision_id: 'a14f13fb-ea2a-4633-a065-f19048e8aa2f' };
const target = { poiId: '4ba80adf-1155-49f6-b3ea-db1b753741df', position: { lon: 84.945, lat: 56.489 }, positionRevisionId: 'e5ecb2a1-4701-4936-bd5e-2d23293d70bd' };
const targetDependency = { poi_id: target.poiId, position_revision_id: target.positionRevisionId };
const roadStart = { lon: 84.92, lat: 56.48 };
const originalPoi = { lon: 84.94, lat: 56.49 };
const last = { lon: 84.95, lat: 56.5 };

function line(...points: { lon: number; lat: number }[]): RouteTrack['geometry'] {
  return { type: 'LineString', coordinates: points.map(point => [point.lon, point.lat]) };
}

function snapshot(): Snapshot {
  return {
    points: [
      { point_id: 'start', position: roadStart, requested_position: { lon: 84.9202, lat: 56.48 } },
      {
        point_id: 'visit',
        position: originalPoi,
        poi_id: sourcePoiId,
        name: 'Чай',
        description: 'Вид с берега',
        schedule_start_time: '10:00:00',
        schedule_timezone: 'Asia/Tomsk',
      },
      { point_id: 'last', position: last },
    ],
    tracks: [{
      track_id: 'approach',
      start_point_id: 'start',
      end_point_id: 'visit',
      geometry: line(roadStart, originalPoi),
      build_mode: 'automatic',
      transport_mode: 'bicycle',
      status: 'ready',
      distance_m: 1150,
      ascent_m: null,
      descent_m: null,
      min_elevation_m: null,
      max_elevation_m: null,
      estimated_duration_s: 430,
      name: 'До берега',
      description: 'Поворот у моста',
      difficulty: 'hard',
      surface_override: 'asphalt',
      routing_provider: 'valhalla',
      route_source_version: 'previous-map',
    }],
    dependencies: [sourceDependency],
    surfaces: [],
  };
}

function available({ from, to }: PreviewRequest) {
  return Promise.resolve({
    status: 'available' as const,
    from: { requested: from, snapped: from, distance_m: 0 },
    to: { requested: to, snapped: to, distance_m: 0 },
    geometry: line(from, to).coordinates,
    distance_m: 1150,
    provider: 'valhalla',
    graph_version: 'next-map',
    duration_s: 480,
    alternatives: [],
  });
}

async function elevation(): Promise<Elevation> {
  return {
    ascent_m: null,
    descent_m: null,
    min_elevation_m: null,
    max_elevation_m: null,
    profile: [],
    source: null,
    version: null,
    covered_distance_m: 0,
    vertical_datum: null,
    method: null,
  };
}

it('rebuilds the adjacent leg at fixed endpoints, keeping stop and track metadata and the existing gap', async () => {
  const source = snapshot();
  const preview = vi.fn(available);
  const plan = await buildPoiReplacement({ preview, elevation }, source, sourcePoiId, target);

  expect(plan.issue).toBeUndefined();
  expect(preview).toHaveBeenCalledWith(expect.objectContaining({ from: roadStart, to: target.position, transport_mode: 'bicycle' }));
  expect(plan.points).toEqual([{ point_id: 'visit', name: 'Чай' }]);
  expect(plan.tracks).toEqual([{ track_id: 'approach', before: line(roadStart, originalPoi), after: line(roadStart, target.position) }]);
  expect(plan.snapshot.points).toEqual([
    source.points[0],
    { ...source.points[1], position: target.position, poi_id: target.poiId },
    source.points[2],
  ]);
  expect(plan.snapshot.tracks[0]).toMatchObject({
    track_id: 'approach',
    start_point_id: 'start',
    end_point_id: 'visit',
    name: 'До берега',
    description: 'Поворот у моста',
    difficulty: undefined,
    surface_override: undefined,
    estimated_duration_s: 480,
    route_source_version: 'next-map',
  });
  expect(plan.snapshot.tracks).toHaveLength(1);
  expect(source.points[1]?.poi_id).toBe(sourcePoiId);
  expect(plan.snapshot.dependencies).toEqual(expect.arrayContaining([sourceDependency, targetDependency]));
});

it('keeps snapped geometry and its origin dependency when the requested POI coordinates coincide', async () => {
  const source = snapshot();
  const snapped = { lon: 84.94018, lat: 56.49 };
  source.points[1] = {
    ...source.points[1]!,
    position: snapped,
    requested_position: originalPoi,
    snapped_position: snapped,
  };
  source.tracks[0] = { ...source.tracks[0]!, geometry: line(roadStart, snapped) };
  const preview = vi.fn(available);
  const plan = await buildPoiReplacement({ preview, elevation }, source, sourcePoiId, { ...target, position: originalPoi });

  expect(plan.issue).toBeUndefined();
  expect(preview).not.toHaveBeenCalled();
  expect(plan.tracks).toEqual([]);
  expect(plan.snapshot.tracks).toEqual(source.tracks);
  expect(plan.snapshot.points[1]).toEqual({ ...source.points[1], poi_id: target.poiId });
  expect(plan.snapshot.dependencies).toEqual(expect.arrayContaining([sourceDependency, targetDependency]));
});

it('releases the old dependency after replacing every source geometric object in an isolated stop', async () => {
  const source = snapshot();
  source.tracks = [];
  source.points = [source.points[1]!];
  const plan = await buildPoiReplacement({ preview: available, elevation }, source, sourcePoiId, target);

  expect(plan.issue).toBeUndefined();
  expect(plan.snapshot.dependencies).toEqual([targetDependency]);
  expect(plan.snapshot.points).toEqual([{ ...source.points[0], poi_id: target.poiId, position: target.position }]);
});

it('reports a sub-decimetre connection before writing the new plan', async () => {
  const source = snapshot();
  source.tracks[0] = { ...source.tracks[0]!, build_mode: 'straight' };
  const plan = await buildPoiReplacement({ preview: available, elevation }, source, sourcePoiId, {
    ...target,
    position: { lon: roadStart.lon + 1e-8, lat: roadStart.lat },
  });

  expect(plan.issue).toEqual({ start_point_id: 'start', end_point_id: 'visit', reason: 'coincident_points' });
  expect(plan.snapshot).toBe(source);
  expect(plan.tracks).toEqual([]);
});

it('reports that snapping an existing endpoint would be required instead of applying a fallback line', async () => {
  const source = snapshot();
  const preview = (request: PreviewRequest) => available({ ...request, from: { lon: request.from.lon + 0.0003, lat: request.from.lat } });
  const plan = await buildPoiReplacement({ preview, elevation }, source, sourcePoiId, target);

  expect(plan.issue).toEqual({ start_point_id: 'start', end_point_id: 'visit', reason: 'snap_required' });
  expect(plan.snapshot).toBe(source);
});

it('uses a stable snapped position for the replaced stop across its automatic and straight legs', async () => {
  const source = snapshot();
  source.tracks.push({
    ...source.tracks[0]!,
    track_id: 'depart',
    start_point_id: 'visit',
    end_point_id: 'last',
    geometry: line(originalPoi, last),
    build_mode: 'straight',
  });
  const snapped = { lon: target.position.lon + 0.00006, lat: target.position.lat };
  const preview = vi.fn((request: PreviewRequest) => available({ ...request, to: snapped }));
  const plan = await buildPoiReplacement({ preview, elevation }, source, sourcePoiId, target);

  expect(plan.issue).toBeUndefined();
  expect(preview).toHaveBeenCalledTimes(1);
  expect(plan.snapshot.points[1]).toMatchObject({
    position: snapped,
    requested_position: target.position,
    snapped_position: snapped,
    poi_id: target.poiId,
  });
  expect(plan.tracks.map(track => track.after)).toEqual([line(roadStart, snapped), line(snapped, last)]);
  expect(plan.snapshot.points[0]?.position).toEqual(roadStart);
  expect(plan.snapshot.points[2]?.position).toEqual(last);
});

it('reports when two automatic legs require different snapped positions for the replacement', async () => {
  const source = snapshot();
  source.tracks.push({
    ...source.tracks[0]!,
    track_id: 'depart',
    start_point_id: 'visit',
    end_point_id: 'last',
    geometry: line(originalPoi, last),
  });
  const preview = (request: PreviewRequest) => available(request.from.lon === roadStart.lon
    ? { ...request, to: { ...target.position, lon: target.position.lon + 0.00006 } }
    : { ...request, from: { ...target.position, lon: target.position.lon - 0.00006 } });
  const plan = await buildPoiReplacement({ preview, elevation }, source, sourcePoiId, target);

  expect(plan.issue).toEqual({ start_point_id: 'visit', end_point_id: 'last', reason: 'snap_required' });
  expect(plan.snapshot).toBe(source);
});

it('keeps a verified line intact and reports an unavailable rebuild when its stop moves', async () => {
  const source = snapshot();
  source.tracks[0] = { ...source.tracks[0]!, build_mode: 'verified' };
  const preview = vi.fn(available);
  const plan = await buildPoiReplacement({ preview, elevation }, source, sourcePoiId, target);

  expect(plan.issue).toEqual({ start_point_id: 'start', end_point_id: 'visit', reason: 'unavailable' });
  expect(plan.snapshot).toBe(source);
  expect(preview).not.toHaveBeenCalled();
});

it('marks the affected leg unavailable when the routing dependency fails', async () => {
  const source = snapshot();
  const preview = vi.fn(async () => {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  });
  const plan = await buildPoiReplacement({ preview, elevation }, source, sourcePoiId, target);

  expect(plan.issue).toEqual({ start_point_id: 'start', end_point_id: 'visit', reason: 'unavailable' });
  expect(plan.snapshot).toBe(source);
});
