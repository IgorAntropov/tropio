import {
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  nextTick,
  ref,
  shallowRef,
} from 'vue';
import type { PublicTripRouteOverview } from '../src/shared/api/public-route';
import { useTripViewport } from '../src/entities/public-trip/trip-viewport';
import { readViewportGeometry } from '../src/entities/public-trip/trip-viewport-packets';
import {
  mapBoundsContain,
  mapBoundsIntersect,
  normalizeMapBounds,
} from '../src/shared/map/viewport';

const viewport = { bounds: [178, 54, -178, 57] as const, zoom: 16 };
const coverage = [177, 53, -177, 58] as const;
const point = { point_id: 'point', position: [179, 55] as [number, number], name: null };
const track = {
  track_id: 'crossing',
  geometry: { type: 'LineString' as const, coordinates: [[179, 55], [180, 55]] as [number, number][] },
  transport_mode: 'foot' as const,
  distance_m: 130,
};

const api = vi.hoisted(() => ({ geometry: vi.fn(), scheme: vi.fn(), track: vi.fn() }));
vi.mock('@fsd/shared/api', () => ({ publicRouteApi: api, readFailureStatus: (error: { status?: number }) => error.status ?? 503 }));
vi.mock('@fsd/shared/map', () => import('../src/shared/map/viewport'));

function overview(published: string): PublicTripRouteOverview {
  return {
    trip_id: 'trip',
    publication_id: published,
    admission_mode: 'request',
    title: 'Route view',
    start_date: '2027-01-01',
    end_date: '2027-01-02',
    difficulty: 'easy',
    free_capacity: 3,
    trip_type: 'foot',
    day_count: 2,
    confirmed_participants: 0,
    applications_open: true,
    lifecycle: 'planned',
    description: '',
    start: { lon: 179, lat: 55 },
    pois: [],
    route_count: 2,
    total_distance_m: 130,
    organizer: null,
    days: [1, 2].map(position => ({
      position,
      local_date: `2027-01-0${position}`,
      description: '',
      route_id: `route-${position}`,
      route_revision_id: `revision-${position}`,
      bounds: [...coverage],
      start: [179, 55],
      finish: [-179, 56],
      overview: [track.geometry],
    })),
  };
}

function setup() {
  vi.resetAllMocks();
  const scope = effectScope();
  const trip = shallowRef(overview('current'));
  const day = ref(0);
  const segment = ref('');
  const schemeVisible = ref(false);
  const fail = vi.fn();
  const model = scope.run(() => useTripViewport({
    trip,
    day,
    segment,
    schemeVisible,
    mapVisible: ref(true),
    sessionKey: ref(undefined),
    fail,
  }))!;
  return {
    scope,
    trip,
    day,
    segment,
    schemeVisible,
    fail,
    model,
  };
}

it('normalizes a wrapped camera and tests coverage and day intersection across the date line', () => {
  expect(normalizeMapBounds([178, 54, 182, 57])).toEqual(viewport.bounds);
  expect(normalizeMapBounds([590, 54, 980, 57])).toEqual([-180, 54, 180, 57]);
  expect(mapBoundsContain(coverage, viewport.bounds)).toBe(true);
  expect(mapBoundsContain(coverage, [178, 54, 178.5, 57])).toBe(true);
  expect(mapBoundsContain(coverage, [-179, 54, 179, 57])).toBe(false);
  expect(mapBoundsIntersect(viewport.bounds, [-179, 55, -176, 56])).toBe(true);
  expect(mapBoundsIntersect(viewport.bounds, [-176, 55, -160, 56])).toBe(false);
});

it('collects all pages of a coverage and preserves the track IDs of distinct fragments', async () => {
  const packet = {
    publication_id: 'publication',
    route_id: 'route',
    route_revision_id: 'revision',
    coverage: [...coverage] as [number, number, number, number],
  };
  const reader = vi.fn()
    .mockResolvedValueOnce({
      ...packet,
      points: [point],
      tracks: [{ ...track, part: 0 }],
      next_cursor: 'continue',
    })
    .mockResolvedValueOnce({
      ...packet,
      points: [],
      tracks: [{ ...track, part: 1 }],
      next_cursor: null,
    });
  const signal = new AbortController().signal;
  const request = {
    trip_id: 'trip',
    publication_id: 'publication',
    route_id: 'route',
    route_revision_id: 'revision',
  };
  expect(await readViewportGeometry(request, viewport, signal, reader)).toMatchObject({
    ...packet,
    points: [point],
    tracks: [{ track_id: 'crossing', part: 0 }, { track_id: 'crossing', part: 1 }],
    next_cursor: null,
  });
  expect(reader.mock.calls).toEqual([[request, viewport, undefined, signal], [request, viewport, 'continue', signal]]);
});

it('rejects fragments with a stale publication or inconsistent paging coverage', async () => {
  const request = {
    trip_id: 'trip',
    publication_id: 'publication',
    route_id: 'route',
    route_revision_id: 'revision',
  };
  const packet = {
    ...request,
    coverage: [...coverage],
    points: [],
    tracks: [],
    next_cursor: 'continue',
  };
  const reader = vi.fn().mockResolvedValueOnce(packet).mockResolvedValueOnce({ ...packet, coverage: [175, 53, -177, 58] });
  const signal = new AbortController().signal;
  await expect(readViewportGeometry(request, viewport, signal, reader)).rejects.toMatchObject({ status: 503 });
  reader.mockResolvedValueOnce({ ...packet, publication_id: 'stale' });
  await expect(readViewportGeometry(request, viewport, signal, reader)).rejects.toMatchObject({ status: 503 });
});

it('reuses the coverage, selects the original track and rereads its day without reframing', async () => {
  const { scope, day, model, schemeVisible } = setup();
  try {
    api.geometry.mockImplementation(async context => ({
      ...context,
      coverage,
      points: [point],
      tracks: [{ ...track, track_id: context.route_id + ':crossing', part: 0 }],
      next_cursor: null,
    }));
    api.scheme.mockImplementation(async context => ({ ...context, points: [point], tracks: [] }));
    api.track.mockImplementation(async (context, id) => ({ ...context, ...track, track_id: id }));
    expect(model.tracks.value.map(item => item.id)).toEqual(['overview:route-1:0', 'overview:route-2:0']);
    await nextTick();
    expect(api.geometry).not.toHaveBeenCalled();
    expect(api.scheme).not.toHaveBeenCalled();
    model.observe(viewport);
    await vi.waitFor(() => expect(model.tracks.value.map(item => item.id)).toEqual(['route-1:crossing', 'route-2:crossing']));
    model.observe({ bounds: [178.2, 54, -178.2, 57], zoom: 16.4 });
    await nextTick();
    expect(api.geometry).toHaveBeenCalledTimes(2);
    model.select({ kind: 'track', id: 'route-2:crossing' });
    expect(day.value).toBe(2);
    expect(model.keepCamera.value).toBe(true);
    expect(model.selection.value?.id).toBe('route-2:crossing');
    await vi.waitFor(() => expect(model.selectedTrack.value?.id).toBe('route-2:crossing'));
    await vi.waitFor(() => expect(model.tracks.value.map(item => item.id)).toEqual(['route-2:crossing']));
    expect(api.geometry).toHaveBeenCalledTimes(3);
    expect(api.track).toHaveBeenCalledWith(expect.objectContaining({ route_id: 'route-2' }), 'route-2:crossing', expect.any(AbortSignal));
    expect(api.scheme).not.toHaveBeenCalled();
    schemeVisible.value = true;
    await vi.waitFor(() => expect(model.scheme.value?.route_id).toBe('route-2'));
  }
  finally {
    scope.stop();
  }
});

it('drops a late result after changing days and reports a failure only for the current publication', async () => {
  const { scope, trip, day, model, fail } = setup();
  try {
    let reply: (value: unknown) => void = () => {};
    api.geometry.mockImplementationOnce(() => new Promise(resolve => reply = resolve));
    day.value = 1;
    model.observe(viewport);
    await nextTick();
    const [first, , , signal] = api.geometry.mock.calls[0]!;
    day.value = 2;
    expect(signal.aborted).toBe(true);
    reply({
      ...first,
      coverage,
      points: [point],
      tracks: [{ ...track, part: 0 }],
      next_cursor: null,
    });
    await nextTick();
    expect(model.tracks.value.map(item => item.id)).toEqual(['overview:route-2:0']);
    expect(fail).not.toHaveBeenCalled();
    api.geometry.mockRejectedValueOnce({ status: 404 });
    trip.value = overview('replacement');
    model.observe(viewport);
    await vi.waitFor(() => expect(fail).toHaveBeenCalledExactlyOnceWith(404));
    expect(api.geometry.mock.calls[1]![0].publication_id).toBe('replacement');
    expect(model.points.value).toEqual([]);
  }
  finally {
    scope.stop();
  }
});
