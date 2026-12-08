import type { LonLat } from '../geo/providers/geometry.js';
import { distanceBetween } from '../geo/providers/geometry.js';

const highwayPoints: readonly LonLat[] = [
  { lon: 131.885526, lat: 43.114574 },
  { lon: 135.070950, lat: 48.479675 },
  { lon: 128.473777, lat: 50.921342 },
  { lon: 123.942860, lat: 53.991175 },
  { lon: 113.501911, lat: 52.032639 },
  { lon: 104.280597, lat: 52.289936 },
  { lon: 100.579365, lat: 54.561363 },
  { lon: 95.705062, lat: 56.205999 },
  { lon: 82.920480, lat: 55.030207 },
  { lon: 73.368587, lat: 54.991246 },
  { lon: 65.534348, lat: 57.154727 },
  { lon: 56.250073, lat: 58.010627 },
  { lon: 49.109509, lat: 55.796108 },
  { lon: 40.408037, lat: 56.128935 },
  { lon: 32.044113, lat: 54.782685 },
  { lon: 20.510346, lat: 54.709614 },
];

const maximumApproachM = 600_000;
const minimumEndpointSeparationM = 10_000;

function nearestHighwayIndex(position: LonLat): number | undefined {
  let nearest: number | undefined;
  let nearestDistance = maximumApproachM;
  for (const [index, point] of highwayPoints.entries()) {
    const distance = distanceBetween(position, point);
    if (distance < nearestDistance) {
      nearest = index;
      nearestDistance = distance;
    }
  }
  return nearest;
}

export function highwayWaypoints(from: LonLat, to: LonLat): LonLat[] {
  const first = nearestHighwayIndex(from);
  const last = nearestHighwayIndex(to);
  if (first === undefined || last === undefined || first === last) {
    return [];
  }
  const points = first < last ? highwayPoints.slice(first, last + 1) : highwayPoints.slice(last, first + 1).reverse();
  return points.filter(point => distanceBetween(from, point) >= minimumEndpointSeparationM
    && distanceBetween(to, point) >= minimumEndpointSeparationM);
}
