import {
  expect,
  it,
} from 'vitest';
import { pointDragCoordinates } from '../src/shared/map/point-drag-preview';
import type { MapTrack } from '../src/shared/map/types';

const position = { lon: 84.96, lat: 56.48 };

it('moves the shared endpoint in both adjacent lines without mutating their geometry', () => {
  const incoming: MapTrack = {
    id: 'a-to-b',
    startPointId: 'a',
    endPointId: 'b',
    transportMode: 'car',
    coordinates: [[84.94, 56.47], [84.945, 56.475], [84.95, 56.48]],
  };
  const outgoing: MapTrack = {
    id: 'b-to-c',
    startPointId: 'b',
    endPointId: 'c',
    transportMode: 'foot',
    coordinates: [[84.95, 56.48], [84.97, 56.49]],
  };

  expect(pointDragCoordinates(incoming, 'b', position)).toEqual([[84.94, 56.47], [84.945, 56.475], [84.96, 56.48]]);
  expect(pointDragCoordinates(outgoing, 'b', position)).toEqual([[84.96, 56.48], [84.97, 56.49]]);
  expect(incoming.coordinates.at(-1)).toEqual([84.95, 56.48]);
  expect(outgoing.coordinates[0]).toEqual([84.95, 56.48]);
  expect(pointDragCoordinates(incoming, 'c', position)).toBe(incoming.coordinates);
});
