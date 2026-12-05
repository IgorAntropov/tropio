import {
  expect,
  it,
} from 'vitest';
import {
  geodesicTrack,
  measurePath,
  midpointOnTrack,
} from '../src/shared/map/geodesic-track';
import type { MapCoordinate } from '../src/shared/map/types';

it('draws a long straight track along the same geodesic used for splitting', () => {
  const path: MapCoordinate[] = [[84.9, 56.48], [85.7, 56.48]];
  const drawn = geodesicTrack(path);
  const center = midpointOnTrack(path);

  expect(drawn[0]).toEqual(path[0]);
  expect(drawn.at(-1)).toEqual(path[1]);
  expect(drawn).toHaveLength(11);
  expect(center?.[0]).toBeCloseTo(85.3, 8);
  expect(center?.[1]).toBeCloseTo(56.4806441472, 8);
  expect(drawn[5]).toEqual(center);
});

it('keeps short route segments and finds a split midpoint across the date line', () => {
  const short: MapCoordinate[] = [[179.999, 55], [-179.999, 55]];
  expect(geodesicTrack(short)).toBe(short);

  const center = midpointOnTrack(short);
  expect(Math.abs(center![0])).toBeCloseTo(180, 8);
  expect(center?.[1]).toBeCloseTo(55, 7);
});

it('measures the last geodesic segment and the sum of all segments', () => {
  const path: MapCoordinate[] = [[0, 0], [0.001, 0], [0.001, 0.001]];

  expect(measurePath([])).toEqual({ last: null, total: 0 });
  expect(measurePath(path.slice(0, 1))).toEqual({ last: null, total: 0 });
  expect(measurePath(path.slice(0, 2)).last).toBeCloseTo(111.31949, 4);
  expect(measurePath(path).last).toBeCloseTo(110.57428, 4);
  expect(measurePath(path).total).toBeCloseTo(221.89377, 4);
});

it('measures the short way across the date line', () => {
  const { last, total } = measurePath([[179, 0], [-179, 0]]);
  expect(last).toBeCloseTo(222638.981586, 3);
  expect(total).toBe(last);
});
