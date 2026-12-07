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

function pinRouteStart<TRoute extends DrivingRoute>(route: TRoute | undefined, position?: LonLat): TRoute | undefined {
  if (!route || !position) {
    return route;
  }
  const start = roadCoordinate(route.geometry[0]!);
  if (start.lon === position.lon && start.lat === position.lat) {
    return route;
  }
  if (distanceBetween(start, position) <= overnightSnapToleranceM) {
    return { ...route, geometry: [[position.lon, position.lat], ...route.geometry.slice(1)] };
  }
}

function roadFinder<TRoute extends DrivingRoute>(route: Route<TRoute>, signal: AbortSignal, findWaypoints?: FindDrivingWaypoints): FindRoad<TRoute> {
  let graphVersion: string | undefined;
  let waypointProbes = 0;
  async function find(from: LonLat, to: LonLat, preferred: readonly LonLat[] = [], depth = 0): Promise<Road<TRoute> | undefined> {
    signal.throwIfAborted();
    if (depth && ++waypointProbes > maximumWaypointProbes) {
      return;
    }
    const result = await route(from, to);
    signal.throwIfAborted();
    if (result !== drivingRouteDistanceLimit) {
      const verified = validateRoute(result, graphVersion);
      if (verified) {
        graphVersion = verified.graph_version;
        return { route: verified, waypoints: [] };
      }
      return;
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
    const points = (await findWaypoints(from, to, signal)).filter((point) => {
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
        const next = pinRouteStart(second?.route, join);
        if (second && next) {
          const { route: initial } = first;
          const borders = [...(initial.borders ?? []), ...(next.borders ?? [])];
          const incomplete = initial.borderDataIncomplete || next.borderDataIncomplete || !initial.borders || !next.borders;
          return {
            route: {
              ...initial,
              geometry: [...initial.geometry, ...next.geometry.slice(1)],
              distance_m: initial.distance_m + next.distance_m,
              duration_s: initial.duration_s + next.duration_s,
              borders: borders.length || !incomplete ? borders : undefined,
              borderDataIncomplete: incomplete ? true : undefined,
            },
            waypoints: [...first.waypoints, join, ...second.waypoints],
          };
        }
      }
    }
  }
  return find;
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
  const { route, waypoints } = remaining;
  const length = lineDistance(route.geometry);
  const considered = new Set(visited);
  const minimumDays = Math.ceil(route.duration_s / maximumDailyDrivingSeconds);
  const targetTime = Math.min(overnightTargetLimit, route.duration_s / minimumDays);
  const firstSearch = { time: targetTime, radiusKm: undefined };
  const widerSearchTimes = new Set(hotelSearchOffsets.map(offset => Math.min(targetTime + offset, overnightTargetLimit)));
  const searches = [firstSearch, ...[...widerSearchTimes].map(time => ({ time, radiusKm: overnightSearchRadiusKm }))];
  for (const { time, radiusKm } of searches) {
    signal.throwIfAborted();
    const target = pointAlongRoute(route.geometry, length * time / route.duration_s);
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
      const leg = pinRouteStart((await road(start.pinned ?? start.requested, hotel.position, waypoints))?.route, start.pinned);
      if (!leg || leg.duration_s > maximumDailyDrivingSeconds) {
        continue;
      }
      const roadAtHotel = roadCoordinate(leg.geometry.at(-1)!);
      const rest = await road(roadAtHotel, destination.position, waypoints);
      const onward = pinRouteStart(rest?.route, roadAtHotel);
      if (rest && onward && onward.duration_s < route.duration_s && onward.distance_m < route.distance_m
        && leg.distance_m + onward.distance_m - route.distance_m <= maximumOvernightDetourM) {
        return { hotel, route: leg, remaining: { ...rest, route: onward } };
      }
    }
  }
}

export async function buildDrivingItinerary<T extends DrivingStop, TRoute extends DrivingRoute>(
  from: T,
  to: T,
  route: Route<TRoute>,
  findHotels: FindHotels<T>,
  signal: AbortSignal,
  findWaypoints?: FindDrivingWaypoints,
  maximumDays = maximumDrivingDays,
): Promise<DrivingDay<T, TRoute>[]> {
  const findRoad = roadFinder(route, signal, findWaypoints);
  const direct = await findRoad(from.position, to.position);
  if (!direct) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  const days: DrivingDay<T, TRoute>[] = [];
  const visited = new Set([positionKey(from.position), positionKey(to.position)]);
  let start = from;
  let pinned: LonLat | undefined;
  let remaining = direct;
  while (remaining.route.duration_s > maximumDailyDrivingSeconds && days.length < maximumDays - 1) {
    const split = await findOvernightSplit({ requested: start.position, pinned }, to, remaining, findRoad, findHotels, visited, signal);
    if (!split) {
      throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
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
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  return [...days, {
    from: start,
    to,
    route: remaining.route,
    overnight: false,
  }];
}
