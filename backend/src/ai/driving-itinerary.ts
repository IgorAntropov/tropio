import type {
  GeoLine,
  LonLat,
} from '../geo/providers/geometry.js';
import {
  distanceBetween,
  lineDistance,
  validCoordinate,
  wgs84,
} from '../geo/providers/geometry.js';
import { BffProblem } from '../http/bff-problem.js';

export const maximumDailyDrivingSeconds = 36_000;
export const drivingRouteDistanceLimit = Symbol('drivingRouteDistanceLimit');

export interface DrivingRoute {
  geometry: GeoLine;
  distance_m: number;
  duration_s: number;
  graph_version: string;
  borders?: readonly { from: string; to: string }[];
  borderDataIncomplete?: true;
  toll?: boolean;
}

export interface DrivingDay<T, TRoute extends DrivingRoute = DrivingRoute> {
  from: T;
  to: T;
  route: TRoute;
  overnight: boolean;
}

type DrivingStop = { position: LonLat };
type Route<TRoute extends DrivingRoute> = (from: LonLat, to: LonLat) => Promise<TRoute | typeof drivingRouteDistanceLimit | undefined>;
export type FindDrivingWaypoints = (from: LonLat, to: LonLat, signal: AbortSignal) => Promise<readonly LonLat[]>;
type Road<TRoute extends DrivingRoute> = {
  route: TRoute;
  waypoints: readonly LonLat[];
  highwaySegments?: readonly TRoute[];
};
type FindRoad<TRoute extends DrivingRoute> = (from: LonLat, to: LonLat, preferred?: readonly LonLat[]) => Promise<Road<TRoute> | undefined>;
type FindHotels<T> = (target: LonLat, signal: AbortSignal, radiusKm?: number) => Promise<readonly T[]>;
type Split<T, TRoute extends DrivingRoute> = { hotel: T; route: TRoute; remaining: Road<TRoute> };

const hotelSearchOffsets = [0, 3600, -3600, 7200, -7200, 10_800, -10_800];
const overnightSearchRadiusKm = 35;
const maximumOvernightDetourM = 75_000;
const overnightTargetLimit = maximumDailyDrivingSeconds - 900;
const maximumHotelsPerSearch = 4;
const maximumDrivingDays = 14;
const overnightSnapToleranceM = 2;
const minimumWaypointAdvanceM = 1_000;
const maximumWaypointDepth = 5;
const maximumWaypointProbes = 28;

function pointAlongRoute(geometry: GeoLine, distance: number): LonLat | undefined {
  for (let index = 1; index < geometry.length; index += 1) {
    const [lon, lat] = geometry[index - 1]!;
    const [nextLon, nextLat] = geometry[index]!;
    const segment = wgs84.InverseLine(lat, lon, nextLat, nextLon);
    if (segment.s13 > 0 && distance <= segment.s13) {
      const point = segment.Position(distance);
      if (point.lon2 !== undefined && point.lat2 !== undefined) {
        return { lon: point.lon2, lat: point.lat2 };
      }
      return;
    }
    distance -= segment.s13;
  }
}

function positionKey({ lon, lat }: LonLat) {
  return `${lon},${lat}`;
}

function validateRoute<TRoute extends DrivingRoute>(route: TRoute | undefined, graphVersion?: string) {
  if (!route) {
    return;
  }
  if (!route.graph_version.trim() || (graphVersion !== undefined && route.graph_version !== graphVersion)
    || !Number.isFinite(route.duration_s) || route.duration_s <= 0
    || !Number.isFinite(route.distance_m) || route.distance_m <= 0
    || route.geometry.length < 2 || !route.geometry.every(([lon, lat]) => validCoordinate({ lon, lat }))) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return route;
}

function roadCoordinate([lon, lat]: GeoLine[number]): LonLat {
  return { lon, lat };
}

function pinRouteEndpoint<TRoute extends DrivingRoute>(route: TRoute | undefined, position?: LonLat, atEnd = false): TRoute | undefined {
  if (!route || !position) {
    return route;
  }
  const index = atEnd ? route.geometry.length - 1 : 0;
  const point = roadCoordinate(route.geometry[index]!);
  if (point.lon === position.lon && point.lat === position.lat) {
    return route;
  }
  if (distanceBetween(point, position) <= overnightSnapToleranceM) {
    const geometry = route.geometry.slice();
    geometry[index] = [position.lon, position.lat];
    return { ...route, geometry };
  }
}

export function combinedRoadToll(routes: readonly { toll?: boolean }[]) {
  if (routes.some(route => route.toll === true)) {
    return true;
  }
  if (routes.length && routes.every(route => route.toll === false)) {
    return false;
  }
}

function joinRoutes<TRoute extends DrivingRoute>(first: TRoute, rest: readonly TRoute[]): TRoute {
  if (!rest.length) {
    return first;
  }
  const routes = [first, ...rest];
  const borders = routes.flatMap(route => route.borders ?? []);
  const incomplete = routes.some(route => route.borderDataIncomplete || !route.borders);
  return {
    ...first,
    geometry: [...first.geometry, ...rest.flatMap(route => route.geometry.slice(1))],
    distance_m: routes.reduce((sum, route) => sum + route.distance_m, 0),
    duration_s: routes.reduce((sum, route) => sum + route.duration_s, 0),
    borders: borders.length || !incomplete ? borders : undefined,
    borderDataIncomplete: incomplete ? true : undefined,
    toll: combinedRoadToll(routes),
  };
}

function roadFinder<TRoute extends DrivingRoute>(route: Route<TRoute>, signal: AbortSignal, findWaypoints?: FindDrivingWaypoints) {
  let graphVersion: string | undefined;
  let waypointProbes = 0;
  async function request(from: LonLat, to: LonLat) {
    signal.throwIfAborted();
    const result = await route(from, to);
    signal.throwIfAborted();
    if (result === drivingRouteDistanceLimit) {
      return result;
    }
    const verified = validateRoute(result, graphVersion);
    if (verified) {
      graphVersion = verified.graph_version;
    }
    return verified;
  }

  async function followHighway(from: LonLat, to: LonLat, points: readonly LonLat[]): Promise<Road<TRoute> | undefined> {
    if (points.length > maximumWaypointProbes || !points.every(validCoordinate)
      || new Set([from, ...points, to].map(positionKey)).size !== points.length + 2) {
      return;
    }
    const segments: TRoute[] = [];
    let start = from;
    for (const point of [...points, to]) {
      const result = await request(start, point);
      const segment = pinRouteEndpoint(result === drivingRouteDistanceLimit ? undefined : result, segments.length ? start : undefined);
      if (!segment) {
        return;
      }
      segments.push(segment);
      start = roadCoordinate(segment.geometry.at(-1)!);
    }
    return { route: joinRoutes(segments[0]!, segments.slice(1)), waypoints: [], highwaySegments: segments };
  }

  async function find(from: LonLat, to: LonLat, preferred: readonly LonLat[] = [], depth = 0, highwayWaypoints?: readonly LonLat[]): Promise<Road<TRoute> | undefined> {
    signal.throwIfAborted();
    if (depth && ++waypointProbes > maximumWaypointProbes) {
      return;
    }
    const result = await request(from, to);
    if (result !== drivingRouteDistanceLimit) {
      return result ? { route: result, waypoints: [] } : undefined;
    }
    const highway = highwayWaypoints?.length ? await followHighway(from, to, highwayWaypoints) : undefined;
    if (highway) {
      return highway;
    }
    if (!findWaypoints || depth >= maximumWaypointDepth || waypointProbes >= maximumWaypointProbes) {
      return;
    }
    const distance = distanceBetween(from, to);
    const usable = (point: LonLat) => validCoordinate(point)
      && [distanceBetween(from, point), distanceBetween(point, to)].every(length => length >= minimumWaypointAdvanceM && length < distance);
    const saved = preferred.filter(usable);
    const knownRoad = await connectThrough(saved, true);
    if (knownRoad || waypointProbes >= maximumWaypointProbes) {
      return knownRoad;
    }
    const seen = new Set(saved.map(positionKey));
    const candidates = await findWaypoints(from, to, signal);
    signal.throwIfAborted();
    const points = candidates.filter((point) => {
      const key = positionKey(point);
      if (seen.has(key) || !usable(point)) {
        return false;
      }
      seen.add(key);
      return true;
    });
    return connectThrough(points, false);

    async function connectThrough(candidates: readonly LonLat[], keepSuffix: boolean): Promise<Road<TRoute> | undefined> {
      for (const [index, point] of candidates.entries()) {
        const first = await find(from, point, [], depth + 1);
        if (!first) {
          continue;
        }
        const join = roadCoordinate(first.route.geometry.at(-1)!);
        const second = await find(join, to, keepSuffix ? candidates.slice(index + 1) : [], depth + 1);
        const next = pinRouteEndpoint(second?.route, join);
        if (second && next) {
          return {
            route: joinRoutes(first.route, [next]),
            waypoints: [...first.waypoints, join, ...second.waypoints],
          };
        }
      }
    }
  }
  return find;
}

function findTimedSegment(segments: readonly DrivingRoute[], time: number) {
  let seconds = time;
  const index = segments.findIndex((segment) => {
    if (seconds <= segment.duration_s) {
      return true;
    }
    seconds -= segment.duration_s;
    return false;
  });
  return index < 0 ? undefined : { index, seconds };
}

async function splitHighwayAtHotel<TRoute extends DrivingRoute>(
  segments: readonly TRoute[],
  index: number,
  hotel: LonLat,
  destination: LonLat,
  road: FindRoad<TRoute>,
) {
  const before = segments.slice(0, index);
  const current = segments[index]!;
  const after = segments.slice(index + 1);
  const entrance = roadCoordinate(current.geometry[0]!);
  const exit = roadCoordinate(current.geometry.at(-1)!);
  const approach = pinRouteEndpoint((await road(entrance, hotel))?.route, entrance);
  if (!approach || before.reduce((sum, section) => sum + section.duration_s, approach.duration_s) > maximumDailyDrivingSeconds) {
    return;
  }
  const parked = roadCoordinate(approach.geometry.at(-1)!);
  const departure = pinRouteEndpoint((await road(parked, after.length ? exit : destination))?.route, parked);
  const connected = after.length ? pinRouteEndpoint(departure, exit, true) : departure;
  if (!connected) {
    return;
  }
  const leg = before.length ? joinRoutes(before[0]!, [...before.slice(1), approach]) : approach;
  const onward = joinRoutes(connected, after);
  return { leg, remaining: { route: onward, waypoints: [], highwaySegments: [connected, ...after] } };
}

function progressesWithinDetour(base: DrivingRoute, leg: DrivingRoute, onward: DrivingRoute) {
  return onward.duration_s < base.duration_s && onward.distance_m < base.distance_m
    && leg.distance_m + onward.distance_m - base.distance_m <= maximumOvernightDetourM;
}

async function findOvernightSplit<T extends DrivingStop, TRoute extends DrivingRoute>(
  start: { requested: LonLat; pinned?: LonLat },
  destination: T,
  remaining: Road<TRoute>,
  road: FindRoad<TRoute>,
  findHotels: FindHotels<T>,
  visited: ReadonlySet<string>,
  signal: AbortSignal,
): Promise<Split<T, TRoute> | undefined> {
  const { route, waypoints, highwaySegments } = remaining;
  const considered = new Set(visited);
  const lengths = new Map<TRoute, number>();
  const minimumDays = Math.ceil(route.duration_s / maximumDailyDrivingSeconds);
  const targetTime = Math.min(overnightTargetLimit, route.duration_s / minimumDays);
  const firstSearch = { time: targetTime, radiusKm: undefined };
  const widerSearchTimes = new Set(hotelSearchOffsets.map(offset => Math.min(targetTime + offset, overnightTargetLimit)));
  const searches = [firstSearch, ...[...widerSearchTimes].map(time => ({ time, radiusKm: overnightSearchRadiusKm }))];
  for (const { time, radiusKm } of searches) {
    signal.throwIfAborted();
    const segment = highwaySegments && findTimedSegment(highwaySegments, time);
    const timedRoute = segment && highwaySegments ? highwaySegments[segment.index]! : route;
    const length = lengths.get(timedRoute) ?? lineDistance(timedRoute.geometry);
    lengths.set(timedRoute, length);
    const target = pointAlongRoute(timedRoute.geometry, length * (segment?.seconds ?? time) / timedRoute.duration_s);
    if (!target) {
      continue;
    }
    const hotels = await findHotels(target, signal, radiusKm);
    for (const hotel of hotels.slice(0, maximumHotelsPerSearch)) {
      signal.throwIfAborted();
      const key = positionKey(hotel.position);
      if (!validCoordinate(hotel.position) || considered.has(key)) {
        continue;
      }
      considered.add(key);
      if (segment && highwaySegments) {
        const split = await splitHighwayAtHotel(highwaySegments, segment.index, hotel.position, destination.position, road);
        if (split && progressesWithinDetour(route, split.leg, split.remaining.route)) {
          return { hotel, route: split.leg, remaining: split.remaining };
        }
        continue;
      }
      const leg = pinRouteEndpoint((await road(start.pinned ?? start.requested, hotel.position, waypoints))?.route, start.pinned);
      if (!leg || leg.duration_s > maximumDailyDrivingSeconds) {
        continue;
      }
      const roadAtHotel = roadCoordinate(leg.geometry.at(-1)!);
      const rest = await road(roadAtHotel, destination.position, waypoints);
      const onward = pinRouteEndpoint(rest?.route, roadAtHotel);
      if (rest && onward && progressesWithinDetour(route, leg, onward)) {
        return { hotel, route: leg, remaining: { ...rest, route: onward } };
      }
    }
  }
}

async function planDays<T extends DrivingStop, TRoute extends DrivingRoute>(
  from: T,
  to: T,
  direct: Road<TRoute>,
  findRoad: FindRoad<TRoute>,
  findHotels: FindHotels<T>,
  signal: AbortSignal,
  maximumDays: number,
): Promise<DrivingDay<T, TRoute>[] | undefined> {
  const days: DrivingDay<T, TRoute>[] = [];
  const visited = new Set([positionKey(from.position), positionKey(to.position)]);
  let start = from;
  let pinned: LonLat | undefined;
  let remaining = direct;
  while (remaining.route.duration_s > maximumDailyDrivingSeconds && days.length < maximumDays - 1) {
    const split = await findOvernightSplit({ requested: start.position, pinned }, to, remaining, findRoad, findHotels, visited, signal);
    if (!split) {
      signal.throwIfAborted();
      return;
    }
    days.push({
      from: start,
      to: split.hotel,
      route: split.route,
      overnight: true,
    });
    visited.add(positionKey(split.hotel.position));
    start = split.hotel;
    pinned = roadCoordinate(split.route.geometry.at(-1)!);
    remaining = split.remaining;
  }
  signal.throwIfAborted();
  if (remaining.route.duration_s > maximumDailyDrivingSeconds) {
    return;
  }
  return [...days, {
    from: start,
    to,
    route: remaining.route,
    overnight: false,
  }];
}

export async function buildDrivingItinerary<T extends DrivingStop, TRoute extends DrivingRoute>(
  from: T,
  to: T,
  route: Route<TRoute>,
  findHotels: FindHotels<T>,
  signal: AbortSignal,
  findWaypoints?: FindDrivingWaypoints,
  maximumDays = maximumDrivingDays,
  highwayWaypoints?: readonly LonLat[],
  preferredDays?: number,
): Promise<DrivingDay<T, TRoute>[]> {
  const findRoad = roadFinder(route, signal, findWaypoints);
  const direct = await findRoad(from.position, to.position, [], 0, highwayWaypoints);
  if (!direct) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  const days = await planDays(from, to, direct, findRoad, findHotels, signal, maximumDays);
  const fitsPreference = days && (preferredDays === undefined || days.length <= preferredDays);
  if (direct.highwaySegments && findWaypoints && !fitsPreference) {
    try {
      const fallback = await findRoad(from.position, to.position);
      if (fallback) {
        const alternative = await planDays(from, to, fallback, findRoad, findHotels, signal, days && preferredDays !== undefined ? preferredDays : maximumDays);
        if (alternative) {
          return alternative;
        }
      }
    }
    catch (error) {
      signal.throwIfAborted();
      if (!days || !(error instanceof BffProblem) || error.code !== 'ROUTE_BUILD_UNAVAILABLE') {
        throw error;
      }
    }
  }
  if (days) {
    return days;
  }
  throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
}
