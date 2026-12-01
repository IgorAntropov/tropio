import { runInNewContext } from 'node:vm';
import {
  expect,
  it,
} from 'vitest';
import { createOfflineRouteProgress } from '../server/utils/offline-route-progress';

const start: [number, number] = [84.948, 56.448];
const waypoint: [number, number] = [84.948, 56.450];
const finish: [number, number] = [84.948, 56.453];
const legs = [
  { coordinates: [start, start, waypoint], endName: 'Берег' },
  { coordinates: [waypoint, finish], endName: 'Набережная' },
];

it('splits the published route into lines and measures distance to the next point and finish in meters', () => {
  const locate = createOfflineRouteProgress(legs);
  const result = locate([84.948, 56.449], 8);

  expect(result).toMatchObject({ kind: 'on-route', distanceFromRoute: expect.closeTo(0, 3) });
  expect(result?.progress).toMatchObject({
    completed: [[start, [84.948, expect.closeTo(56.449, 9)]]],
    remaining: [[[84.948, expect.closeTo(56.449, 9)], waypoint], [waypoint, finish]],
    distanceToNext: expect.closeTo(111.2, 1),
    distanceToFinish: expect.closeTo(444.8, 1),
    nextName: 'Берег',
  });
});

it('uses the following waypoint at a junction and reports zero remaining distance at the finish', () => {
  const locate = createOfflineRouteProgress(legs);

  expect(locate(waypoint, 4)?.progress).toMatchObject({
    completed: [[start, waypoint]],
    remaining: [[waypoint, finish]],
    nextName: 'Набережная',
    distanceToNext: expect.closeTo(333.6, 1),
  });
  expect(locate(finish, 4)?.progress).toEqual({
    completed: [[start, waypoint], [waypoint, finish]],
    remaining: [],
    distanceToNext: 0,
    distanceToFinish: 0,
    nextName: null,
  });
});

it('splits exactly at a diagonal finish without producing a residual segment', () => {
  const turn: [number, number] = [84.946999, 56.454993];
  const diagonalFinish: [number, number] = [84.939003, 56.464991000000005];
  const coordinates = [start, turn, diagonalFinish];
  const locate = createOfflineRouteProgress([{ coordinates, endName: 'Финиш' }]);

  expect(locate(diagonalFinish, 4)?.progress).toEqual({
    completed: [coordinates],
    remaining: [],
    distanceToNext: 0,
    distanceToFinish: 0,
    nextName: null,
  });
});

it('keeps disconnected lines separate and excludes gaps and zero-length sections from distances', () => {
  const secondStart: [number, number] = [84.948, 56.460];
  const secondEnd: [number, number] = [84.948, 56.462];
  const locate = createOfflineRouteProgress([
    { coordinates: [start, waypoint], endName: 'Берег' },
    { coordinates: [finish, finish], endName: 'Дубль' },
    { coordinates: [secondStart, secondEnd], endName: 'Финиш' },
  ]);

  expect(locate(waypoint, 6)?.progress).toMatchObject({
    completed: [[start, waypoint]],
    remaining: [[secondStart, secondEnd]],
    distanceToNext: expect.closeTo(222.4, 1),
    distanceToFinish: expect.closeTo(222.4, 1),
    nextName: 'Финиш',
  });
});

it('uses the reported accuracy before classifying deviations and withholds unreliable progress', () => {
  const locate = createOfflineRouteProgress(legs);
  const outside: [number, number] = [84.948, 56.447];

  expect(locate(outside, 8)).toEqual({ kind: 'off-route', distanceFromRoute: expect.closeTo(111.2, 1), progress: null });
  expect(locate(outside, 80)).toEqual({ kind: 'uncertain', distanceFromRoute: expect.closeTo(111.2, 1), progress: null });
  expect(locate([84.948, 56.449], 51)).toMatchObject({ kind: 'uncertain', progress: null });
  expect(locate([84.948, 56.449], 50)).toMatchObject({ kind: 'on-route' });
  expect(locate([84.948, 56.4478], 5)).toMatchObject({ kind: 'uncertain', progress: null });
});

it('withholds progress on an overlap where plausible locations are far apart along the route', () => {
  const locate = createOfflineRouteProgress([{ coordinates: [start, waypoint, finish, waypoint, start], endName: 'Финиш' }]);

  expect(locate([84.948, 56.449], 6)).toMatchObject({ kind: 'uncertain', distanceFromRoute: expect.closeTo(0, 3), progress: null });
});

it('returns no route progress for unusable coordinates or a route without real segments', () => {
  const locate = createOfflineRouteProgress(legs);

  expect(locate([Number.NaN, 56.450], 8)).toBeNull();
  expect(locate(waypoint, -1)).toBeNull();
  expect(createOfflineRouteProgress([{ coordinates: [start, start], endName: null }])(start, 4)).toBeNull();
  expect(createOfflineRouteProgress([{ coordinates: [start, [181, 56.450], waypoint], endName: null }])(start, 4)).toBeNull();
});

it('works after serialization into the offline document without module scope', () => {
  const standalone = runInNewContext(`(${createOfflineRouteProgress.toString()})`) as typeof createOfflineRouteProgress;

  expect(standalone(legs)([84.948, 56.449], 8)?.progress?.nextName).toBe('Берег');
});
