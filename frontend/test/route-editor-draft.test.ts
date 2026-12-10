import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  addPoint,
  applySavedText,
  draftType,
  fromServer,
  movePoint,
  removePoint,
  routeGaps,
  routeTextChanges,
  toReplaceCommand,
  updateTrack,
} from '../src/features/edit-route/route-draft';
import type { WorkingRoute } from '../src/features/edit-route/route-draft';
import { useRouteEditor } from '../src/features/edit-route/use-route-editor';
import type {
  ReadableRouteDraft,
  Track,
} from '../src/shared/api';

vi.mock('@fsd/shared/api', () => import('../src/shared/api'));

const A = { lon: 84.95, lat: 56.48 };
const B = { lon: 84.96, lat: 56.49 };
const C = { lon: 84.97, lat: 56.50 };

const elevation: NonNullable<Track['elevation_profile']> = {
  ascent_m: 12,
  descent_m: 0,
  min_elevation_m: 100,
  max_elevation_m: 112,
  profile: [{ distance_m: 0, elevation_m: 100 }, { distance_m: 1256, elevation_m: 112 }],
  source: 'copernicus-dem-glo-30-public',
  version: 'pilot',
  covered_distance_m: 1256,
  vertical_datum: 'EGM2008',
  method: 'test',
};

function confirmedRoute(geometryPreserved?: boolean): ReadableRouteDraft {
  return {
    availability: 'available',
    route_id: 'route',
    route_revision_id: 'one',
    trip_type: 'foot',
    points: [{ point_id: 'a', position: A }, { point_id: 'b', position: B }],
    tracks: [{
      track_id: 'ab',
      start_point_id: 'a',
      end_point_id: 'b',
      transport_mode: 'foot',
      build_mode: 'straight',
      status: 'ready',
      geometry: { type: 'LineString', coordinates: [[A.lon, A.lat], [B.lon, B.lat]] },
      distance_m: 1256,
      ascent_m: 12,
      descent_m: 0,
      min_elevation_m: 100,
      max_elevation_m: 112,
      elevation_profile: elevation,
      geometry_preserved: geometryPreserved,
    }],
  };
}

function savedRoute(geometryPreserved?: boolean) {
  return fromServer(confirmedRoute(geometryPreserved));
}

describe('route editor working draft', () => {
  it('keeps rejected track attributes from being displaced by another edit', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(null, { status: 429 }));
    vi.stubGlobal('fetch', request);
    try {
      const editor = useRouteEditor(() => 'route', () => 'csrf');
      editor.resetDraft(confirmedRoute());
      await editor.changeTrack({
        id: 'ab',
        build_mode: 'straight',
        transport_mode: 'foot',
        difficulty: 'hard',
      });
      await editor.updatePoint({
        id: 'a',
        position: A,
        name: 'Начало',
        description: '',
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(editor.draft.value.tracks[0]?.difficulty).toBe('hard');
      expect(editor.canDiscardTrackAttributes.value).toBe(true);
      await editor.retry();
      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls[1]?.[1]).toMatchObject({
        method: 'PATCH',
        body: request.mock.calls[0]?.[1]?.body,
      });
      const commandKey = (index: number) => new Headers(request.mock.calls[index]?.[1]?.headers).get('idempotency-key');
      expect(commandKey(1)).toBe(commandKey(0));
      editor.discardTrackAttributes();
      expect(editor.canEdit.value).toBe(true);
      expect(editor.draft.value.tracks[0]?.difficulty).toBeUndefined();
    }
    finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps an unconfirmed save pending if its retry is rate limited', async () => {
    const request = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Connection lost'))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    vi.stubGlobal('fetch', request);
    try {
      const editor = useRouteEditor(() => 'route', () => 'csrf');
      editor.resetDraft(confirmedRoute());
      await editor.changeTrack({
        id: 'ab',
        build_mode: 'straight',
        transport_mode: 'foot',
        difficulty: 'hard',
      });
      await editor.retry();

      expect(request).toHaveBeenCalledTimes(2);
      expect(editor.canDiscardTrackAttributes.value).toBe(false);
      expect(editor.canEdit.value).toBe(false);
      expect(editor.draft.value.tracks[0]?.difficulty).toBe('hard');
    }
    finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses the track endpoint ids after a gap and saves the real pair positions', () => {
    const ab = savedRoute().tracks[0]!;
    const points = [
      { point_id: 'a', position: A },
      { point_id: 'b', position: B },
      { point_id: 'c', position: C },
      { point_id: 'd', position: { lon: 84.98, lat: 56.51 } },
    ];
    const cd = {
      ...ab,
      track_id: 'cd',
      start_point_id: 'c',
      end_point_id: 'd',
    };
    const route = { points, tracks: [ab, cd] };
    const moved = movePoint(route, 'c', { lon: 85, lat: 56 });
    expect(moved.tracks[0]).toBe(ab);
    expect(moved.tracks[1]?.coordinates).toEqual([[85, 56], [84.98, 56.51]]);
    expect(routeGaps(moved)).toEqual([{ startPointId: 'b', endPointId: 'c' }]);
    expect(toReplaceCommand(moved, null).tracks.map(track => track.start_point_index)).toEqual([0, 2]);
    const changed = updateTrack(route, 'cd', { build_mode: 'automatic', transport_mode: 'car', name: '' });
    expect(changed.tracks[1]?.coordinates).toEqual([[C.lon, C.lat], [84.98, 56.51]]);
    const removed = removePoint(route, 'b', 'ac');
    expect(removed.tracks).toEqual([cd]);
    expect(routeGaps(removed)).toEqual([{ startPointId: 'a', endPointId: 'c' }]);
  });

  it('keeps ferry geometry in the model and excludes it from public replacement commands', () => {
    const regular = savedRoute();
    const draft: WorkingRoute = {
      ...regular,
      tracks: regular.tracks.map(track => ({ ...track, transport_mode: 'ferry', build_mode: 'verified' })),
    };
    expect(draftType(draft)).toBe('ferry');
    expect(() => toReplaceCommand(draft, null)).toThrow();
    expect(toReplaceCommand({ points: [], tracks: [] }, null).tracks).toEqual([]);
  });

  it('keeps saved geometry through text and setting changes and clears it when an endpoint moves', () => {
    const route = savedRoute(true);
    const track = route.tracks[0]!;
    const named = updateTrack(route, track.track_id, { build_mode: 'straight', transport_mode: 'foot', name: 'Подъём' });
    expect(named.tracks[0]).toMatchObject({ geometry_preserved: true, coordinates: track.coordinates });
    const updated = updateTrack(named, track.track_id, { build_mode: 'automatic', transport_mode: 'car' });
    expect(updated.tracks[0]).toMatchObject({
      geometry_preserved: true,
      build_mode: 'automatic',
      transport_mode: 'car',
      coordinates: track.coordinates,
      elevation_profile: elevation,
    });
    expect(movePoint(updated, 'b', C).tracks[0]?.geometry_preserved).toBeUndefined();
  });

  it('marks an explicit rebuild when the saved route settings have not changed', () => {
    const route = savedRoute(true);
    const patch = { build_mode: 'straight', transport_mode: 'foot' } as const;
    expect(updateTrack(route, 'ab', patch, true).tracks[0]).toMatchObject({
      geometry_preserved: undefined,
      rebuild_preserved_geometry: true,
    });
    expect(updateTrack(savedRoute(false), 'ab', patch, true).tracks[0]?.rebuild_preserved_geometry).toBeUndefined();
  });

  it('discards the saved elevation profile when a track endpoint moves', () => {
    const route = savedRoute();
    expect(movePoint(route, 'b', C).tracks[0]?.elevation_profile).toBeUndefined();
    expect(route.tracks[0]?.elevation_profile).toEqual(elevation);
  });

  it('keeps elevation for a text edit and discards it when the track needs recalculation', () => {
    const route = savedRoute();
    const named = updateTrack(route, 'ab', { build_mode: 'straight', transport_mode: 'foot', name: 'Подъём' });
    expect(named.tracks[0]?.elevation_profile).toEqual(elevation);
    const changed = updateTrack(named, 'ab', { build_mode: 'automatic', transport_mode: 'foot' });
    expect(changed.tracks[0]?.elevation_profile).toBeUndefined();
    expect(changed.tracks[0]?.ascent_m).toBeUndefined();
  });

  it('keeps the first point local and sends an ordered mixed route with no local identifier', () => {
    const empty: WorkingRoute = { points: [], tracks: [] };
    const first = addPoint(empty, A, 'a', 'unused', 'automatic', 'car');
    expect(first.tracks).toHaveLength(0);
    const second = addPoint(first, B, 'b', 'ab', 'automatic', 'car');
    const mixed = addPoint(second, C, 'c', 'bc', 'straight', 'foot');
    expect(draftType(mixed)).toBe('combined');
    expect(toReplaceCommand(mixed, null)).toEqual({
      route_revision_id: null,
      points: [{ position: A }, { position: B }, { position: C }],
      tracks: [{ build_mode: 'automatic', transport_mode: 'car' }, { build_mode: 'straight', transport_mode: 'foot' }],
    });
  });

  it('updates both neighboring provisional lines without altering the original snapshot', () => {
    const route = addPoint(addPoint(addPoint({ points: [], tracks: [] }, A, 'a', '', 'straight', 'foot'),
      B, 'b', 'ab', 'straight', 'foot'), C, 'c', 'bc', 'straight', 'foot');
    const next = { lon: 84.955, lat: 56.495 };
    const moved = movePoint(route, 'b', next);
    expect(route.points[1]?.position).toEqual(B);
    expect(moved.tracks[0]?.coordinates.at(-1)).toEqual([next.lon, next.lat]);
    expect(moved.tracks[1]?.coordinates[0]).toEqual([next.lon, next.lat]);
    expect(removePoint(moved, 'b', 'ac').tracks).toMatchObject([{ track_id: 'ac', start_point_id: 'a', end_point_id: 'c' }]);
  });

  it('sends point schedules through text edits and geometry saves, with explicit clearing', () => {
    const target = { kind: 'point' as const, id: 'a' };
    const schedule = { local_date: null, local_time: '23:30:15', timezone: 'Asia/Tomsk' };
    const original = {
      availability: 'available' as const,
      route_id: 'route',
      route_revision_id: 'one',
      trip_type: null,
      points: [{ point_id: 'a', position: A }],
      tracks: [],
    };
    const changed = { ...fromServer(original), points: [{ ...original.points[0]!, schedule }] };
    expect(routeTextChanges(original, changed, target)).toEqual({ schedule });

    const confirmed = applySavedText(original, {
      route_id: 'route',
      route_revision_id: 'two',
      target,
      changes: { schedule },
    });
    expect(confirmed.points[0]?.schedule).toEqual(schedule);
    const moved = movePoint(fromServer(confirmed), 'a', B);
    expect(toReplaceCommand(moved, confirmed).points[0]).toEqual({ point_id: 'a', position: B, schedule });

    const cleared = { ...fromServer(confirmed), points: [{ ...confirmed.points[0]!, schedule: null }] };
    expect(routeTextChanges(confirmed, cleared, target)).toEqual({ schedule: null });
    expect(toReplaceCommand(cleared, confirmed).points[0]?.schedule).toBeNull();
    expect(applySavedText(confirmed, {
      route_id: 'route',
      route_revision_id: 'three',
      target,
      changes: { schedule: null },
    }).points[0]).toEqual({ point_id: 'a', position: A });
  });

  it('saves and clears manual track attributes with the compact draft update', () => {
    const target = { kind: 'track', id: 'ab' } as const;
    const previous = confirmedRoute();
    const edit = updateTrack(fromServer(previous), 'ab', {
      build_mode: 'straight',
      transport_mode: 'foot',
      difficulty: 'medium',
      surface_override: 'forest',
    });
    const changes = routeTextChanges(previous, edit, target);
    expect(changes).toEqual({ difficulty: 'medium', surface_override: 'forest' });
    const saved = applySavedText(previous, {
      route_id: 'route',
      route_revision_id: 'two',
      target,
      changes: changes!,
    });
    expect(saved.route_revision_id).toBe('two');
    expect(saved.tracks[0]).toMatchObject({
      difficulty: 'medium',
      surface_override: 'forest',
      geometry: previous.tracks[0]!.geometry,
      elevation_profile: elevation,
    });
    const clearing = updateTrack(fromServer(saved), 'ab', {
      build_mode: 'straight',
      transport_mode: 'foot',
      difficulty: null,
    });
    expect(routeTextChanges(saved, clearing, target)).toEqual({ difficulty: null });
    expect(toReplaceCommand(clearing, saved).tracks[0]).toEqual({
      track_id: 'ab',
      build_mode: 'straight',
      transport_mode: 'foot',
    });
    expect(applySavedText(saved, {
      route_id: 'route',
      route_revision_id: 'three',
      target,
      changes: { difficulty: null },
    }).tracks[0]).toMatchObject({ difficulty: null, surface_override: 'forest' });
  });
});
