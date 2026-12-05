import {
  describe,
  expect,
  it,
} from 'vitest';
import type {
  Elevation,
  Preview,
  PreviewRequest,
} from '../src/geo/providers/index.js';
import { buildRouteTracks } from '../src/geo/routes/route-geometry.js';
import {
  routeEdit,
  routeObjectText,
  routeSplit,
} from '../src/geo/routes/route-input.js';
import type { TrackInput } from '../src/geo/routes/route-input.js';
import type { Snapshot } from '../src/geo/routes/route-store.js';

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

  it('accepts bounded split coordinates and canonical route identities', () => {
    expect(routeSplit({ route_id: id.toUpperCase(), route_revision_id: id, split_position: { lat: 56.433, lon: 84.778 } }))
      .toEqual({ route_id: id, route_revision_id: id, split_position: { lat: 56.433, lon: 84.778 } });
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
    const moved = [points[0]!, { point_id: 'waypoint', position: { lon: 84.03, lat: 56.02 } }, points[2]!];
    const persisted = inputs.map((input, index) => ({ ...input, track_id: previous.tracks[index]?.track_id }));
    const result = await buildRouteTracks({ preview: async request => preview(request, false), elevation },
      moved, persisted, { ...empty, ...previous, points });

    expect(result.tracks).toMatchObject([
      { status: 'needs_rebuild', end_point_id: 'waypoint', geometry: { coordinates: [[84, 56], [84.03, 56.02]] } },
      { status: 'ready', start_point_id: 'waypoint', geometry: { coordinates: [[84.03, 56.02], [84.04, 56.02]] } },
    ]);
    expect(previous.tracks[0]?.geometry.coordinates.at(-1)).toEqual([84.02, 56.01]);
  });
});
