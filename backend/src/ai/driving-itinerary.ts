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

export interface DrivingRoute {
  geometry: GeoLine;
  distance_m: number;
  duration_s: number;
  graph_version: string;
}

export interface DrivingDay<T, TRoute extends DrivingRoute = DrivingRoute> {
  from: T;
  to: T;
  route: TRoute;
  overnight: boolean;
}

type DrivingStop = { position: LonLat };
type Route<TRoute extends DrivingRoute> = (from: LonLat, to: LonLat) => Promise<TRoute | undefined>;
type FindHotels<T> = (target: LonLat, signal: AbortSignal, radiusKm?: number) => Promise<readonly T[]>;
type Split<T, TRoute extends DrivingRoute> = { hotel: T; route: TRoute; remaining: TRoute };

const hotelSearchOffsets = [0, 3600, -3600, 7200, -7200, 10_800, -10_800];
const overnightSearchRadiusKm = 35;
const maximumOvernightDetourM = 75_000;
const overnightTargetLimit = maximumDailyDrivingSeconds - 900;
const maximumHotelsPerSearch = 4;
const maximumDrivingDays = 14;
const overnightSnapToleranceM = 2;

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

async function findOvernightSplit<T extends DrivingStop, TRoute extends DrivingRoute>(
  start: { requested: LonLat; pinned?: LonLat },
  destination: T,
  remaining: TRoute,
  route: Route<TRoute>,
  findHotels: FindHotels<T>,
  visited: ReadonlySet<string>,
  signal: AbortSignal,
): Promise<Split<T, TRoute> | undefined> {
  const length = lineDistance(remaining.geometry);
  const considered = new Set(visited);
  const minimumDays = Math.ceil(remaining.duration_s / maximumDailyDrivingSeconds);
  const targetTime = Math.min(overnightTargetLimit, remaining.duration_s / minimumDays);
  const firstSearch = { time: targetTime, radiusKm: undefined };
  const widerSearchTimes = new Set(hotelSearchOffsets.map(offset => Math.min(targetTime + offset, overnightTargetLimit)));
  const searches = [firstSearch, ...[...widerSearchTimes].map(time => ({ time, radiusKm: overnightSearchRadiusKm }))];
  for (const { time, radiusKm } of searches) {
    signal.throwIfAborted();
    const target = pointAlongRoute(remaining.geometry, length * time / remaining.duration_s);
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
      const leg = pinRouteStart(await route(start.pinned ?? start.requested, hotel.position), start.pinned);
      if (!leg || leg.duration_s > maximumDailyDrivingSeconds) {
        continue;
      }
      const roadAtHotel = roadCoordinate(leg.geometry.at(-1)!);
      const onward = pinRouteStart(await route(roadAtHotel, destination.position), roadAtHotel);
      if (onward && onward.duration_s < remaining.duration_s && onward.distance_m < remaining.distance_m
        && leg.distance_m + onward.distance_m - remaining.distance_m <= maximumOvernightDetourM) {
        return { hotel, route: leg, remaining: onward };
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
): Promise<DrivingDay<T, TRoute>[]> {
  signal.throwIfAborted();
  const direct = validateRoute(await route(from.position, to.position));
  signal.throwIfAborted();
  if (!direct) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  const verifiedRoute: Route<TRoute> = async (start, end) => {
    signal.throwIfAborted();
    const result = await route(start, end);
    signal.throwIfAborted();
    return validateRoute(result, direct.graph_version);
  };
  const days: DrivingDay<T, TRoute>[] = [];
  const visited = new Set([positionKey(from.position), positionKey(to.position)]);
  let start = from;
  let pinned: LonLat | undefined;
  let remaining = direct;
  while (remaining.duration_s > maximumDailyDrivingSeconds && days.length < maximumDrivingDays - 1) {
    const split = await findOvernightSplit({ requested: start.position, pinned }, to, remaining, verifiedRoute, findHotels, visited, signal);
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
  if (remaining.duration_s > maximumDailyDrivingSeconds) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  return [...days, {
    from: start,
    to,
    route: remaining,
    overnight: false,
  }];
}
