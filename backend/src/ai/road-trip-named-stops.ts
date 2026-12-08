import type {
  GeoLine,
  LonLat,
} from '../geo/providers/index.js';
import {
  distanceBetween,
  validCoordinate,
} from '../geo/providers/geometry.js';
import { BffProblem } from '../http/bff-problem.js';
import type { AiImportDay } from './ai-preview-versions.js';
import {
  drivingRouteDistanceLimit,
  maximumDailyDrivingSeconds,
} from './driving-itinerary.js';
import type { DrivingRoute } from './driving-itinerary.js';
import type { AiCandidate } from './preview-providers.js';
import type { RoadTripStop } from './road-trip-context.js';

export type UnresolvedRoadTripStop = { name: string; reason: 'not_found' | 'ambiguous' | 'unreachable'; options?: string[] };
type RoadStop = AiCandidate & { visitMinutes?: number };
type Drive = (from: LonLat, to: LonLat) => Promise<DrivingRoute | typeof drivingRouteDistanceLimit | undefined>;
type Connect = (from: RoadStop, to: RoadStop, drive: Drive) => Promise<AiImportDay[]>;
type FindHotels = (center: LonLat, signal: AbortSignal) => Promise<readonly RoadStop[]>;
type Resolve = (name: string, around: LonLat, signal: AbortSignal, corridor: GeoLine) => Promise<RoadStop | undefined>;

interface NamedStopOptions {
  buildLeg: Connect;
  drive: Drive;
  findHotels: FindHotels;
  maximumDays: number;
  resolve?: Resolve;
  signal: AbortSignal;
}

const maximumDailyProgramSeconds = 16 * 3600;
const fullVisitMinutes = 8 * 60;
const fullVisitDrivingSeconds = 2 * 3600;
const maximumRoadPointOffsetM = 50;
const maximumRoadJoinM = 2;
const maximumStopsPerDay = 9;
const maximumHotelChoices = 4;
const maximumAmbiguousChoices = 4;

function point([lon, lat]: readonly [number, number]): LonLat {
  return { lon, lat };
}

function maxDriveTime(stops: readonly { visitMinutes?: number }[]) {
  const visitSeconds = stops.reduce((total, stop) => total + (stop.visitMinutes ?? 0) * 60, 0);
  const driveLimit = stops.some(stop => (stop.visitMinutes ?? 0) >= fullVisitMinutes) ? fullVisitDrivingSeconds : maximumDailyDrivingSeconds;
  return Math.min(driveLimit, maximumDailyProgramSeconds - visitSeconds);
}

function fits(day: AiImportDay) {
  return day.stops.length <= maximumStopsPerDay
    && day.sections.reduce((seconds, section) => seconds + section.duration_s, 0) <= maxDriveTime(day.stops);
}

function roadResult(result: Awaited<ReturnType<Drive>>): result is DrivingRoute {
  return Boolean(result && result !== drivingRouteDistanceLimit);
}

function samePoint(left: LonLat, right: LonLat) {
  return left.lon === right.lon && left.lat === right.lat;
}

function searchCorridor(days: readonly AiImportDay[], destination: RoadStop) {
  const sections = [];
  for (const day of days) {
    const finish = day.stops.findIndex(stop => stop.id === destination.id);
    sections.push(...(finish < 0 ? day.sections : day.sections.slice(0, finish)));
    if (finish >= 0) {
      break;
    }
  }
  const midpoint = sections[Math.floor(sections.length / 2)];
  return {
    around: midpoint ? point(midpoint.geometry[Math.floor(midpoint.geometry.length / 2)]!) : destination.position,
    corridor: sections.flatMap(section => section.geometry),
  };
}

async function buildLeg(from: RoadStop, to: RoadStop, options: NamedStopOptions) {
  const availableSeconds = maxDriveTime([to]);
  if (availableSeconds <= 0) {
    return;
  }
  const visitReserve = maximumDailyDrivingSeconds - availableSeconds;
  const driveWithVisit: Drive = async (start, end) => {
    const route = await options.drive(start, end);
    return visitReserve && roadResult(route) && samePoint(end, to.position)
      ? { ...route, duration_s: route.duration_s + visitReserve }
      : route;
  };
  const days = await options.buildLeg(from, to, driveWithVisit).catch((error: unknown) => {
    options.signal.throwIfAborted();
    if (!(error instanceof BffProblem) || error.code !== 'ROUTE_BUILD_UNAVAILABLE') {
      throw error;
    }
  });
  if (!days?.length || distanceBetween(from.position, point(days[0]!.sections[0]!.geometry[0]!)) > maximumRoadPointOffsetM) {
    return;
  }
  const last = days.at(-1)!;
  const section = last.sections.at(-1)!;
  if (section.duration_s <= visitReserve || distanceBetween(to.position, point(section.geometry.at(-1)!)) > maximumRoadPointOffsetM) {
    return;
  }
  const actual = { ...last, sections: [...last.sections.slice(0, -1), { ...section, duration_s: section.duration_s - visitReserve }] };
  return fits(actual) ? [...days.slice(0, -1), actual] : undefined;
}

function alignStart(days: readonly AiImportDay[], start: LonLat) {
  const first = days[0]!;
  const section = first.sections[0]!;
  if (distanceBetween(start, point(section.geometry[0]!)) > maximumRoadJoinM) {
    return;
  }
  const geometry: GeoLine = [[start.lon, start.lat], ...section.geometry.slice(1)];
  return [{ ...first, sections: [{ ...section, geometry }, ...first.sections.slice(1)] }, ...days.slice(1)];
}

function joinDays(previous: AiImportDay, days: readonly AiImportDay[], hasMoreTargets: boolean) {
  const first = days[0]!;
  const day = { ...first, stops: [...previous.stops, ...first.stops.slice(1)], sections: [...previous.sections, ...first.sections] };
  if (days.length === 1 && hasMoreTargets && day.stops.length === maximumStopsPerDay) {
    return;
  }
  return fits(day) ? [day, ...days.slice(1)] : undefined;
}

async function continueAfterOvernight(day: AiImportDay, start: LonLat, target: RoadStop, options: NamedStopOptions) {
  const { drive, findHotels, signal } = options;
  const visited = new Set(day.stops.map(stop => stop.sourceUrl));
  const hotels = await findHotels(start, signal);
  for (const hotel of hotels.slice(0, maximumHotelChoices)) {
    signal.throwIfAborted();
    if (visited.has(hotel.sourceUrl) || !validCoordinate(hotel.position)) {
      continue;
    }
    const approach = await drive(start, hotel.position);
    if (!roadResult(approach) || distanceBetween(start, point(approach.geometry[0]!)) > maximumRoadJoinM) {
      continue;
    }
    const parked = point(approach.geometry.at(-1)!);
    if (distanceBetween(parked, hotel.position) > maximumRoadPointOffsetM) {
      continue;
    }
    const geometry: GeoLine = [[start.lon, start.lat], ...approach.geometry.slice(1)];
    const overnight: AiImportDay = {
      ...day,
      description: `Переезд · ${hotel.name}`,
      endsAtHotel: true,
      stops: [...day.stops, { ...hotel, position: parked }],
      sections: [...day.sections, { ...approach, geometry, transportMode: 'car' }],
    };
    if (!fits(overnight)) {
      continue;
    }
    const continuation = await buildLeg({ ...hotel, position: parked }, target, options);
    const next = continuation && alignStart(continuation, parked);
    if (next) {
      return [overnight, ...next];
    }
  }
}

async function buildProgram(start: RoadStop, targets: readonly RoadStop[], options: NamedStopOptions) {
  const days: AiImportDay[] = [];
  let from = start;
  for (const [index, to] of targets.entries()) {
    options.signal.throwIfAborted();
    const leg = await buildLeg(from, to, options);
    const previous = days.at(-1);
    if (!previous) {
      if (!leg) {
        return;
      }
      days.push(...leg);
    }
    else {
      const continuation = leg && alignStart(leg, from.position);
      const packed = continuation && joinDays(previous, continuation, index < targets.length - 1);
      const next = packed ?? await continueAfterOvernight(previous, from.position, to, options);
      if (!next) {
        return;
      }
      days.splice(-1, 1, ...next);
    }
    if (days.length > options.maximumDays) {
      return;
    }
    const finish = days.at(-1)!.sections.at(-1)!.geometry.at(-1)!;
    from = { ...to, visitMinutes: undefined, position: point(finish) };
  }
  return days;
}

export async function planRoadTripStops(
  base: AiImportDay[],
  origin: RoadStop,
  destination: RoadStop,
  visits: readonly RoadTripStop[],
  home: RoadStop | undefined,
  options: NamedStopOptions,
) {
  const verified: RoadStop[] = [];
  const resolved: RoadTripStop[] = [];
  const unresolved: UnresolvedRoadTripStop[] = [];
  const end = home ? [destination, home] : [destination];
  const { around, corridor } = searchCorridor(base, destination);
  let days = base;
  for (const { name, visit_minutes, offeredPlace } of visits) {
    options.signal.throwIfAborted();
    let place: RoadStop | undefined;
    try {
      place = offeredPlace ?? await options.resolve?.(name, around, options.signal, corridor);
    }
    catch (error) {
      options.signal.throwIfAborted();
      if (!(error instanceof BffProblem) || (error.code !== 'AI_DESTINATION_AMBIGUOUS' && error.code !== 'AI_DESTINATION_NOT_FOUND')) {
        throw error;
      }
      const ambiguous = error.code === 'AI_DESTINATION_AMBIGUOUS';
      const choices = ambiguous ? error.details?.destinationOptions?.slice(0, maximumAmbiguousChoices) : undefined;
      unresolved.push({ name, reason: ambiguous ? 'ambiguous' : 'not_found', ...(choices?.length ? { options: choices } : {}) });
      continue;
    }
    if (!place) {
      unresolved.push({ name, reason: 'not_found' });
      continue;
    }
    if (!validCoordinate(place.position) || (visit_minutes !== undefined && (!Number.isInteger(visit_minutes) || visit_minutes <= 0))) {
      unresolved.push({ name, reason: 'unreachable' });
      continue;
    }
    const visit = { ...place, ...(visit_minutes === undefined ? {} : { visitMinutes: visit_minutes }) };
    const next = await buildProgram(origin, [...verified, visit, ...end], options);
    if (next) {
      verified.push(visit);
      resolved.push({ name, offeredPlace: place });
      days = next;
    }
    else {
      unresolved.push({ name, reason: 'unreachable' });
    }
  }
  return {
    days,
    unresolved,
    resolved,
    included: verified.length > 0,
  };
}
