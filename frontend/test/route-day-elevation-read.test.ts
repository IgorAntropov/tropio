import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  shallowRef,
} from 'vue';
import { useRouteDayElevation } from '../src/pages/route-editor/model/use-route-day-elevation';
import type {
  ReadableRouteDraft,
  RouteDraft,
} from '../src/shared/api';

const api = vi.hoisted(() => ({ getRoute: vi.fn() }));
vi.mock('@fsd/features/edit-route', () => import('../src/features/edit-route/editor-errors'));
vi.mock('@fsd/shared/api', async () => ({
  ...await import('../src/shared/api'),
  editorApi: api,
}));

const current = { route_id: 'route', route_revision_id: 'one' };
const track: ReadableRouteDraft['tracks'][number] = {
  track_id: 'track',
  start_point_id: 'a',
  end_point_id: 'b',
  status: 'ready',
  geometry: { type: 'LineString', coordinates: [[84, 56], [84.1, 56]] },
  transport_mode: 'foot',
  build_mode: 'straight',
  distance_m: 100,
  min_elevation_m: null,
  max_elevation_m: null,
  ascent_m: null,
  descent_m: null,
};
const saved: ReadableRouteDraft = {
  ...current,
  availability: 'available',
  trip_type: 'foot',
  points: [],
  tracks: [track],
};

function setup(initial: typeof current | ReadableRouteDraft) {
  const route = shallowRef<typeof current | ReadableRouteDraft | undefined>(initial);
  const scope = effectScope();
  const changed = vi.fn();
  const denied = vi.fn();
  const model = scope.run(() => useRouteDayElevation(route, { changed, denied }))!;
  return {
    model,
    route,
    changed,
    denied,
    stop: () => scope.stop(),
  };
}

beforeEach(() => api.getRoute.mockReset());

it('uses an available saved snapshot without requesting its geometry again', async () => {
  const { model, stop } = setup(saved);
  await model.open();
  expect(api.getRoute).not.toHaveBeenCalled();
  expect(model.state.value).toMatchObject({ status: 'ready', tracks: [{ distance_m: 100 }] });
  stop();
});

it('requests a full snapshot only after an overview user opens the day profile', async () => {
  const { model, stop } = setup(current);
  const result = Promise.withResolvers<RouteDraft>();
  api.getRoute.mockReturnValue(result.promise);
  expect(api.getRoute).not.toHaveBeenCalled();
  const request = model.open();
  expect(model.state.value?.status).toBe('loading');
  expect(api.getRoute).toHaveBeenCalledWith(current.route_id, expect.any(AbortSignal));
  result.resolve(saved);
  await request;
  expect(model.state.value).toMatchObject({ status: 'ready', tracks: [{ distance_m: 100 }] });
  stop();
});

it('forgets a pending profile when the route changes and ignores a late reply', async () => {
  const { model, route, stop } = setup(current);
  const result = Promise.withResolvers<RouteDraft>();
  api.getRoute.mockReturnValue(result.promise);
  const request = model.open();
  const signal = api.getRoute.mock.calls[0]?.[1] as AbortSignal;
  route.value = { route_id: 'next-day', route_revision_id: 'two' };
  expect(signal.aborted).toBe(true);
  result.resolve(saved);
  await request;
  expect(model.state.value).toBeNull();
  stop();
});

it('keeps the profile open while applying a matching day elevation result', async () => {
  const { model, route, stop } = setup(saved);
  const next = { ...saved, route_revision_id: 'two' };
  await model.open();

  model.applyCalculation('one', next);
  route.value = next;
  expect(model.state.value?.status).toBe('ready');
  expect(model.calculation.value).toBe('updated');

  route.value = { route_id: 'next-day', route_revision_id: 'two' };
  model.applyCalculation('one', saved);
  expect(model.state.value).toBeNull();
  expect(model.calculation.value).toBeUndefined();
  stop();
});

it('keeps the saved profile visible when the day has no elevation data', async () => {
  const { model, stop } = setup(saved);
  await model.open();
  model.applyCalculation('one', saved);
  expect(model.state.value?.status).toBe('ready');
  expect(model.calculation.value).toBe('no-data');
  stop();
});

it('asks the editor to refresh the overview when the server revision changed', async () => {
  const { model, changed, stop } = setup(current);
  api.getRoute.mockResolvedValue({ ...saved, route_revision_id: 'two' });
  await model.open();
  expect(changed).toHaveBeenCalledOnce();
  expect(model.state.value).toBeNull();
  stop();
});

it('clears the panel and notifies the editor when a linked point restricts the route', async () => {
  const { model, denied, stop } = setup(current);
  api.getRoute.mockResolvedValue({ ...current, availability: 'geometry_restricted' });
  await model.open();
  expect(denied).toHaveBeenCalledOnce();
  expect(model.state.value).toBeNull();
  stop();
});

it('allows a retry after a transient failure without a stale profile', async () => {
  const { model, denied, stop } = setup(current);
  api.getRoute.mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(saved);
  await model.open();
  expect(model.state.value).toMatchObject({ status: 'error' });
  expect(denied).not.toHaveBeenCalled();
  await model.open();
  expect(model.state.value).toMatchObject({ status: 'ready' });
  stop();
});
