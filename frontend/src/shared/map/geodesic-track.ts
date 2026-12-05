import geodesic from 'geographiclib-geodesic';
import type { MapCoordinate } from './types';
import { nearestWorld } from './world-coordinates';

const wgs84 = geodesic.Geodesic.WGS84;
const maxStep = 5000;

function segment([fromLon, fromLat]: MapCoordinate, [toLon, toLat]: MapCoordinate) {
  return wgs84.InverseLine(fromLat, fromLon, toLat, toLon);
}

function position(line: ReturnType<typeof segment>, distance: number): MapCoordinate {
  const { lon2, lat2 } = line.Position(distance);
  return [lon2!, lat2!];
}

export function geodesicTrack(path: MapCoordinate[]): MapCoordinate[] {
  let sampled: MapCoordinate[] | undefined;
  for (let index = 1; index < path.length; index += 1) {
    const from = path[index - 1]!;
    const to = path[index]!;
    const nearby = nearestWorld(to, from[0]);
    if (Math.abs(nearby[0] - from[0]) + Math.abs(to[1] - from[1]) > 0.04) {
      const line = segment(from, to);
      const steps = Math.ceil(line.s13 / maxStep);
      if (steps > 1) {
        sampled ??= path.slice(0, index);
        for (let step = 1; step < steps; step += 1) {
          sampled.push(position(line, line.s13 * step / steps));
        }
      }
    }
    sampled?.push(to);
  }
  return sampled ?? path;
}

export function measurePath(path: readonly MapCoordinate[]): { last: number | null; total: number } {
  let last: number | null = null;
  let total = 0;
  for (let index = 1; index < path.length; index += 1) {
    last = segment(path[index - 1]!, path[index]!).s13;
    total += last;
  }
  return { last, total };
}

export function midpointOnTrack(path: MapCoordinate[]): MapCoordinate | undefined {
  const segments = path.slice(1).map((to, index) => segment(path[index]!, to));
  let remaining = segments.reduce((total, line) => total + line.s13, 0) / 2;
  for (const line of segments) {
    if (line.s13 > 0 && remaining <= line.s13) {
      return position(line, remaining);
    }
    remaining -= line.s13;
  }
}
