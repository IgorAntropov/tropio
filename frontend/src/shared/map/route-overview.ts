import type {
  MapCoordinate,
  MapPoint,
  MapTrack,
} from './types';

type ScreenPoint = { x: number; y: number };
type Bounds = { west: number; south: number; east: number; north: number };
type TrackRun = { tracks: MapTrack[]; coordinates: MapCoordinate[] };
export type BoundedTrack = { track: MapTrack; bounds: Bounds };

const pointSpacing = 22;

export function trackRuns(tracks: readonly MapTrack[], combine: boolean): TrackRun[] {
  const runs: TrackRun[] = [];
  let run: TrackRun | undefined;
  for (const track of tracks) {
    const start = track.coordinates[0];
    if (!start || track.coordinates.length < 2) {
      run = undefined;
      continue;
    }
    const previous = run?.tracks.at(-1);
    const end = previous?.coordinates.at(-1);
    if (combine && run && previous && end && end[0] === start[0] && end[1] === start[1]
      && previous.routeGroup === track.routeGroup && previous.transportMode === track.transportMode
      && (previous.interactive !== false) === (track.interactive !== false)
      && Boolean(previous.dashed) === Boolean(track.dashed)) {
      if (run.tracks.length === 1) {
        run.coordinates = run.coordinates.slice();
      }
      for (const coordinate of track.coordinates.slice(1)) {
        run.coordinates.push(coordinate);
      }
      run.tracks.push(track);
    }
    else {
      run = { tracks: [track], coordinates: track.coordinates };
      runs.push(run);
    }
  }
  return runs;
}

export function coordinateBounds(coordinates: readonly MapCoordinate[]): Bounds {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lon, lat] of coordinates) {
    west = Math.min(west, lon);
    south = Math.min(south, lat);
    east = Math.max(east, lon);
    north = Math.max(north, lat);
  }
  return {
    west,
    south,
    east,
    north,
  };
}

export function boundTrack(track: MapTrack): BoundedTrack {
  return { track, bounds: coordinateBounds(track.coordinates) };
}

function segmentFraction(point: ScreenPoint, from: ScreenPoint, dx: number, dy: number): number {
  const length = dx * dx + dy * dy;
  const position = length ? ((point.x - from.x) * dx + (point.y - from.y) * dy) / length : 0;
  return Math.max(0, Math.min(1, position));
}

function squaredDistanceToSegment(point: ScreenPoint, from: ScreenPoint, to: ScreenPoint): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const ratio = segmentFraction(point, from, dx, dy);
  return (point.x - from.x - ratio * dx) ** 2 + (point.y - from.y - ratio * dy) ** 2;
}

export function nearestPointOnTrack(
  paths: readonly MapCoordinate[][],
  point: ScreenPoint,
  radius: number,
  project: (coordinate: MapCoordinate) => ScreenPoint,
): ScreenPoint | undefined {
  let nearest: ScreenPoint | undefined;
  let distance = radius ** 2;
  for (const [first, ...rest] of paths) {
    if (!first) {
      continue;
    }
    let previous = project(first);
    for (const coordinate of rest) {
      const current = project(coordinate);
      const dx = current.x - previous.x;
      const dy = current.y - previous.y;
      const ratio = segmentFraction(point, previous, dx, dy);
      const x = previous.x + ratio * dx;
      const y = previous.y + ratio * dy;
      const nextDistance = (point.x - x) ** 2 + (point.y - y) ** 2;
      if (nextDistance < distance) {
        distance = nextDistance;
        nearest = { x, y };
      }
      previous = current;
    }
  }
  return nearest;
}

export function nearestTrack(
  tracks: Iterable<BoundedTrack>,
  bounds: Bounds,
  point: ScreenPoint,
  radius: number,
  project: (coordinate: MapCoordinate) => ScreenPoint,
): string | undefined {
  let nearest: string | undefined;
  let distance = radius ** 2;
  for (const { track, bounds: candidate } of tracks) {
    if (candidate.east < bounds.west || candidate.west > bounds.east
      || candidate.north < bounds.south || candidate.south > bounds.north) {
      continue;
    }
    let previous = project(track.coordinates[0]!);
    for (const coordinate of track.coordinates.slice(1)) {
      const next = project(coordinate);
      const nextDistance = squaredDistanceToSegment(point, previous, next);
      if (nextDistance < distance) {
        distance = nextDistance;
        nearest = track.id;
      }
      previous = next;
    }
  }
  return nearest;
}

export function visibleRoutePoints(
  points: readonly MapPoint[],
  selectedId: string | undefined,
  project: (point: MapPoint) => ScreenPoint,
): Set<string> {
  const occupied = new Map<string, ScreenPoint[]>();
  const visible = new Set<string>();
  const projected = points.map((point) => {
    const screen = project(point);
    return {
      id: point.id,
      screen,
      column: Math.floor(screen.x / pointSpacing),
      row: Math.floor(screen.y / pointSpacing),
    };
  });

  function keep(point: typeof projected[number]): void {
    const cell = point.column + ':' + point.row;
    const neighbors = occupied.get(cell);
    if (neighbors) {
      neighbors.push(point.screen);
    }
    else {
      occupied.set(cell, [point.screen]);
    }
    visible.add(point.id);
  }

  function distant(point: typeof projected[number]): boolean {
    for (let column = point.column - 1; column <= point.column + 1; column++) {
      for (let row = point.row - 1; row <= point.row + 1; row++) {
        if (occupied.get(column + ':' + row)?.some(other =>
          (point.screen.x - other.x) ** 2 + (point.screen.y - other.y) ** 2 < pointSpacing ** 2)) {
          return false;
        }
      }
    }
    return true;
  }

  for (const [index, point] of projected.entries()) {
    const group = points[index]?.routeGroup;
    if (index === 0 || index === projected.length - 1 || point.id === selectedId
      || points[index - 1]?.routeGroup !== group || points[index + 1]?.routeGroup !== group) {
      keep(point);
    }
  }
  for (const point of projected) {
    if (!visible.has(point.id) && distant(point)) {
      keep(point);
    }
  }
  return visible;
}
