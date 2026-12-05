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
  sections: [AiPreviewSection, AiPreviewSection];
};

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

export async function optimizeWalkingOrder(
  positions: readonly LonLat[],
  preview: (request: PreviewRequest) => Promise<Preview>,
  signal: AbortSignal,
): Promise<WalkingOrder> {
  if (positions.length !== 3 || !positions.every(validCoordinate)
    || new Set(positions.map(({ lon, lat }) => `${lon},${lat}`)).size !== 3) {
    throw new BffProblem('INVALID_REQUEST');
  }

  let graphVersion: string | undefined;
  const getWalk = async (from: LonLat, to: LonLat): Promise<Walk | undefined> => {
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

    let connector: Walk | undefined;
    if (!samePosition(first.to, second.from)) {
      connector = await getWalk(first.to, second.from);
      if (!connector || !samePosition(connector.from, first.to) || !samePosition(connector.to, second.from)) {
        continue;
      }
    }

    const duration_s = baseDuration + (connector?.duration_s ?? 0);
    const distance_m = first.distance_m + second.distance_m + (connector?.distance_m ?? 0);
    if (!best || duration_s < best.duration_s || (duration_s === best.duration_s && distance_m < best.distance_m)) {
      const firstSection = {
        geometry: [...first.geometry, ...(connector?.geometry.slice(1) ?? [])],
        distance_m: first.distance_m + (connector?.distance_m ?? 0),
        duration_s: first.duration_s + (connector?.duration_s ?? 0),
      };
      best = {
        order: [...order],
        geometry: [...firstSection.geometry, ...second.geometry.slice(1)],
        duration_s,
        distance_m,
        graph_version: first.graph_version,
        sections: [firstSection, {
          geometry: second.geometry,
          distance_m: second.distance_m,
          duration_s: second.duration_s,
        }],
      };
    }
  }

  if (!best) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  return best;
}
