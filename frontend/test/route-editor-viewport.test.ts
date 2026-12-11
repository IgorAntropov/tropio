import { setImmediate } from 'node:timers/promises';
import {
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  nextTick,
  ref,
} from 'vue';
import { useRouteDraftViewport } from '../src/pages/route-editor/model/use-route-draft-viewport';
import type { EditSelection } from '../src/features/edit-route';
import type { RouteDraftOverview } from '../src/shared/api';

const api = vi.hoisted(() => ({
  getRoute: vi.fn(),
  getRouteGeometry: vi.fn(),
  getRouteScheme: vi.fn(),
}));

vi.mock('@fsd/shared/api', async () => ({
  ...await import('../src/shared/api/read-failure'),
  editorApi: api,
  EditorResponseError: class extends Error {
    constructor(readonly status: number, readonly problem: { code: string }) {
      super(problem.code);
    }
  },
}));
vi.mock('@fsd/shared/map', () => import('../src/shared/map/viewport'));

const bounds = [84.9, 56.4, 85.1, 56.5] as const;
const frame = { bounds: [84.93, 56.43, 84.98, 56.48] as const, zoom: 16 };
const routeId = '90cd82ee-72fd-4cda-9fac-3d4c005154e8';
const revisionId = '5a2ef524-ce55-437a-96bc-30a22bee346b';
const start = { point_id: 'a962e443-b823-4300-a63a-c031a91f626e', position: [84.91, 56.43] as [number, number], name: 'Старт' };
const finish = { point_id: 'a098da9d-a519-4951-baec-7de882d9f402', position: [85.09, 56.49] as [number, number], name: null };
const line = { type: 'LineString' as const, coordinates: [start.position, finish.position] };
const overview: RouteDraftOverview = {
  mode: 'viewport',
  route_id: routeId,
  route_revision_id: revisionId,
  bounds: [...bounds],
  overview: [line],
  start,
  finish,
  transport_mode: 'foot',
};
const context = { route_id: routeId, route_revision_id: revisionId };
const scheme = { ...context, points: [], tracks: [] };
const full = { ...scheme, availability: 'available' as const, trip_type: 'foot' as const };

function setup() {
  vi.resetAllMocks();
  const scope = effectScope();
  const schemeVisible = ref(false);
  const restoreSelection = ref(false);
  const selection = ref<EditSelection | null>(null);
  const apply = vi.fn();
  const fail = vi.fn();
  const changed = vi.fn();
  const restricted = vi.fn();
  const model = scope.run(() => useRouteDraftViewport({
    schemeVisible,
    restoreSelection,
    selection,
    apply,
    fail,
    changed,
    restricted,
  }))!;
  model.show(overview);
  return {
    scope,
    model,
    schemeVisible,
    restoreSelection,
    selection,
    apply,
    fail,
    changed,
    restricted,
  };
}

it('reads the compact scheme for a remembered selection while the scheme is hidden', async () => {
  const { scope, model, restoreSelection, schemeVisible } = setup();
  try {
    api.getRouteScheme.mockResolvedValue(scheme);
    await nextTick();
    expect(api.getRouteScheme).not.toHaveBeenCalled();

    restoreSelection.value = true;
    await vi.waitFor(() => expect(model.scheme.value).toEqual(scheme));
    restoreSelection.value = false;
    schemeVisible.value = true;
    await nextTick();

    expect(api.getRouteScheme).toHaveBeenCalledTimes(1);
    expect(api.getRoute).not.toHaveBeenCalled();
  }
  finally {
    scope.stop();
  }
});

it('reuses the full day profile snapshot only if it matches the overview revision', async () => {
  const { scope, model, apply } = setup();
  const action = vi.fn();
  try {
    api.getRoute.mockResolvedValue(full);
    await model.prepareEdit(action, { ...full, route_revision_id: 'outdated' });
    expect(api.getRoute).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenCalledWith(full);
    expect(action).toHaveBeenCalledWith(full);
    model.show(overview);

    await model.prepareEdit(action, full);
    expect(api.getRoute).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenCalledTimes(2);
    expect(action).toHaveBeenCalledTimes(2);
  }
  finally {
    scope.stop();
  }
});

it('keeps the overview when a hidden scheme temporarily fails and retries on opening the scheme', async () => {
  const { scope, model, restoreSelection, schemeVisible, fail } = setup();
  try {
    api.getRouteScheme.mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce(scheme);
    restoreSelection.value = true;
    await vi.waitFor(() => expect(api.getRouteScheme).toHaveBeenCalledTimes(1));
    await nextTick();

    expect(model.overview.value).toEqual(overview);
    expect(fail).not.toHaveBeenCalled();
    schemeVisible.value = true;
    await vi.waitFor(() => expect(model.scheme.value).toEqual(scheme));
    expect(api.getRouteScheme).toHaveBeenCalledTimes(2);
    expect(api.getRoute).not.toHaveBeenCalled();
  }
  finally {
    scope.stop();
  }
});

it('opens the overview immediately and reads the scheme and viewport without the editable snapshot', async () => {
  const { scope, model, schemeVisible } = setup();
  try {
    api.getRouteScheme.mockResolvedValue(scheme);
    const track = {
      track_id: 'track',
      geometry: line,
      transport_mode: 'foot',
      distance_m: 850,
      dashed: true,
    };
    api.getRouteGeometry
      .mockResolvedValueOnce({
        ...context,
        coverage: bounds,
        points: [],
        tracks: [{ ...track, part: 0 }],
        next_cursor: 'page-two',
      })
      .mockResolvedValueOnce({
        ...context,
        coverage: bounds,
        points: [],
        tracks: [{ ...track, part: 1 }],
        next_cursor: null,
      });
    expect(model.points.value.map(item => item.id)).toEqual([start.point_id, finish.point_id]);
    expect(model.tracks.value).toHaveLength(1);
    expect(api.getRoute).not.toHaveBeenCalled();
    await nextTick();
    expect(api.getRouteScheme).not.toHaveBeenCalled();
    schemeVisible.value = true;
    model.observe(frame);
    await vi.waitFor(() => expect(model.tracks.value).toMatchObject([{ id: 'track', dashed: true }, { id: 'track', dashed: true }]));
    expect(model.scheme.value).toEqual(scheme);
    expect(api.getRouteGeometry.mock.calls.map(call => call[3])).toEqual([undefined, 'page-two']);
    model.observe({ ...frame, zoom: 16.5 });
    await nextTick();
    expect(api.getRouteGeometry).toHaveBeenCalledTimes(2);
    expect(api.getRoute).not.toHaveBeenCalled();
  }
  finally {
    scope.stop();
  }
});

it('keeps the selected scheme point on the overview and deduplicates it in a viewport packet', async () => {
  const { scope, model, schemeVisible, selection } = setup();
  try {
    const point = { point_id: 'intermediate', position: { lon: 84.95, lat: 56.45 }, name: 'Середина' };
    api.getRouteScheme.mockResolvedValue({ ...scheme, points: [point] });
    api.getRouteGeometry.mockResolvedValue({
      ...context,
      coverage: bounds,
      points: [{ ...point, position: [point.position.lon, point.position.lat] }],
      tracks: [],
      next_cursor: null,
    });
    schemeVisible.value = true;
    await vi.waitFor(() => expect(model.scheme.value?.points).toEqual([point]));
    selection.value = { type: 'point', id: point.point_id };
    expect(model.points.value.map(item => item.id)).toEqual([start.point_id, point.point_id, finish.point_id]);
    model.observe(frame);
    await vi.waitFor(() => expect(model.tracks.value).toEqual([]));
    expect(model.points.value.map(item => item.id)).toEqual([start.point_id, point.point_id, finish.point_id]);
    model.resetViewport();
    expect(model.points.value.map(item => item.id)).toEqual([start.point_id, point.point_id, finish.point_id]);
  }
  finally {
    scope.stop();
  }
});

it('highlights all ordered fragments of a selected track without reading the draft or connecting date-line ends', async () => {
  const { scope, model, selection } = setup();
  try {
    const trackId = 'long-track';
    const world = [-180, -90, 180, 90];
    const first = [[179, 56], [180, 56]];
    const second = [[-180, 56], [-179, 56]];
    api.getRouteGeometry.mockImplementation(async (_routeId, _revision, _frame, cursor) => ({
      ...context,
      coverage: world,
      points: [],
      tracks: [{
        track_id: trackId,
        part: cursor ? 0 : 1,
        geometry: { type: 'LineString', coordinates: cursor ? first : second },
      }],
      next_cursor: cursor ? null : 'page-two',
    }));
    selection.value = { type: 'track', id: trackId };
    await vi.waitFor(() => expect(model.selectedTrack.value).toEqual({ id: trackId, fragments: [first, second] }));
    expect(api.getRouteGeometry.mock.calls.map(call => [call[2], call[3], call[5]])).toEqual([
      [{ bounds: world, zoom: 0 }, undefined, trackId],
      [{ bounds: world, zoom: 0 }, 'page-two', trackId],
    ]);
    expect(api.getRoute).not.toHaveBeenCalled();
  }
  finally {
    scope.stop();
  }
});

it('retries the highlight of a remembered track when it is selected again after a temporary error', async () => {
  const { scope, model, restoreSelection, selection, fail } = setup();
  try {
    const id = 'remembered-track';
    api.getRouteScheme.mockResolvedValue(scheme);
    api.getRouteGeometry.mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce({
      ...context,
      coverage: [-180, -90, 180, 90],
      points: [],
      tracks: [{ track_id: id, part: 0, geometry: line }],
      next_cursor: null,
    });

    restoreSelection.value = true;
    selection.value = { type: 'track', id };
    restoreSelection.value = false;
    await setImmediate();
    expect(model.overview.value).toEqual(overview);
    expect(api.getRouteGeometry).toHaveBeenCalledTimes(1);
    expect(fail).not.toHaveBeenCalled();

    model.retryTrackHighlight(id);
    await vi.waitFor(() => expect(model.selectedTrack.value).toEqual({ id, fragments: [line.coordinates] }));
    model.retryTrackHighlight(id);
    expect(api.getRouteGeometry).toHaveBeenCalledTimes(2);
  }
  finally {
    scope.stop();
  }
});

it('aborts a pending track highlight when selecting a point instead', async () => {
  const { scope, model, selection, fail } = setup();
  try {
    const response = Promise.withResolvers<typeof scheme>();
    api.getRouteGeometry.mockReturnValueOnce(response.promise);
    selection.value = { type: 'track', id: 'previous-track' };
    await nextTick();
    const firstSignal = api.getRouteGeometry.mock.calls[0]?.[4];
    selection.value = { type: 'point', id: start.point_id };
    expect(firstSignal?.aborted).toBe(true);
    response.resolve(scheme);
    await nextTick();
    expect(model.selectedTrack.value).toBeUndefined();
    expect(fail).not.toHaveBeenCalled();
  }
  finally {
    scope.stop();
  }
});

it('aborts a pending scheme read when the day changes and ignores its late response', async () => {
  const { scope, model, schemeVisible, fail } = setup();
  try {
    const response = Promise.withResolvers<typeof scheme>();
    const next = { ...overview, route_id: 'another-day' };
    const nextScheme = { ...scheme, route_id: next.route_id };
    api.getRouteScheme.mockReturnValueOnce(response.promise).mockResolvedValueOnce(nextScheme);
    schemeVisible.value = true;
    await nextTick();
    const firstSignal = api.getRouteScheme.mock.calls[0]?.[2];
    model.show(next);
    expect(firstSignal?.aborted).toBe(true);
    response.resolve(scheme);
    await vi.waitFor(() => expect(model.scheme.value).toEqual(nextScheme));
    expect(fail).not.toHaveBeenCalled();
  }
  finally {
    scope.stop();
  }
});

it('opens editing after one full read of the displayed revision and blocks duplicate actions', async () => {
  const { scope, model, apply } = setup();
  try {
    const response = Promise.withResolvers<typeof full>();
    api.getRoute.mockReturnValue(response.promise);
    const edit = vi.fn();
    const duplicate = vi.fn();
    const pending = model.prepareEdit(edit);
    await model.prepareEdit(duplicate);
    expect(model.preparing.value).toBe(true);
    expect(api.getRoute).toHaveBeenCalledExactlyOnceWith(routeId, expect.any(AbortSignal));
    expect(apply).not.toHaveBeenCalled();
    response.resolve(full);
    await pending;
    expect(apply).toHaveBeenCalledExactlyOnceWith(full);
    expect(edit).toHaveBeenCalledExactlyOnceWith(full);
    expect(duplicate).not.toHaveBeenCalled();
    expect(model.overview.value).toBeUndefined();
  }
  finally {
    scope.stop();
  }
});

it('hides stale geometry and never runs the first edit against a different revision', async () => {
  const { scope, model, apply, changed } = setup();
  try {
    api.getRoute.mockResolvedValue({ ...full, route_revision_id: 'new' });
    const edit = vi.fn();
    await model.prepareEdit(edit);
    expect(apply).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
    expect(changed).toHaveBeenCalledOnce();
    expect(model.points.value).toEqual([]);
    expect(model.tracks.value).toEqual([]);
  }
  finally {
    scope.stop();
  }
});

it('ignores the full snapshot if its day was replaced while the request was pending', async () => {
  const { scope, model, apply, changed, fail } = setup();
  try {
    const response = Promise.withResolvers<typeof full>();
    api.getRoute.mockReturnValue(response.promise);
    const edit = vi.fn();
    const pending = model.prepareEdit(edit);
    const next = { ...overview, route_id: 'another-day' };
    model.show(next);
    expect(api.getRoute.mock.calls[0]?.[1].aborted).toBe(true);
    response.resolve(full);
    await pending;
    expect(model.overview.value).toEqual(next);
    expect(apply).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  }
  finally {
    scope.stop();
  }
});

it('cancels opening the form while keeping the current overview', async () => {
  const { scope, model, apply } = setup();
  try {
    const response = Promise.withResolvers<typeof full>();
    api.getRoute.mockReturnValue(response.promise);
    const edit = vi.fn();
    const pending = model.prepareEdit(edit);
    model.cancelEdit();
    expect(api.getRoute.mock.calls[0]?.[1].aborted).toBe(true);
    response.resolve(full);
    await pending;
    expect(model.preparing.value).toBe(false);
    expect(model.overview.value).toEqual(overview);
    expect(apply).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
  }
  finally {
    scope.stop();
  }
});

it('drops the overview and the loaded scheme after a dependency becomes restricted', async () => {
  const { scope, model, schemeVisible, apply, restricted } = setup();
  try {
    api.getRouteScheme.mockResolvedValue(scheme);
    schemeVisible.value = true;
    await vi.waitFor(() => expect(model.scheme.value).toEqual(scheme));
    const denied = { ...context, availability: 'geometry_restricted' };
    api.getRoute.mockResolvedValue(denied);
    const edit = vi.fn();
    await model.prepareEdit(edit);
    expect(model.scheme.value).toBeUndefined();
    expect(model.tracks.value).toEqual([]);
    expect(apply).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
    expect(restricted).toHaveBeenCalledExactlyOnceWith(denied);
  }
  finally {
    scope.stop();
  }
});
