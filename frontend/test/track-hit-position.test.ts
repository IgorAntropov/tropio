import {
  expect,
  it,
} from 'vitest';
import { nearestPointOnTrack } from '../src/shared/map/route-overview';
import type { MapCoordinate } from '../src/shared/map/types';

const paths: MapCoordinate[][] = [[[0, 0], [100, 0], [100, 100]]];
const project = ([x, y]: MapCoordinate) => ({ x, y });

it('projects a click inside the visible stroke onto the centerline', () => {
  expect(nearestPointOnTrack(paths, { x: 43, y: 2 }, 12.5, project)).toEqual({ x: 43, y: 0 });
  expect(nearestPointOnTrack(paths, { x: 103, y: 60 }, 12.5, project)).toEqual({ x: 100, y: 60 });
});

it('leaves positions outside the track hit area for normal validation', () => {
  expect(nearestPointOnTrack(paths, { x: 43, y: 13 }, 12.5, project)).toBeUndefined();
});
