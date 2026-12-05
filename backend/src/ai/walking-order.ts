import {
  distanceBetween,
  validCoordinate,
} from '../geo/providers/geometry.js';
import type {
  GeoLine,
  LonLat,
  Preview,
  PreviewRequest,
} from '../geo/providers/index.js';
import { BffProblem } from '../http/bff-problem.js';
import type { AiPreviewSection } from './ai-preview-versions.js';

type Walk = {
  from: LonLat;
  to: LonLat;
  geometry: GeoLine;
  distance_m: number;
  duration_s: number;
  graph_version: string;
  borders?: AiPreviewSection['borders'];
};

type WalkingOrder = Pick<Walk, 'geometry' | 'distance_m' | 'duration_s' | 'graph_version'> & {
  order: number[];
  sections: AiPreviewSection[];
};

type FindWalk = (from: LonLat, to: LonLat) => Promise<Walk | undefined>;

export const walkingSnapToleranceM = 5;

const permutations = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
] as const;

function samePosition(a: LonLat, b: LonLat): boolean {
  return a.lon === b.lon && a.lat === b.lat;
}

function readWalk(result: Preview, from: LonLat, to: LonLat, graphVersion: string): Walk | undefined {
  if (result.status === 'unavailable') {
    return undefined;
  }
  const { geometry, distance_m, duration_s } = result;
  const start = result.from.snapped;
  const finish = result.to.snapped;
  if (!start || !finish || !geometry || geometry.length < 2
    || !geometry.every(([lon, lat]) => validCoordinate({ lon, lat }))
    || geometry[0]![0] !== start.lon || geometry[0]![1] !== start.lat
    || geometry.at(-1)![0] !== finish.lon || geometry.at(-1)![1] !== finish.lat
    || distanceBetween(from, start) > 50 || distanceBetween(to, finish) > 50) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  if (distance_m === 0 && duration_s === 0 && geometry.every(([lon, lat]) => lon === start.lon && lat === start.lat)) {
    return undefined;
  }
  if (distance_m === null || !Number.isFinite(distance_m) || distance_m <= 0
    || duration_s === null || !Number.isFinite(duration_s) || duration_s <= 0) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return {
    from: start,
    to: finish,
    geometry,
    distance_m,
    duration_s,
    graph_version: graphVersion,
    borders: result.borders,
  };
}

function walkFinder(
  preview: (request: PreviewRequest) => Promise<Preview>,
  signal: AbortSignal,
): FindWalk {
  let graphVersion: string | undefined;
  return async (from, to) => {
    signal.throwIfAborted();
    const result = await preview({
      from,
      to,
      transport_mode: 'foot',
      build_mode: 'automatic',
      includeBorders: true,
    });
    signal.throwIfAborted();
    if (!result.graph_version?.trim() || (graphVersion && result.graph_version !== graphVersion)) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    graphVersion = result.graph_version;
    return readWalk(result, from, to, graphVersion);
  };
}

function cachedWalks(findWalk: FindWalk): FindWalk {
  const cache = new Map<string, ReturnType<FindWalk>>();
  return (from, to) => {
    const key = `${from.lon},${from.lat}/${to.lon},${to.lat}`;
    const previous = cache.get(key);
    if (previous) {
      return previous;
    }
    const walk = findWalk(from, to);
    cache.set(key, walk);
    return walk;
  };
}

export function summarizeWalkingSections(sections: readonly AiPreviewSection[]) {
  return {
    geometry: sections.flatMap((section, index) => index ? section.geometry.slice(1) : section.geometry),
    distance_m: sections.reduce((total, section) => total + section.distance_m, 0),
    duration_s: sections.reduce((total, section) => total + section.duration_s, 0),
  };
}

async function joinWalkingOrder(order: readonly number[], walks: readonly Walk[], getWalk: FindWalk): Promise<WalkingOrder | undefined> {
  const sections: AiPreviewSection[] = [];
  for (const [index, walk] of walks.entries()) {
    const next = walks[index + 1];
    let connector: Walk | undefined;
    if (next && !samePosition(walk.to, next.from)) {
      connector = await getWalk(walk.to, next.from);
      if (!connector || !samePosition(connector.from, walk.to) || !samePosition(connector.to, next.from)) {
        return undefined;
      }
    }
    sections.push({
      geometry: connector ? [...walk.geometry, ...connector.geometry.slice(1)] : walk.geometry,
      distance_m: walk.distance_m + (connector?.distance_m ?? 0),
      duration_s: walk.duration_s + (connector?.duration_s ?? 0),
      borders: walk.borders && (!connector || connector.borders) ? [...walk.borders, ...(connector?.borders ?? [])] : undefined,
    });
  }
  return {
    order: [...order],
    ...summarizeWalkingSections(sections),
    graph_version: walks[0]!.graph_version,
    sections,
  };
}

async function walkingMatrix(positions: readonly LonLat[], indices: readonly number[], getWalk: FindWalk) {
  const walks: (Walk | undefined)[][] = indices.map(() => []);
  for (const [fromIndex, from] of indices.entries()) {
    for (const [toIndex, to] of indices.entries()) {
      if (fromIndex !== toIndex) {
        walks[fromIndex]![toIndex] = await getWalk(positions[from]!, positions[to]!);
      }
    }
  }
  return walks;
}

async function bestWalkingOrder(indices: readonly number[], walks: (Walk | undefined)[][], getWalk: FindWalk) {
  let best: WalkingOrder | undefined;
  for (const order of permutations) {
    const [start, middle, finish] = order;
    const first = walks[start]![middle];
    const second = walks[middle]![finish];
    if (!first || !second) {
      continue;
    }
    const baseDuration = first.duration_s + second.duration_s;
    if (best && baseDuration > best.duration_s) {
      continue;
    }

    const candidate = await joinWalkingOrder(order.map(index => indices[index]!), [first, second], getWalk);
    if (candidate && (!best || candidate.duration_s < best.duration_s
      || (candidate.duration_s === best.duration_s && candidate.distance_m < best.distance_m))) {
      best = candidate;
    }
  }

  return best;
}

export async function optimizeWalkingOrder(
  positions: readonly LonLat[],
  preview: (request: PreviewRequest) => Promise<Preview>,
  signal: AbortSignal,
  reserves: readonly LonLat[] = [],
): Promise<WalkingOrder> {
  if (positions.length !== 3 || !positions.every(validCoordinate)
    || new Set(positions.map(({ lon, lat }) => `${lon},${lat}`)).size !== 3) {
    throw new BffProblem('INVALID_REQUEST');
  }

  const getWalk = cachedWalks(walkFinder(preview, signal));
  const planned = [0, 1, 2];
  const walks = await walkingMatrix(positions, planned, getWalk);
  const original = await bestWalkingOrder(planned, walks, getWalk);
  if (original) {
    return original;
  }

  const positionsWithReserves = [...positions, ...reserves];
  const connected = walks.map((outbound, index) => outbound.filter(Boolean).length + walks.filter(row => row[index]).length);
  for (const replaced of planned.toSorted((a, b) => connected[a]! - connected[b]!)) {
    for (const [reserveIndex, reserve] of reserves.entries()) {
      if (!validCoordinate(reserve) || positions.some(position => samePosition(position, reserve))) {
        continue;
      }
      const indices = planned.map(index => index === replaced ? positions.length + reserveIndex : index);
      const revisedWalks = await walkingMatrix(positionsWithReserves, indices, getWalk);
      const revised = await bestWalkingOrder(indices, revisedWalks, getWalk);
      if (revised) {
        return revised;
      }
    }
  }
  throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
}

export async function addWalkingStop(
  stops: readonly LonLat[],
  place: LonLat,
  preview: (request: PreviewRequest) => Promise<Preview>,
  signal: AbortSignal,
): Promise<WalkingOrder> {
  if (stops.some(stop => samePosition(stop, place))) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  const order = stops.map((_, index) => index);
  const insertions = [...stops, place].map((_, index) => {
    const before = stops[index - 1];
    const after = stops[index];
    const detour = (before ? distanceBetween(before, place) : 0)
      + (after ? distanceBetween(place, after) : 0)
      - (before && after ? distanceBetween(before, after) : 0);
    return { index, detour };
  }).sort((a, b) => a.detour - b.detour);
  const positions = [...stops, place];
  const getWalk = cachedWalks(walkFinder(preview, signal));
  for (const { index } of insertions) {
    const updated = [...order.slice(0, index), stops.length, ...order.slice(index)];
    const route = await buildOrderedWalk(positions, updated, getWalk);
    if (route) {
      return route;
    }
  }
  throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
}

async function buildOrderedWalk(positions: readonly LonLat[], order: readonly number[], getWalk: FindWalk) {
  const walks: Walk[] = [];
  for (let leg = 0; leg < order.length - 1; leg++) {
    const walk = await getWalk(positions[order[leg]!]!, positions[order[leg + 1]!]!);
    if (!walk) {
      return undefined;
    }
    walks.push(walk);
  }
  return joinWalkingOrder(order, walks, getWalk);
}

export async function buildWalkingOrder(
  positions: readonly LonLat[],
  preview: (request: PreviewRequest) => Promise<Preview>,
  signal: AbortSignal,
): Promise<WalkingOrder> {
  if (new Set(positions.map(({ lon, lat }) => `${lon},${lat}`)).size !== positions.length) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  const route = await buildOrderedWalk(positions, positions.map((_, index) => index), cachedWalks(walkFinder(preview, signal)));
  if (!route) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  return route;
}

export async function connectWalkingSections(
  from: AiPreviewSection,
  to: AiPreviewSection,
  preview: (request: PreviewRequest) => Promise<Preview>,
  signal: AbortSignal,
) {
  const [fromLon, fromLat] = from.geometry.at(-1)!;
  const [toLon, toLat] = to.geometry[0]!;
  return connectWalkingPositions({ lon: fromLon, lat: fromLat }, { lon: toLon, lat: toLat }, preview, signal);
}

export async function connectWalkingPositions(
  start: LonLat,
  finish: LonLat,
  preview: (request: PreviewRequest) => Promise<Preview>,
  signal: AbortSignal,
): Promise<AiPreviewSection> {
  const connector = await walkFinder(preview, signal)(start, finish);
  if (!connector || distanceBetween(connector.from, start) > walkingSnapToleranceM || distanceBetween(connector.to, finish) > walkingSnapToleranceM) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  const { geometry, distance_m, duration_s } = connector;
  return {
    geometry: [[start.lon, start.lat], ...geometry.slice(1, -1), [finish.lon, finish.lat]] as GeoLine,
    distance_m,
    duration_s,
    borders: connector.borders,
  };
}
