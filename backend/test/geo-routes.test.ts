import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type {
  Elevation,
  Preview,
  PreviewRequest,
} from '../src/geo/providers/index.js';
import {
  buildRouteTracks,
  mergeSnapshot,
  splitSnapshot,
} from '../src/geo/routes/route-geometry.js';
import {
  routeEdit,
  routeMerge,
  routeObjectText,
  routeSplit,
} from '../src/geo/routes/route-input.js';
import type { TrackInput } from '../src/geo/routes/route-input.js';
import type {
  RouteTrack,
  Snapshot,
} from '../src/geo/routes/route-store.js';

const id = '41414141-2222-4333-8444-555555555555';

describe('route write inputs', () => {
  it('allows an uninitialized route with mixed implicit edges and validates order by length', () => {
    const points = [
      { position: { lon: 84, lat: 56 } },
      { position: { lon: 84.02, lat: 56.01 } },
      { position: { lon: 84.04, lat: 56.02 } },
    ];
    const tracks = [
      { build_mode: 'automatic', transport_mode: 'car', confirm_snap: {
        from: points[0]!.position,
        to: points[1]!.position,
        graph_version: 'local',
      } },
      { build_mode: 'straight', transport_mode: 'foot' },
    ];
    expect(routeEdit({ route_revision_id: null, points, tracks })).toMatchObject({ points, tracks });
    expect(() => routeEdit({ route_revision_id: null, points, tracks: tracks.slice(0, 1) }))
      .toThrow('INVALID_ROUTE_TOPOLOGY');
  });

  it('rejects injected geometry and non-canonical schema state', () => {
    expect(() => routeEdit({ route_revision_id: null, points: [{ position: { lat: 99, lon: 2 } }], tracks: [] }))
      .toThrow('INVALID_REQUEST');
    expect(() => routeEdit({
      route_revision_id: null,
      points: [{ position: { lon: 1, lat: 2 } }, { position: { lon: 2, lat: 3 } }],
      tracks: [{ build_mode: 'automatic', transport_mode: 'car', geometry: {} }],
    })).toThrow('INVALID_REQUEST');
  });

  it('accepts explicit sparse connections in order and rejects unordered or implicit gaps', () => {
    const points = [84, 84.01, 84.02, 84.03].map(lon => ({ position: { lon, lat: 56 } }));
    const track = { build_mode: 'straight', transport_mode: 'foot' };
    const body = { route_revision_id: id, points, allow_gaps: true };
    const tracks = [{ ...track, start_point_index: 0 }, { ...track, start_point_index: 2 }];
    expect(routeEdit({ ...body, tracks })).toMatchObject({ tracks });
    expect(routeEdit({ ...body, tracks: [] }).tracks).toEqual([]);
    expect(() => routeEdit({ ...body, tracks: [...tracks].reverse() })).toThrow('INVALID_ROUTE_TOPOLOGY');
    expect(() => routeEdit({ ...body, tracks: [track] })).toThrow('INVALID_ROUTE_TOPOLOGY');
    expect(() => routeEdit({ ...body, tracks: [{ ...track, start_point_index: 3 }] })).toThrow('INVALID_ROUTE_TOPOLOGY');
    expect(() => routeEdit({ ...body, allow_gaps: undefined, tracks: [] })).toThrow('INVALID_ROUTE_TOPOLOGY');
  });

  it('accepts bounded split coordinates and canonical route identities', () => {
    expect(routeSplit({ route_id: id.toUpperCase(), route_revision_id: id, split_position: { lat: 56.433, lon: 84.778 } }))
      .toEqual({ route_id: id, route_revision_id: id, split_position: { lat: 56.433, lon: 84.778 } });
  });

  it('accepts one bounded media selection and rejects duplicate or oversized selections', () => {
    const body = {
      route_revision_id: id,
      point_id: id,
      build_mode: 'straight',
      transport_mode: 'foot',
      name: '  Новый трек ',
      media_ids: [id.toUpperCase()],
    };
    expect(routeMerge(body)).toMatchObject({ ...body, name: 'Новый трек', media_ids: [id] });
    expect(() => routeMerge({ ...body, media_ids: [id, id.toUpperCase()] })).toThrow('INVALID_REQUEST');
    expect(() => routeMerge({ ...body, media_ids: Array.from({ length: 21 }, () => id) })).toThrow('INVALID_REQUEST');
    expect(() => routeMerge({ ...body, geometry: [] })).toThrow('INVALID_REQUEST');
  });

  it('validates compact text patches before canonicalizing the changed fields', () => {
    const target = { kind: 'point', id };
    const body = { route_revision_id: id, target };
    expect(routeObjectText({ ...body, changes: { name: '  ' } })).toEqual({
      ...body,
      changes: { name: null },
    });
    for (const changes of [
      {},
      { name: null },
      { description: '\u0000' },
      { description: '\ud800' },
      { description: '🧭'.repeat(4001) },
      { geometry: {}, name: 'Название' },
    ]) {
      expect(() => routeObjectText({ ...body, changes })).toThrow('INVALID_REQUEST');
    }
  });

  it('accepts and clears manual attributes only on the target track', () => {
    const body = { route_revision_id: id, target: { kind: 'track', id } };
    for (const changes of [{ difficulty: 'easy', surface_override: 'forest' }, { difficulty: null, surface_override: null }]) {
      expect(routeObjectText({ ...body, changes })).toEqual({ ...body, changes });
      expect(() => routeObjectText({ ...body, target: { kind: 'point', id }, changes })).toThrow('INVALID_REQUEST');
    }
    for (const changes of [{ difficulty: 'EASY' }, { difficulty: [] }, { surface_override: 'unknown' }]) {
      expect(() => routeObjectText({ ...body, changes })).toThrow('INVALID_REQUEST');
    }
  });
});

function preview({ from, to }: PreviewRequest, ready: boolean): Preview {
  return {
    status: ready ? 'available' : 'unavailable',
    from: { requested: from, snapped: null, distance_m: null },
    to: { requested: to, snapped: null, distance_m: null },
    geometry: ready ? [[from.lon, from.lat], [to.lon, to.lat]] : null,
    provider: ready ? 'valhalla' : null,
    graph_version: ready ? 'local' : null,
    distance_m: null,
    duration_s: null,
    alternatives: [],
  };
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

describe('adjacent track merge', () => {
  const command = {
    point_id: 'junction',
    build_mode: 'straight',
    transport_mode: 'bicycle',
    name: 'Новый трек',
    description: 'Новое описание',
    media_ids: [],
  } as const;
  const makeTrack = (track: Pick<RouteTrack, 'track_id' | 'start_point_id' | 'end_point_id' | 'geometry'
    | 'build_mode' | 'transport_mode'>): RouteTrack => ({
    ...track,
    status: 'ready',
    distance_m: 150,
    ascent_m: null,
    descent_m: null,
    min_elevation_m: null,
    max_elevation_m: null,
  });

  function snapshot(): Snapshot {
    return {
      points: [
        { point_id: 'start', position: { lon: 84.92, lat: 56.48 }, requested_position: { lon: 84.9202, lat: 56.48 } },
        { point_id: 'junction', position: { lon: 84.94, lat: 56.49 } },
        { point_id: 'end', position: { lon: 84.92, lat: 56.5 } },
      ],
      tracks: [makeTrack({
        track_id: 'left',
        start_point_id: 'start',
        end_point_id: 'junction',
        build_mode: 'automatic',
        transport_mode: 'car',
        geometry: { type: 'LineString', coordinates: [[84.92, 56.48], [84.931, 56.484], [84.94, 56.49]] },
      }), makeTrack({
        track_id: 'right',
        start_point_id: 'junction',
        end_point_id: 'end',
        build_mode: 'straight',
        transport_mode: 'foot',
        geometry: { type: 'LineString', coordinates: [[84.94, 56.49], [84.92, 56.5]] },
      })],
      surfaces: [],
      dependencies: [{ poi_id: 'prior-poi', position_revision_id: 'prior-poi-position' }],
    };
  }

  it('keeps the existing line and snapped endpoint until a later geometric edit', async () => {
    const before = snapshot();
    const { points, tracks, surfaces, dependencies } = before;
    const sample = vi.fn(elevation);
    const coordinates = [...tracks[0]!.geometry.coordinates, ...tracks[1]!.geometry.coordinates.slice(1)];
    const { snapshot: next } = await mergeSnapshot({ elevation: sample }, before, command);
    expect(next.points).toEqual([points[0], points[2]]);
    expect(next.surfaces).toEqual(surfaces);
    expect(next.dependencies).toEqual(dependencies);
    const [merged] = next.tracks;
    expect(merged).toMatchObject({
      geometry: { coordinates },
      geometry_preserved: true,
      build_mode: 'straight',
      transport_mode: 'bicycle',
      name: 'Новый трек',
      description: 'Новое описание',
    });
    expect(sample).toHaveBeenCalledWith(coordinates);
    const inputs: TrackInput[] = [{
      track_id: merged!.track_id,
      build_mode: 'straight',
      transport_mode: 'bicycle',
      description: 'Правка',
    }];
    const routing = vi.fn(async (request: PreviewRequest) => preview(request, true));
    const draftPoints = next.points.map(point => ({ ...point, position: point.requested_position ?? point.position }));
    const saved = await buildRouteTracks({ preview: routing, elevation }, draftPoints, inputs, next);
    expect(saved.tracks[0]).toMatchObject({ geometry: { coordinates }, geometry_preserved: true, description: 'Правка' });
    const requested = await buildRouteTracks({ preview: routing, elevation }, draftPoints,
      [{ ...inputs[0]!, rebuild_preserved_geometry: true }], next);
    expect(requested.tracks[0]?.geometry_preserved).toBeFalsy();
    expect(requested.tracks[0]?.geometry.coordinates).toEqual([[84.92, 56.48], [84.92, 56.5]]);
    draftPoints[1] = { ...draftPoints[1]!, position: { lon: 84.95, lat: 56.51 } };
    const rebuilt = await buildRouteTracks({ preview: routing, elevation }, draftPoints, inputs, next);
    expect(rebuilt.tracks[0]?.geometry_preserved).toBeFalsy();
    expect(rebuilt.tracks[0]?.geometry.coordinates).toEqual([[84.92, 56.48], [84.95, 56.51]]);
    expect(routing).not.toHaveBeenCalled();
  });

  it('rejects protected junctions and incompatible topology before computing heights', async () => {
    const sample = vi.fn(elevation);
    const protectedRoute = snapshot();
    protectedRoute.points[1]!.schedule_start_time = '09:30';
    await expect(mergeSnapshot({ elevation: sample }, protectedRoute, command)).rejects.toThrow('ROUTE_MERGE_POINT_HAS_DATA');
    const unconnected = snapshot();
    unconnected.tracks[1]!.geometry.coordinates[0] = [84.94001, 56.49];
    await expect(mergeSnapshot({ elevation: sample }, unconnected, command)).rejects.toThrow('INVALID_ROUTE_MERGE');
    expect(sample).not.toHaveBeenCalled();
  });

  it('updates future route settings without rebuilding the saved geometry', async () => {
    const { snapshot: next } = await mergeSnapshot({ elevation }, snapshot(), command);
    const saved = next.tracks[0]!;
    saved.routing_provider = 'valhalla';
    saved.route_source_version = 'old-graph';
    saved.estimated_duration_s = 120;
    const routing = vi.fn(async (request: PreviewRequest) => preview(request, true));
    const points = next.points.map(point => ({ ...point, position: point.requested_position ?? point.position }));
    const result = await buildRouteTracks({ elevation, preview: routing }, points, [{
      track_id: saved.track_id,
      build_mode: 'automatic',
      transport_mode: 'foot',
    }], next);
    expect(result.tracks[0]).toEqual({
      ...saved,
      build_mode: 'automatic',
      transport_mode: 'foot',
      estimated_duration_s: null,
    });
    expect(routing).not.toHaveBeenCalled();
  });

  it.each([
    ['forest', 'forest', 'forest'],
    ['mixed', 'mixed', undefined],
    ['forest', 'asphalt', undefined],
  ])('inherits only matching homogeneous coverage when merging %s and %s', async (left, right, inherited) => {
    const before = snapshot();
    Object.assign(before.tracks[0]!, { difficulty: 'hard', surface_override: left });
    Object.assign(before.tracks[1]!, { difficulty: 'hard', surface_override: right });
    const { snapshot: next } = await mergeSnapshot({ elevation }, before, command);
    expect(next.tracks[0]?.difficulty ?? null).toBeNull();
    expect(next.tracks[0]?.surface_override ?? null).toBe(inherited ?? null);
  });

  it.each([
    ['forest', 'forest'],
    ['mixed', undefined],
  ])('splits a track with %s coverage without inheriting difficulty', async (surface, inherited) => {
    const before = snapshot();
    const track = before.tracks[0]!;
    Object.assign(track, { difficulty: 'hard', surface_override: surface });
    const [start, middle, finish] = track.geometry.coordinates;
    await splitSnapshot({ elevation, preview: async request => preview(request, true) }, before, track.track_id, {
      fraction: 0.5,
      left: { type: 'LineString', coordinates: [start!, middle!] },
      right: { type: 'LineString', coordinates: [middle!, finish!] },
    });
    expect(before.tracks.slice(0, 2).map(track => [track.difficulty ?? null, track.surface_override ?? null]))
      .toEqual([[null, inherited ?? null], [null, inherited ?? null]]);
  });

  it('resets manual attributes only on tracks whose line or transport changed', async () => {
    const previous = snapshot();
    const tracks: TrackInput[] = [
      { track_id: 'left', build_mode: 'automatic', transport_mode: 'car' },
      { track_id: 'right', build_mode: 'straight', transport_mode: 'bicycle' },
    ];
    for (const track of previous.tracks) {
      Object.assign(track, { difficulty: 'hard', surface_override: 'forest' });
    }
    const inputPoints = previous.points.map(point => ({ ...point, position: point.requested_position ?? point.position }));
    const saved = await buildRouteTracks({ elevation, preview: async request => preview(request, true) }, inputPoints, tracks, previous);
    expect(saved.tracks[0]).toMatchObject({ difficulty: 'hard', surface_override: 'forest' });
    expect(saved.tracks[1]?.difficulty ?? null).toBeNull();
    expect(saved.tracks[1]?.surface_override).toBe('forest');
    inputPoints[2] = { ...inputPoints[2]!, position: { lon: 84.95, lat: 56.51 } };
    const changed = await buildRouteTracks({ elevation, preview: async request => preview(request, true) }, inputPoints, tracks, previous);
    expect(changed.tracks[0]).toMatchObject({ difficulty: 'hard', surface_override: 'forest' });
    expect(changed.tracks[1]?.difficulty ?? null).toBeNull();
    expect(changed.tracks[1]?.surface_override ?? null).toBeNull();
  });
});

describe('route waypoint movement', () => {
  const left = { lon: 84.94946121930255, lat: 56.455156812059634 };
  const right = { lon: 84.94894549641087, lat: 56.457310524821004 };
  const destination = { lon: 84.94833933128257, lat: 56.45406541049098 };
  const snapped = { lon: 84.948034, lat: 56.454321 };
  const roundedLeft = { lon: 84.949461, lat: 56.455157 };
  const roundedRight = { lon: 84.948945, lat: 56.457311 };

  async function confirmedMove() {
    const points = [
      { point_id: 'start', position: { lon: 84.9502, lat: 56.45516 } },
      { point_id: 'left', position: left },
      { point_id: 'waypoint', position: { lon: 84.947182, lat: 56.455116 } },
      { point_id: 'right', position: right },
      { point_id: 'finish', position: { lon: 84.9497, lat: 56.45731 } },
    ];
    const inputs: TrackInput[] = points.slice(1).map(() => ({ build_mode: 'automatic', transport_mode: 'car' }));
    const empty: Snapshot = {
      points: [],
      tracks: [],
      surfaces: [],
      dependencies: [],
    };
    const built = await buildRouteTracks({ preview: async request => preview(request, true), elevation },
      points, inputs, empty);
    const confirmations = [
      undefined,
      { from: roundedLeft, to: snapped, graph_version: 'local' },
      { from: snapped, to: roundedRight, graph_version: 'local' },
    ];
    return {
      moved: points.map(point => point.point_id === 'waypoint' ? { ...point, position: destination } : { ...point }),
      inputs: inputs.map((input, index) => ({
        ...input,
        track_id: built.tracks[index]!.track_id,
        confirm_snap: confirmations[index],
      })),
      previous: { ...empty, ...built, points },
    };
  }

  function roadPreview(request: PreviewRequest, from: typeof left, to: typeof right): Preview {
    return {
      ...preview(request, true),
      geometry: [[from.lon, from.lat], [84.9488, 56.45465], [to.lon, to.lat]],
    };
  }

  it('uses the exact saved endpoints of retained tracks when Valhalla only rounded them', async () => {
    const { moved, inputs, previous } = await confirmedMove();
    const result = await buildRouteTracks({
      preview: async request => request.from.lon === left.lon
        ? roadPreview(request, roundedLeft, snapped)
        : roadPreview(request, snapped, roundedRight),
      elevation,
    }, moved, inputs, previous);

    expect(result.tracks.map(track => track.status)).toEqual(['ready', 'ready', 'ready', 'ready']);
    expect(result.tracks[0]).toEqual(previous.tracks[0]);
    expect(result.tracks[3]).toEqual(previous.tracks[3]);
    expect(result.tracks[1]?.geometry.coordinates).toEqual([
      [left.lon, left.lat], [84.9488, 56.45465], [snapped.lon, snapped.lat],
    ]);
    expect(result.tracks[2]?.geometry.coordinates).toEqual([
      [snapped.lon, snapped.lat], [84.9488, 56.45465], [right.lon, right.lat],
    ]);
    expect(moved.map(point => point.position)).toEqual([
      previous.points[0]?.position, left, snapped, right, previous.points[4]?.position,
    ]);
  });

  it('keeps exact stationary endpoints at the end of the route and at a straight junction', async () => {
    const { moved, inputs, previous } = await confirmedMove();
    const straight = { ...previous.tracks[0]!, build_mode: 'straight' as const };
    const snapshot = {
      ...previous,
      points: previous.points.slice(0, -1),
      tracks: [straight, ...previous.tracks.slice(1, -1)],
    };
    const edits: TrackInput[] = [{ ...inputs[0]!, build_mode: 'straight' }, ...inputs.slice(1, -1)];
    const result = await buildRouteTracks({
      preview: async request => request.from.lon === left.lon
        ? roadPreview(request, roundedLeft, snapped)
        : roadPreview(request, snapped, roundedRight),
      elevation,
    }, moved.slice(0, -1), edits, snapshot);

    expect(result.tracks[0]).toEqual(straight);
    expect(moved[1]?.position).toEqual(left);
    expect(moved[3]?.position).toEqual(right);
    expect(result.tracks[1]?.geometry.coordinates[0]).toEqual([left.lon, left.lat]);
    expect(result.tracks[2]?.geometry.coordinates.at(-1)).toEqual([right.lon, right.lat]);
  });

  it.each(['unavailable', 'incompatible'] as const)('rejects a confirmed move when a road preview is %s', async (failure) => {
    const { moved, inputs, previous } = await confirmedMove();
    const otherSnap = { ...snapped, lon: snapped.lon + 0.0001 };
    inputs[2]!.confirm_snap = { from: otherSnap, to: roundedRight, graph_version: 'local' };
    await expect(buildRouteTracks({
      preview: async request => request.from.lon === left.lon
        ? roadPreview(request, roundedLeft, snapped)
        : (failure === 'unavailable' ? preview(request, false) : roadPreview(request, otherSnap, roundedRight)),
      elevation,
    }, moved, inputs, previous)).rejects.toThrow('ROUTE_BUILD_UNAVAILABLE');
  });

  it('retains shared topology and removes stale automatic geometry when rebuilding is unavailable', async () => {
    const points = [
      { point_id: 'start', position: { lon: 84, lat: 56 } },
      { point_id: 'waypoint', position: { lon: 84.02, lat: 56.01 } },
      { point_id: 'finish', position: { lon: 84.04, lat: 56.02 } },
    ];
    const inputs: TrackInput[] = [
      { build_mode: 'automatic', transport_mode: 'car' },
      { build_mode: 'straight', transport_mode: 'foot' },
    ];
    const empty: Snapshot = {
      points: [],
      tracks: [],
      surfaces: [],
      dependencies: [],
    };
    const previous = await buildRouteTracks({ preview: async request => preview(request, true), elevation },
      points, inputs, empty);
    for (const track of previous.tracks) {
      Object.assign(track, { difficulty: 'hard', surface_override: 'forest' });
    }
    const moved = [points[0]!, { point_id: 'waypoint', position: { lon: 84.03, lat: 56.02 } }, points[2]!];
    const persisted = inputs.map((input, index) => ({ ...input, track_id: previous.tracks[index]?.track_id }));
    const result = await buildRouteTracks({ preview: async request => preview(request, false), elevation },
      moved, persisted, { ...empty, ...previous, points });

    expect(result.tracks).toMatchObject([
      { status: 'needs_rebuild', end_point_id: 'waypoint', geometry: { coordinates: [[84, 56], [84.03, 56.02]] } },
      { status: 'ready', start_point_id: 'waypoint', geometry: { coordinates: [[84.03, 56.02], [84.04, 56.02]] } },
    ]);
    expect(result.tracks.map(track => [track.difficulty ?? null, track.surface_override ?? null]))
      .toEqual([[null, null], [null, null]]);
    expect(previous.tracks[0]?.geometry.coordinates.at(-1)).toEqual([84.02, 56.01]);
  });
});
