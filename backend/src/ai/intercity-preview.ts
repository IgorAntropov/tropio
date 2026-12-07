import { randomUUID } from 'node:crypto';
import type {
  GeoProviders,
  LonLat,
} from '../geo/providers/index.js';
import { BffProblem } from '../http/bff-problem.js';
import type { AiImportDay } from './ai-preview-versions.js';
import {
  buildDrivingItinerary,
  drivingRouteDistanceLimit,
} from './driving-itinerary.js';
import type {
  DrivingRoute,
  FindDrivingWaypoints,
} from './driving-itinerary.js';
import type {
  AiCandidate,
  AiPreviewProviders,
} from './preview-providers.js';
import {
  buildWalkingOrder,
  connectWalkingPositions,
} from './walking-order.js';

const maximumCombinedDrivingSeconds = 4 * 60 * 60;
type Stop = AiImportDay['stops'][number];
const maximumCachedDrivingPreviews = 40;

type TimedProgram = {
  anchor: Stop;
  totalDays: number;
  build: (programDays: number) => Promise<readonly AiImportDay[]>;
};

export function splitIntercityDays(days: readonly AiImportDay[], overnightBaseUnavailable?: true) {
  const start = days[0]?.stops[0];
  const finalDrive = days.findLast(day => day.sections[0]?.transportMode === 'car');
  if (!start || !finalDrive) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  const base = overnightBaseUnavailable ? undefined : finalDrive.stops[1];
  const walkingDays = days.filter(day => day.sections.some(section => section.transportMode !== 'car'));
  return {
    start,
    base,
    walkingDays: walkingDays.map((day, index) => {
      const driving = day.sections[0]?.transportMode === 'car';
      const linkedStart = driving || base !== undefined || index > 0;
      const prefix = (linkedStart ? 1 : 0) + (driving && base ? 1 : 0);
      return {
        ...day,
        endsAtHotel: undefined,
        stops: day.stops.slice(prefix, day.endsAtHotel ? -1 : undefined),
        sections: day.sections.slice(prefix, day.endsAtHotel ? -1 : undefined),
      };
    }),
  };
}

export async function planIntercityDays(
  start: Stop,
  program: readonly AiImportDay[] | TimedProgram,
  graphVersion: string,
  preview: GeoProviders['preview'],
  findHotels: NonNullable<AiPreviewProviders['findOvernightHotels']>,
  walk: GeoProviders['preview'],
  linkDays: (previous: AiImportDay, day: AiImportDay) => Promise<AiImportDay>,
  signal: AbortSignal,
  options: { revision?: { base?: Stop }; findWaypoints?: FindDrivingWaypoints } = {},
): Promise<{ days: readonly AiImportDay[]; overnightBaseUnavailable?: true }> {
  const { revision, findWaypoints } = options;
  const drivingPreviews = new Map<string, Awaited<ReturnType<GeoProviders['preview']>>>();
  const timed = 'build' in program ? program : undefined;
  const walkingStart = 'build' in program ? program.anchor : program[0]!.stops[0]!;
  const programFor = async (separateDrivingDays: number) => 'build' in program
    ? program.build(program.totalDays - separateDrivingDays)
    : program;
  const hotels = revision?.base ? [revision.base] : await findHotels(walkingStart.position, signal);
  let noProgramTime = false;
  let hasProgramTime = false;
  for (const target of hotels.slice(0, 3)) {
    try {
      const legs = await buildDrivingItinerary(start, target, drive, findHotels, signal, findWaypoints);
      const finalLeg = legs.at(-1)!;
      const combined = finalLeg.route.duration_s <= maximumCombinedDrivingSeconds;
      const separateDrivingDays = legs.length - Number(combined);
      if (timed && separateDrivingDays >= timed.totalDays) {
        noProgramTime = true;
        continue;
      }
      hasProgramTime = true;
      const walkingDays = await programFor(separateDrivingDays);
      const transferDays = legs.map(({ from, to, route }) => ({
        description: `Переезд · ${to.name}`,
        stops: [from, to],
        sections: [{ ...route, transportMode: 'car' as const }],
      }));
      const arrival = transferDays.at(-1)!;
      const [lon, lat] = finalLeg.route.geometry.at(-1)!;
      const walks: AiImportDay[] = [];
      let departure: Stop = target;
      const connectWalk = revision ? connectHotelWalk : connectInitialHotelWalk;
      for (const [index, day] of walkingDays.entries()) {
        const last = index === walkingDays.length - 1;
        const returnStop = last ? undefined : { ...target, id: randomUUID() };
        walks.push(await connectWalk(day, departure, returnStop, { lon, lat }, walk, signal));
        if (returnStop) {
          departure = returnStop;
        }
      }
      const [firstWalk, ...rest] = walks;
      if (combined) {
        return { days: checkedDays([...transferDays.slice(0, -1), {
          ...firstWalk!,
          stops: [arrival.stops[0]!, ...firstWalk!.stops],
          sections: [...arrival.sections, ...firstWalk!.sections],
        }, ...rest]) };
      }
      return { days: checkedDays([...transferDays, ...walks]) };
    }
    catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof BffProblem) || error.code !== 'ROUTE_BUILD_UNAVAILABLE') {
        throw error;
      }
    }
  }
  const potentialDirect = await drive(start.position, walkingStart.position);
  if (!canCombine(potentialDirect)) {
    throw new BffProblem(noProgramTime && !hasProgramTime ? 'AI_TRIP_DURATION_TOO_SHORT' : 'ROUTE_BUILD_UNAVAILABLE');
  }
  const walkingDays = await programFor(0);
  const first = walkingDays[0]!;
  const direct = timed ? await drive(start.position, first.stops[0]!.position) : potentialDirect;
  if (!canCombine(direct)) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  const [lon, lat] = direct.geometry.at(-1)!;
  const [firstWalkingSection, ...followingSections] = first.sections;
  const [walkLon, walkLat] = firstWalkingSection!.geometry[0]!;
  const firstSection = lon === walkLon && lat === walkLat
    ? firstWalkingSection!
    : await connectWalkingPositions({ lon, lat }, { lon: walkLon, lat: walkLat }, walk, signal).then(approach => ({
        geometry: [...approach.geometry, ...firstWalkingSection!.geometry.slice(1)],
        distance_m: approach.distance_m + firstWalkingSection!.distance_m,
        duration_s: approach.duration_s + firstWalkingSection!.duration_s,
        borders: approach.borders && firstWalkingSection!.borders && [...approach.borders, ...firstWalkingSection!.borders],
      }));
  const linked: AiImportDay[] = [{
    ...first,
    stops: [start, ...first.stops],
    sections: [{ ...direct, transportMode: 'car' }, firstSection, ...followingSections],
  }];
  for (const day of walkingDays.slice(1)) {
    linked.push(await linkDays(linked.at(-1)!, day));
  }
  return { days: linked, overnightBaseUnavailable: true };

  async function drive(from: AiCandidate['position'], to: AiCandidate['position']): Promise<DrivingRoute | typeof drivingRouteDistanceLimit | undefined> {
    signal.throwIfAborted();
    const key = `${from.lon},${from.lat}:${to.lon},${to.lat}`;
    const cached = drivingPreviews.get(key);
    const route = cached ?? await preview({
      from,
      to,
      transport_mode: 'car',
      build_mode: 'automatic',
      graphVersion,
      includeBorders: true,
      routeOnly: true,
      signal,
    });
    if (!cached && drivingPreviews.size < maximumCachedDrivingPreviews) {
      drivingPreviews.set(key, route);
    }
    if (route.distanceLimitExceeded) {
      return drivingRouteDistanceLimit;
    }
    if (route.status !== 'available' || !route.geometry || route.distance_m === null || route.duration_s === null) {
      return;
    }
    if (route.graph_version !== graphVersion) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    return {
      geometry: route.geometry,
      distance_m: route.distance_m,
      duration_s: route.duration_s,
      graph_version: graphVersion,
      borders: route.borders,
    };
  }
}

function canCombine(route: DrivingRoute | typeof drivingRouteDistanceLimit | undefined): route is DrivingRoute {
  return Boolean(route && route !== drivingRouteDistanceLimit
    && Number.isFinite(route.duration_s) && route.duration_s > 0 && route.duration_s <= maximumCombinedDrivingSeconds
    && Number.isFinite(route.distance_m) && route.distance_m > 0);
}

export async function connectHotelWalk(
  day: AiImportDay,
  departure: AiImportDay['stops'][number],
  returnStop: AiImportDay['stops'][number] | undefined,
  hotelPosition: LonLat,
  walk: GeoProviders['preview'],
  signal: AbortSignal,
): Promise<AiImportDay> {
  const [lon, lat] = day.sections[0]!.geometry[0]!;
  const outbound = await connectWalkingPositions(hotelPosition, { lon, lat }, walk, signal);
  const stops = [departure, ...day.stops];
  const sections = [outbound, ...day.sections];
  if (!returnStop) {
    return { ...day, stops, sections };
  }
  const [finishLon, finishLat] = day.sections.at(-1)!.geometry.at(-1)!;
  const inbound = await connectWalkingPositions({ lon: finishLon, lat: finishLat }, hotelPosition, walk, signal);
  return {
    ...day,
    endsAtHotel: true,
    stops: [...stops, returnStop],
    sections: [...sections, inbound],
  };
}

async function connectInitialHotelWalk(
  day: AiImportDay,
  departure: AiImportDay['stops'][number],
  returnStop: AiImportDay['stops'][number] | undefined,
  hotelPosition: LonLat,
  walk: GeoProviders['preview'],
  signal: AbortSignal,
): Promise<AiImportDay> {
  const reorderable = returnStop ? day.stops : day.stops.slice(0, -1);
  for (const [index] of reorderable.entries()) {
    try {
      if (index === 0) {
        return await connectHotelWalk(day, departure, returnStop, hotelPosition, walk, signal);
      }
      const stops = [...reorderable.slice(index), ...reorderable.slice(0, index)];
      if (!returnStop) {
        stops.push(day.stops.at(-1)!);
      }
      const route = await buildWalkingOrder(stops.map(stop => stop.position), walk, signal);
      return await connectHotelWalk({ ...day, stops, sections: route.sections }, departure, returnStop, hotelPosition, walk, signal);
    }
    catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof BffProblem) || error.code !== 'ROUTE_BUILD_UNAVAILABLE') {
        throw error;
      }
    }
  }
  throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
}

function checkedDays(days: readonly AiImportDay[]) {
  if (days.length > 14) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  return days;
}
