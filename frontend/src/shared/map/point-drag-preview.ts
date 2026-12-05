import type {
  MapCoordinate,
  MapPosition,
  MapTrack,
} from './types';

export function pointDragCoordinates(track: MapTrack, id: string, position: MapPosition): MapCoordinate[] {
  const startsAtPoint = track.startPointId === id;
  const endsAtPoint = track.endPointId === id;
  if ((!startsAtPoint && !endsAtPoint) || track.coordinates.length < 2) {
    return track.coordinates;
  }
  const result = track.coordinates.slice();
  const coordinate: MapCoordinate = [position.lon, position.lat];
  if (startsAtPoint) {
    result[0] = coordinate;
  }
  if (endsAtPoint) {
    result[result.length - 1] = coordinate;
  }
  return result;
}
