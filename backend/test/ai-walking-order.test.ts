import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { optimizeWalkingOrder } from '../src/ai/walking-order.js';
import type {
  GeoLine,
  LonLat,
  Preview,
  PreviewRequest,
} from '../src/geo/providers/index.js';

const positions = [
  { lon: 84.945, lat: 56.489 },
  { lon: 84.946, lat: 56.489 },
  { lon: 84.947, lat: 56.489 },
] as const;
const shiftedStart = { lon: 84.94508, lat: 56.489 };

function linePoint(point: LonLat): GeoLine[number] {
  return [point.lon, point.lat];
}

function route(request: PreviewRequest, time: number, from = request.from, to = request.to): Preview {
  return {
    status: 'available',
    from: { requested: request.from, snapped: from, distance_m: 0 },
    to: { requested: request.to, snapped: to, distance_m: 0 },
    geometry: [linePoint(from), linePoint(to)],
    distance_m: time * 2,
    duration_s: time,
    provider: 'valhalla',
    graph_version: 'test-graph',
    alternatives: [],
  };
}

function legId(request: PreviewRequest): string {
  return `${positions.findIndex(point => point.lon === request.from.lon)}:${positions.findIndex(point => point.lon === request.to.lon)}`;
}

const asymmetricTimes: Record<string, number> = {
  '0:1': 20,
  '0:2': 120,
  '1:0': 110,
  '1:2': 100,
  '2:0': 10,
  '2:1': 130,
};

function shiftedPreview(connectorAvailable: boolean) {
  return vi.fn(async (request: PreviewRequest): Promise<Preview> => {
    const id = legId(request);
    if (id === '2:0') {
      return route(request, asymmetricTimes[id]!, request.from, shiftedStart);
    }
    if (id === '-1:0' || id === '0:-1') {
      const connector = route(request, 4);
      return connectorAvailable
        ? connector
        : {
            ...connector,
            status: 'unavailable',
            reason: 'no_edge',
            geometry: null,
            duration_s: null,
            distance_m: null,
          };
    }
    return route(request, asymmetricTimes[id]!);
  });
}

describe('three-stop walking order', () => {
  it('chooses by directed walking time across all six transitions', async () => {
    const preview = vi.fn(async (request: PreviewRequest) => route(request, asymmetricTimes[legId(request)]!));

    await expect(optimizeWalkingOrder(positions, preview, new AbortController().signal)).resolves.toEqual({
      order: [2, 0, 1],
      geometry: [linePoint(positions[2]), linePoint(positions[0]), linePoint(positions[1])],
      distance_m: 60,
      duration_s: 30,
      graph_version: 'test-graph',
      sections: [
        { geometry: [linePoint(positions[2]), linePoint(positions[0])], distance_m: 20, duration_s: 10 },
        { geometry: [linePoint(positions[0]), linePoint(positions[1])], distance_m: 40, duration_s: 20 },
      ],
    });
    expect(new Set(preview.mock.calls.map(([request]) => legId(request)))).toEqual(new Set(Object.keys(asymmetricTimes)));
    expect(preview.mock.calls.every(([request]) => request.transport_mode === 'foot' && request.build_mode === 'automatic')).toBe(true);
  });

  it('adds measured time and geometry for a connection between snapped endpoints', async () => {
    const preview = shiftedPreview(true);

    await expect(optimizeWalkingOrder(positions, preview, new AbortController().signal)).resolves.toMatchObject({
      order: [2, 0, 1],
      geometry: [linePoint(positions[2]), linePoint(shiftedStart), linePoint(positions[0]), linePoint(positions[1])],
      duration_s: 34,
      distance_m: 68,
      sections: [
        { geometry: [linePoint(positions[2]), linePoint(shiftedStart), linePoint(positions[0])], distance_m: 28, duration_s: 14 },
        { geometry: [linePoint(positions[0]), linePoint(positions[1])], distance_m: 40, duration_s: 20 },
      ],
    });
    expect(preview).toHaveBeenCalledWith({
      from: shiftedStart,
      to: positions[0],
      transport_mode: 'foot',
      build_mode: 'automatic',
      includeBorders: true,
    });
  });

  it('uses the next feasible ordering when snapped endpoints cannot connect', async () => {
    await expect(optimizeWalkingOrder(positions, shiftedPreview(false), new AbortController().signal)).resolves.toMatchObject({
      order: [1, 2, 0],
      duration_s: 110,
    });
  });

  it('tries another order when the router snaps both connector endpoints to one point', async () => {
    const usual = shiftedPreview(true);
    const preview = (request: PreviewRequest) => legId(request) === '-1:0'
      ? Promise.resolve(route(request, 0, positions[0], positions[0]))
      : usual(request);

    await expect(optimizeWalkingOrder(positions, preview, new AbortController().signal)).resolves.toMatchObject({
      order: [1, 2, 0],
      duration_s: 110,
    });
  });

  it('chooses the shorter distance for equal time and preserves input order for equal routes', async () => {
    const equal = vi.fn(async (request: PreviewRequest) => route(request, 60));
    const shorter = vi.fn(async (request: PreviewRequest) => ({
      ...route(request, 60),
      distance_m: ['2:0', '0:1'].includes(legId(request)) ? 50 : 100,
    }));

    await expect(optimizeWalkingOrder(positions, equal, new AbortController().signal)).resolves.toMatchObject({ order: [0, 1, 2] });
    await expect(optimizeWalkingOrder(positions, shorter, new AbortController().signal)).resolves.toMatchObject({ order: [2, 0, 1] });
  });

  it('does not combine different graph versions in one day', async () => {
    const preview = vi.fn(async (request: PreviewRequest) => ({
      ...route(request, 60),
      graph_version: legId(request) === '0:1' ? 'first' : 'second',
    }));

    await expect(optimizeWalkingOrder(positions, preview, new AbortController().signal)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  });

  it('rejects a positive walking distance with no walking time', async () => {
    const preview = vi.fn(async (request: PreviewRequest) => ({
      ...route(request, 60),
      duration_s: 0,
    }));

    await expect(optimizeWalkingOrder(positions, preview, new AbortController().signal)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  });

  it('rejects a day without a continuous walking route', async () => {
    const preview = vi.fn(async (request: PreviewRequest): Promise<Preview> => ({
      ...route(request, 60),
      status: 'unavailable',
      reason: 'disconnected',
      geometry: null,
      distance_m: null,
      duration_s: null,
    }));

    await expect(optimizeWalkingOrder(positions, preview, new AbortController().signal)).rejects.toMatchObject({
      code: 'ROUTE_BUILD_UNAVAILABLE',
    });
  });

  it('does not start another routing request after cancellation', async () => {
    const abort = new AbortController();
    const preview = vi.fn(async (request: PreviewRequest) => {
      abort.abort();
      return route(request, 60);
    });

    await expect(optimizeWalkingOrder(positions, preview, abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(preview).toHaveBeenCalledTimes(1);
  });
});
