import type { AiImportDay } from './ai-preview-versions.js';
import type { AiCandidate } from './preview-providers.js';
import { normalizedStopName } from './road-trip-context.js';
import { addRoadTripDetour } from './road-trip-detours.js';
import type { LonLat } from '../geo/providers/index.js';
import {
  distanceFromPointToLine,
  validCoordinate,
} from '../geo/providers/geometry.js';
import { BffProblem } from '../http/bff-problem.js';

export type RoadTripStopOffer = {
  place_id: string;
  name: string;
  source_url: string;
  category: string;
  position: LonLat;
  routeOrder?: number;
  distance_from_route_m: number;
  added_distance_m: number;
};

type FindLandmarks = (center: LonLat, radiusKm: number, signal: AbortSignal) => Promise<readonly AiCandidate[]>;
type Drive = Parameters<typeof addRoadTripDetour>[2];

const maximumCandidateChecks = 8;
const maximumOffers = 3;
const maximumSearchDays = 6;
const maximumSearches = 8;
const searchRadiusKm = 30;

export async function findRoadTripStopOffers(
  days: readonly AiImportDay[],
  find: FindLandmarks,
  drive: Drive,
  maxDetourM: number,
  graphVersion: string,
  signal: AbortSignal,
  lastDaySections?: number,
): Promise<RoadTripStopOffer[]> {
  signal.throwIfAborted();
  if (maxDetourM <= 0) {
    return [];
  }
  const searchSignal = AbortSignal.any([signal, AbortSignal.timeout(22_000)]);
  const alreadyPlanned = new Set(days.flatMap(day => day.stops.map(stop => stop.sourceUrl)));
  const candidates = new Map<string, { day: AiImportDay; place: AiCandidate; offset: number }>();
  const stride = Math.max(1, Math.ceil(days.length / maximumSearchDays));
  const searchDays = days.filter((_, index) => index % stride === 0 || index === days.length - 1);
  const sectionLimit = (day: AiImportDay) => day === days.at(-1) ? lastDaySections : undefined;
  const searchPoints = searchDays.flatMap((day) => {
    const line = day.sections.slice(0, sectionLimit(day)).flatMap(section => section.geometry);
    const fractions = searchDays.length > 4 ? [0.5] : searchDays.length === 1 ? [0.2, 0.5, 0.8, 1] : [0.5, 1];
    return [...new Set(fractions.map(fraction => Math.round((line.length - 1) * fraction)))].flatMap(index =>
      line[index] ? [{ day, line, point: line[index] }] : [],
    );
  });
  for (const { day, line, point: [lon, lat] } of searchPoints.slice(0, maximumSearches)) {
    if (searchSignal.aborted) {
      break;
    }
    const places = await find({ lon, lat }, Math.min(maxDetourM / 1000, searchRadiusKm), searchSignal).catch(() => []);
    for (const place of places) {
      if (alreadyPlanned.has(place.sourceUrl) || !validCoordinate(place.position) || !normalizedStopName(place.name)) {
        continue;
      }
      const offset = distanceFromPointToLine(place.position, line);
      const previous = candidates.get(place.sourceUrl);
      if (offset <= maxDetourM && (!previous || offset < previous.offset)) {
        candidates.set(place.sourceUrl, { day, place, offset });
      }
    }
  }
  const ranked = [...candidates.values()].sort((a, b) => (b.place.touristPriority ?? 0) - (a.place.touristPriority ?? 0) || a.offset - b.offset);
  const nameCounts = new Map<string, number>();
  const choiceName = (place: AiCandidate) => place.name.normalize('NFKC').toLocaleLowerCase('ru').replace(/\s+/gu, ' ').trim();
  for (const { place } of ranked) {
    const name = choiceName(place);
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }
  const offers: RoadTripStopOffer[] = [];
  const availableDrive: Drive = (from, to) => searchSignal.aborted ? Promise.resolve(undefined) : drive(from, to);
  for (const { day, place } of ranked.filter(({ place }) => nameCounts.get(choiceName(place)) === 1).slice(0, maximumCandidateChecks)) {
    if (offers.length === maximumOffers || searchSignal.aborted) {
      break;
    }
    try {
      const { detour, routeOrder } = await addRoadTripDetour(day, [place], availableDrive, maxDetourM, graphVersion, sectionLimit(day));
      if (detour) {
        offers.push({
          ...detour,
          name: place.name,
          source_url: place.sourceUrl,
          category: place.category,
          position: place.position,
          routeOrder: days.indexOf(day) + (routeOrder ?? 0),
        });
      }
    }
    catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof BffProblem) || !['DEPENDENCY_UNAVAILABLE', 'ROUTE_BUILD_UNAVAILABLE'].includes(error.code)) {
        throw error;
      }
      break;
    }
  }
  signal.throwIfAborted();
  return offers;
}
