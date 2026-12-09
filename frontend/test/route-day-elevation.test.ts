import {
  expect,
  it,
} from 'vitest';
import type { Track } from '../src/shared/api';
import { dayElevationProfile } from '../src/widgets/route-editor/model/day-elevation';

type Elevation = NonNullable<Track['elevation_profile']>;

function track(distance: number, profile?: Elevation['profile'], ascent: number | null = 0, descent: number | null = 0) {
  return {
    status: 'ready' as const,
    distance_m: distance,
    elevation_profile: profile && {
      profile,
      ascent_m: ascent,
      descent_m: descent,
      min_elevation_m: null,
      max_elevation_m: null,
    },
  };
}

it('joins the shared endpoint and measures altitude over the full day distance', () => {
  const first = track(100, [{ distance_m: 0, elevation_m: 76 }, { distance_m: 101, elevation_m: 86 }], 10);
  const second = track(150, [
    { distance_m: 0, elevation_m: 86 }, { distance_m: 30, elevation_m: 98 }, { distance_m: 150, elevation_m: 90 },
  ], 12, 8);

  expect(dayElevationProfile([first, second])).toEqual({
    profile: [
      { distance_m: 0, elevation_m: 76 },
      { distance_m: 100, elevation_m: 86 },
      { distance_m: 130, elevation_m: 98 },
      { distance_m: 250, elevation_m: 90 },
    ],
    min_elevation_m: 76,
    max_elevation_m: 98,
    ascent_m: 22,
    descent_m: 8,
  });
});

it('retains the distance of a missing track and hides the complete ascent and descent', () => {
  const first = track(100, [{ distance_m: 0, elevation_m: 76 }, { distance_m: 100, elevation_m: 86 }], 10);
  const last = track(150, [{ distance_m: 0, elevation_m: 105 }, { distance_m: 150, elevation_m: 102 }], 0, 3);

  expect(dayElevationProfile([first, track(60), last])).toEqual({
    profile: [
      { distance_m: 0, elevation_m: 76 },
      { distance_m: 100, elevation_m: 86 },
      { distance_m: 100, elevation_m: null },
      { distance_m: 160, elevation_m: null },
      { distance_m: 160, elevation_m: 105 },
      { distance_m: 310, elevation_m: 102 },
    ],
    min_elevation_m: 76,
    max_elevation_m: 105,
    ascent_m: null,
    descent_m: null,
  });
});

it('breaks a profile between disconnected tracks without adding distance', () => {
  const first = {
    ...track(100, [{ distance_m: 0, elevation_m: 76 }, { distance_m: 100, elevation_m: 86 }], 10),
    start_point_id: 'a',
    end_point_id: 'b',
  };
  const second = {
    ...track(150, [{ distance_m: 0, elevation_m: 86 }, { distance_m: 150, elevation_m: 82 }], 0, 4),
    start_point_id: 'c',
    end_point_id: 'd',
  };

  expect(dayElevationProfile([first, second])).toMatchObject({
    profile: [
      { distance_m: 0, elevation_m: 76 },
      { distance_m: 100, elevation_m: 86 },
      { distance_m: 100, elevation_m: null },
      { distance_m: 100, elevation_m: 86 },
      { distance_m: 250, elevation_m: 82 },
    ],
    ascent_m: 10,
    descent_m: 4,
  });
});

it('does not smooth over missing samples or join different heights at a shared distance', () => {
  const first = track(100, [{ distance_m: 0, elevation_m: 76 }, { distance_m: 100, elevation_m: 86 }], 10);
  const second = track(60, [
    { distance_m: 0, elevation_m: 92 }, { distance_m: 30, elevation_m: null }, { distance_m: 60, elevation_m: 94 },
  ], null, null);

  expect(dayElevationProfile([first, second])).toMatchObject({
    profile: [
      { distance_m: 0, elevation_m: 76 },
      { distance_m: 100, elevation_m: 86 },
      { distance_m: 100, elevation_m: null },
      { distance_m: 100, elevation_m: 92 },
      { distance_m: 130, elevation_m: null },
      { distance_m: 160, elevation_m: 94 },
    ],
    ascent_m: null,
    descent_m: null,
  });
});

it('has no chart when all tracks are missing elevations or require recalculation', () => {
  const absent = track(35, [{ distance_m: 0, elevation_m: null }, { distance_m: 35, elevation_m: null }], null, null);
  const stale = {
    ...track(60, [{ distance_m: 0, elevation_m: 10 }, { distance_m: 60, elevation_m: 20 }], 10),
    status: 'needs_rebuild' as const,
  };

  expect(dayElevationProfile([track(50), absent, stale])).toBeUndefined();
});
