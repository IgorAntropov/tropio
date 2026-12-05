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
};

type WalkingOrder = Pick<Walk, 'geometry' | 'distance_m' | 'duration_s' | 'graph_version'> & {
  order: number[];
  sections: AiPreviewSection[];
};

type FindWalk = (from: LonLat, to: LonLat) => Promise<Walk | undefined>;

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
    || distanceBetween(from, start) > 50 || distanceBetween(to, finish) > 50
    || distance_m === null || !Number.isFinite(distance_m) || distance_m <= 0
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
    });
    signal.throwIfAborted();
    if (!result.graph_version?.trim() || (graphVersion && result.graph_version !== graphVersion)) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    graphVersion = result.graph_version;
    return readWalk(result, from, to, graphVersion);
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
    });
  }
  return {
    order: [...order],
    ...summarizeWalkingSections(sections),
    graph_version: walks[0]!.graph_version,
    sections,
  };
}

export async function optimizeWalkingOrder(
  positions: readonly LonLat[],
  preview: (request: PreviewRequest) => Promise<Preview>,
  signal: AbortSignal,
): Promise<WalkingOrder> {
  if (positions.length !== 3 || !positions.every(validCoordinate)
    || new Set(positions.map(({ lon, lat }) => `${lon},${lat}`)).size !== 3) {
    throw new BffProblem('INVALID_REQUEST');
  }

  const getWalk = walkFinder(preview, signal);
  const walks: (Walk | undefined)[][] = positions.map(() => []);
  for (const [fromIndex, from] of positions.entries()) {
    for (const [toIndex, to] of positions.entries()) {
      if (fromIndex !== toIndex) {
        walks[fromIndex]![toIndex] = await getWalk(from, to);
      }
    }
  }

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

    const candidate = await joinWalkingOrder(order, [first, second], getWalk);
    if (candidate && (!best || candidate.duration_s < best.duration_s
      || (candidate.duration_s === best.duration_s && candidate.distance_m < best.distance_m))) {
      best = candidate;
    }
  }

  if (!best) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  return best;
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
  const findWalk = walkFinder(preview, signal);
  const cache = new Map<string, Walk | undefined>();
  const getWalk: FindWalk = async (from, to) => {
    const key = `${from.lon},${from.lat}/${to.lon},${to.lat}`;
    if (!cache.has(key)) {
      cache.set(key, await findWalk(from, to));
    }
    return cache.get(key);
  };
  for (const { index } of insertions) {
    const updated = [...order.slice(0, index), stops.length, ...order.slice(index)];
    const walks: Walk[] = [];
    for (let leg = 0; leg < updated.length - 1; leg++) {
      const walk = await getWalk(positions[updated[leg]!]!, positions[updated[leg + 1]!]!);
      if (!walk) {
        break;
      }
      walks.push(walk);
    }
    if (walks.length === updated.length - 1) {
      const route = await joinWalkingOrder(updated, walks, getWalk);
      if (route) {
        return route;
      }
    }
  }
  throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
}
