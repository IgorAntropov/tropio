import type {
  GeoLine,
  LonLat,
} from '../geo/providers/geometry.js';
import {
  distanceBetween,
  lineDistance,
  validCoordinate,
} from '../geo/providers/geometry.js';
import { BffProblem } from '../http/bff-problem.js';
import type {
  AiImportDay,
  AiPreviewSection,
} from './ai-preview-versions.js';
import type { DrivingRoute } from './driving-itinerary.js';
import {
  combinedRoadToll,
  drivingRouteDistanceLimit,
  maximumDailyDrivingSeconds,
} from './driving-itinerary.js';
import type { AiCandidate } from './preview-providers.js';

type Drive = (from: LonLat, to: LonLat) => Promise<DrivingRoute | typeof drivingRouteDistanceLimit | undefined>;
type Detour = { place_id: string; distance_from_route_m: number; added_distance_m: number };
type Anchor = { section: number; vertex: number; position: LonLat; offset: number };

const maximumCandidateProbes = 3;
const maximumSnapDifferenceM = 2;
const maximumPoiSnapM = 50;

function coordinate([lon, lat]: GeoLine[number]): LonLat {
  return { lon, lat };
}

function closestVertex(point: LonLat, line: GeoLine) {
  const longitudeScale = Math.cos(point.lat * Math.PI / 180);
  let closest = 0;
  let minimum = Infinity;
  for (const [index, [lon, lat]] of line.entries()) {
    const longitudeDifference = Math.abs(lon - point.lon);
    const [dx, dy] = [Math.min(longitudeDifference, 360 - longitudeDifference) * longitudeScale, lat - point.lat];
    const distance = dx * dx + dy * dy;
    if (distance < minimum) {
      closest = index;
      minimum = distance;
    }
  }
  return closest;
}

function closestAnchor(point: LonLat, sections: readonly AiPreviewSection[]) {
  let closest: Anchor | undefined;
  for (const [section, { geometry }] of sections.entries()) {
    const vertex = closestVertex(point, geometry);
    const position = coordinate(geometry[vertex]!);
    const offset = distanceBetween(position, point);
    if (!closest || offset < closest.offset) {
      closest = {
        section,
        vertex,
        position,
        offset,
      };
    }
  }
  return closest;
}

function eligibleRoute(route: Awaited<ReturnType<Drive>>, maximumM: number, graphVersion: string): route is DrivingRoute {
  if (!route || route === drivingRouteDistanceLimit) {
    return false;
  }
  if (route.graph_version !== graphVersion) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return route.geometry.length >= 2 && route.geometry.every(point => validCoordinate(coordinate(point)))
    && Number.isFinite(route.distance_m) && route.distance_m > 0 && route.distance_m <= maximumM
    && Number.isFinite(route.duration_s) && route.duration_s > 0
    && !route.borderDataIncomplete && route.borders?.length === 0;
}

export async function addRoadTripDetour(
  day: AiImportDay,
  candidates: readonly AiCandidate[],
  drive: Drive,
  maxDetourM: number,
  graphVersion: string,
  searchableSections = day.sections.length,
): Promise<{ day: AiImportDay; detour?: Detour; routeOrder?: number }> {
  const { sections, stops } = day;
  if (maxDetourM <= 0 || !sections.length || stops.length !== sections.length + 1
    || sections.some(section => section.transportMode !== 'car' || section.geometry.length < 2)) {
    return { day };
  }
  const drivingTime = sections.reduce((total, section) => total + section.duration_s, 0);
  const search = sections.slice(0, searchableSections);
  const visited = new Set(stops.map(stop => stop.sourceUrl));
  const nearby = candidates.flatMap((place) => {
    if (visited.has(place.sourceUrl) || !validCoordinate(place.position)) {
      return [];
    }
    visited.add(place.sourceUrl);
    const anchor = closestAnchor(place.position, search);
    return anchor && anchor.offset <= maxDetourM ? [{ ...anchor, place }] : [];
  });
  nearby.sort((a, b) => a.offset - b.offset);

  for (const { place, section, vertex, position } of nearby.slice(0, maximumCandidateProbes)) {
    const outbound = await drive(position, place.position);
    if (!eligibleRoute(outbound, maxDetourM, graphVersion) || distanceBetween(position, coordinate(outbound.geometry[0]!)) > maximumSnapDifferenceM
      || drivingTime + outbound.duration_s >= maximumDailyDrivingSeconds) {
      continue;
    }
    const poiOnRoad = outbound.geometry.at(-1)!;
    if (distanceBetween(place.position, coordinate(poiOnRoad)) > maximumPoiSnapM) {
      continue;
    }
    const inbound = await drive(coordinate(poiOnRoad), position);
    if (!eligibleRoute(inbound, maxDetourM, graphVersion) || distanceBetween(coordinate(poiOnRoad), coordinate(inbound.geometry[0]!)) > maximumSnapDifferenceM
      || distanceBetween(position, coordinate(inbound.geometry.at(-1)!)) > maximumSnapDifferenceM
      || drivingTime + outbound.duration_s + inbound.duration_s > maximumDailyDrivingSeconds) {
      continue;
    }

    const base = sections[section]!;
    const prefix = base.geometry.slice(0, vertex + 1);
    const suffix = base.geometry.slice(vertex);
    const prefixLength = lineDistance(prefix);
    const ratio = prefixLength / (prefixLength + lineDistance(suffix));
    const prefixDistance = base.distance_m * ratio;
    const prefixDuration = base.duration_s * ratio;
    const extraDistance = outbound.distance_m + inbound.distance_m;
    const toll = combinedRoadToll([base, outbound, inbound]);
    return {
      day: {
        ...day,
        stops: stops.toSpliced(section + 1, 0, place),
        sections: sections.toSpliced(section, 1,
          {
            ...base,
            geometry: [...prefix, ...outbound.geometry.slice(1)],
            distance_m: prefixDistance + outbound.distance_m,
            duration_s: prefixDuration + outbound.duration_s,
            toll,
          },
          {
            transportMode: 'car',
            borders: [],
            geometry: [poiOnRoad, ...inbound.geometry.slice(1, -1), ...suffix],
            distance_m: base.distance_m - prefixDistance + inbound.distance_m,
            duration_s: base.duration_s - prefixDuration + inbound.duration_s,
            toll: toll === false ? false : undefined,
          },
        ),
      },
      detour: {
        place_id: place.id,
        distance_from_route_m: Math.max(outbound.distance_m, inbound.distance_m),
        added_distance_m: extraDistance,
      },
      routeOrder: (section + ratio) / sections.length,
    };
  }
  return { day };
}
