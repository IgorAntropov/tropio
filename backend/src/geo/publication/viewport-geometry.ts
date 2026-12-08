import { createHash } from 'node:crypto';
import { BffProblem } from '../../http/bff-problem.js';
import type {
  GeoLine,
  TransportMode,
} from '../providers/index.js';
import type { RouteTransportMode } from '../routes/vehicle-ferry.js';

export type RouteBounds = readonly [number, number, number, number];
export type RouteCoordinate = [number, number];

export interface PublicLine {
  type: 'LineString';
  coordinates: GeoLine;
}

export interface PublicPoint {
  point_id: string;
  position: RouteCoordinate;
  name: string | null;
}

export interface PublicTrack {
  track_id: string;
  geometry: PublicLine;
  distance_m: number;
  transport_mode: TransportMode;
}

const overscan = 0.1;
const fragmentVertices = 128;
const pageVertices = 1024;
const pageBytes = 32 * 1024 - 512;
const radians = Math.PI / 180;
const world = 360;

function mercatorY(latitude: number): number {
  return Math.asinh(Math.tan(latitude * radians));
}

function latitude(y: number): number {
  return Math.atan(Math.sinh(y)) / radians;
}

function wrapLongitude(longitude: number): number {
  return longitude >= -180 && longitude < 180 ? longitude : ((longitude + 180) % world + world) % world - 180;
}

export function routeBounds([west, south, east, north]: RouteBounds): RouteBounds {
  const width = east - west;
  if (width >= world) {
    return [-180, south, 180, north];
  }
  const left = wrapLongitude(west);
  const right = left + width;
  return [left, south, right > 180 ? right - world : right, north];
}

export function routeCoverage([west, south, east, north]: RouteBounds): RouteBounds {
  const width = east >= west ? east - west : (180 - west) + (east + 180);
  const padding = width * overscan;
  const bottom = mercatorY(south);
  const top = mercatorY(north);
  const spacing = (top - bottom) * overscan;
  return routeBounds([
    west - padding,
    Math.min(south, latitude(bottom - spacing)),
    west + width + padding,
    Math.max(north, latitude(top + spacing)),
  ]);
}

function nearestLongitude(longitude: number, reference: number): number {
  return Math.abs(longitude - reference) <= 180 ? longitude : longitude + world * Math.round((reference - longitude) / world);
}

function mercatorWindows([west, south, east, north]: RouteBounds): RouteBounds[] {
  const bottom = mercatorY(south);
  const top = mercatorY(north);
  return west <= east
    ? [[west, bottom, east, top]]
    : [[west, bottom, 180, top], [-180, bottom, east, top]];
}

interface SegmentPart {
  from: RouteCoordinate;
  to: RouteCoordinate;
  enter: number;
  leave: number;
}

function axisInterval(start: number, end: number, min: number, max: number): [number, number] {
  if (start === end) {
    return start < min || start > max ? [Infinity, -Infinity] : [0, 1];
  }
  const lower = (min - start) / (end - start);
  const upper = (max - start) / (end - start);
  return lower <= upper ? [lower, upper] : [upper, lower];
}

function clipSegment(from: RouteCoordinate, originalTo: RouteCoordinate, windows: RouteBounds[]): SegmentPart[] {
  const x1 = from[0];
  const x2 = nearestLongitude(originalTo[0], x1);
  const y1 = mercatorY(from[1]);
  const y2 = mercatorY(originalTo[1]);
  const parts: SegmentPart[] = [];
  for (const [west, south, east, north] of windows) {
    const [yEnter, yLeave] = axisInterval(y1, y2, south, north);
    if (yEnter > 1 || yLeave < 0) {
      continue;
    }
    const firstWorld = Math.ceil((Math.min(x1, x2) - east) / world);
    const lastWorld = Math.floor((Math.max(x1, x2) - west) / world);
    for (let copy = firstWorld; copy <= lastWorld; copy++) {
      const offset = copy * world;
      const [xEnter, xLeave] = axisInterval(x1, x2, west + offset, east + offset);
      const enter = Math.max(0, xEnter, yEnter);
      const leave = Math.min(1, xLeave, yLeave);
      if (enter > leave) {
        continue;
      }
      const coordinate = (fraction: number): RouteCoordinate => {
        const x = fraction === 1 ? x2 : x1 + (x2 - x1) * fraction;
        const y = fraction === 1
          ? originalTo[1]
          : fraction === 0 || y1 === y2
            ? from[1]
            : latitude(y1 + (y2 - y1) * fraction);
        return [Math.min(east, Math.max(west, x - offset)), y];
      };
      parts.push({
        from: coordinate(enter),
        to: coordinate(leave),
        enter,
        leave,
      });
    }
  }
  if (parts.length > 1 && x1 === x2 && Math.abs(x1) === 180) {
    return [parts.find(part => part.from[0] === x1) ?? parts[0]!];
  }
  return parts.sort((left, right) => left.enter - right.enter)
    .filter(({ from: [lon], enter, leave }) => enter !== leave || Math.abs(lon) !== 180
      || !parts.some(part => part.enter !== part.leave && part.enter <= enter && enter <= part.leave));
}

function sameCoordinate(first: RouteCoordinate, second: RouteCoordinate): boolean {
  return first[0] === second[0] && first[1] === second[1];
}

function lineString(line: GeoLine) {
  return line.length === 1 ? [line[0]!, line[0]!] : line;
}

export function* clipRouteLine(line: GeoLine, coverage: RouteBounds): Generator<GeoLine> {
  const windows = mercatorWindows(coverage);
  let fragment: GeoLine = [];
  let previousEnd = -1;
  for (let index = 0; index < line.length - 1; index++) {
    for (const part of clipSegment(line[index]!, line[index + 1]!, windows)) {
      const last = fragment.at(-1);
      if (!last || previousEnd !== index + part.enter || !sameCoordinate(last, part.from)) {
        if (fragment.length) {
          yield lineString(fragment);
        }
        fragment = [part.from];
      }
      if (!sameCoordinate(fragment.at(-1)!, part.to)) {
        if (fragment.length === fragmentVertices) {
          yield fragment;
          fragment = [fragment.at(-1)!];
        }
        fragment.push(part.to);
      }
      previousEnd = index + part.leave;
    }
  }
  if (fragment.length) {
    yield lineString(fragment);
  }
}

type ViewportTrack = Omit<PublicTrack, 'transport_mode'> & { transport_mode: RouteTransportMode };

type ViewportGeometry<Track extends ViewportTrack> = Omit<Track, 'geometry' | 'distance_m'>
  & Pick<PublicTrack, 'geometry' | 'distance_m'> & { part: number };

function cursorOffset(cursor: string | undefined, signature: string): number {
  if (cursor === undefined) {
    return 0;
  }
  const decoded = Buffer.from(cursor, 'base64url');
  const [context, position, extra] = decoded.toString().split(':');
  const offset = Number(position);
  if (decoded.toString('base64url') !== cursor || context !== signature || extra !== undefined
    || !Number.isSafeInteger(offset) || offset <= 0 || String(offset) !== position) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return offset;
}

function* visibleGeometry<Track extends ViewportTrack>(points: PublicPoint[], tracks: Track[], coverage: RouteBounds) {
  for (const { geometry, distance_m, ...track } of tracks) {
    let part = 0;
    const distance = Number(distance_m.toFixed(2));
    for (const coordinates of clipRouteLine(geometry.coordinates, coverage)) {
      yield {
        track: {
          ...track,
          distance_m: distance,
          part: part++,
          geometry: { type: 'LineString' as const, coordinates },
        },
        vertices: coordinates.length,
      };
    }
  }
  for (const point of points) {
    yield { point, vertices: 1 };
  }
}

export function geometryPage<Track extends ViewportTrack>(
  coverage: RouteBounds,
  points: PublicPoint[],
  tracks: Track[],
  context: readonly string[],
  cursor?: string,
) {
  const signature = createHash('sha256').update(JSON.stringify([1, coverage, context])).digest('hex');
  const offset = cursorOffset(cursor, signature);
  const response = {
    coverage,
    points: [] as PublicPoint[],
    tracks: [] as ViewportGeometry<Track>[],
    next_cursor: null as string | null,
  };
  let bytes = 0;
  let vertices = 0;
  let index = 0;
  for (const item of visibleGeometry(points, tracks, coverage)) {
    if (index++ < offset) {
      continue;
    }
    const size = Buffer.byteLength(JSON.stringify(item.point ?? item.track)) + 1;
    if (bytes + size > pageBytes || vertices + item.vertices > pageVertices) {
      response.next_cursor = Buffer.from(`${signature}:${index - 1}`).toString('base64url');
      return response;
    }
    if (item.point) {
      response.points.push(item.point);
    }
    if (item.track) {
      response.tracks.push(item.track);
    }
    bytes += size;
    vertices += item.vertices;
  }
  if (offset && index <= offset) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return response;
}
