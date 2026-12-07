import { randomUUID } from 'node:crypto';
import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AiRoadTripPlanner } from '../src/ai/ai-road-trip-planner.js';
import type {
  Preview,
  PreviewRequest,
} from '../src/geo/providers/index.js';

const origin = city('Томск', 85);
const destination = city('Красноярск', 93);
const hotel = {
  ...destination,
  id: randomUUID(),
  category: 'hotel',
  position: { lon: 93.01, lat: 56 },
};

function city(name: string, lon: number) {
  return {
    id: randomUUID(),
    name,
    area: name,
    category: 'city',
    countryCode: 'RU',
    country: 'Россия',
    position: { lon, lat: 56 },
    sourceUrl: `https://www.openstreetmap.org/node/${lon}`,
  };
}

function setup(seconds = 29_000) {
  const routingGraph = vi.fn().mockResolvedValue('test');
  const preview = vi.fn(async ({ from, to }: PreviewRequest): Promise<Preview> => ({
    status: 'available',
    from: { requested: from, snapped: from, distance_m: 0 },
    to: { requested: to, snapped: to, distance_m: 0 },
    provider: 'valhalla',
    alternatives: [],
    graph_version: 'test',
    geometry: [[from.lon, from.lat], [to.lon, to.lat]],
    duration_s: Math.abs(from.lon - to.lon) < 0.1 ? 300 : seconds,
    distance_m: Math.abs(from.lon - to.lon) < 0.1 ? 1_000 : 600_000,
    borders: [],
  }));
  const providers = {
    resolveRoadTripCity: vi.fn((name: string) => Promise.resolve(name === origin.name ? origin : destination)),
    findRoadTripDestinations: vi.fn().mockResolvedValue([destination]),
    findOvernightHotels: vi.fn().mockResolvedValue([hotel]),
  };
  return {
    planner: new AiRoadTripPlanner(providers, { preview, routingGraph }, 0),
    providers,
    preview,
    routingGraph,
  };
}

describe('road trip planning', () => {
  it('builds a return separately, with a confirmed overnight and one seamless itinerary', async () => {
    const { planner, preview, providers } = setup();
    const result = await planner.preview({
      origin: origin.name,
      round_trip: true,
      duration_days: 10,
      budget_open: true,
      fuel_in_budget: true,
      fuel_type: 'gasoline',
      consumption_per_100km: 8,
    }, new AbortController().signal);
    expect(result.city).toBe(destination.name);
    expect(providers.findRoadTripDestinations).toHaveBeenCalledOnce();
    expect(result.days).toHaveLength(2);
    expect(result.days[0]?.stops.map(stop => stop.name)).toContain(destination.name);
    expect(result.days[0]?.stops.at(-1)).toEqual(result.days[1]?.stops[0]);
    expect(result.days[1]?.stops.at(-1)?.name).toBe(origin.name);
    expect(preview).toHaveBeenCalledWith(expect.objectContaining({ from: hotel.position, to: origin.position, graphVersion: 'test' }));
    expect(result.roadTrip?.budget).toMatchObject({ nights: 1, lines: [expect.objectContaining({ category: 'fuel', quantity: 96.08 }), ...Array(4).fill(expect.any(Object))] });
  });

  it('blocks import when any required expense in a hard budget is unconfirmed', async () => {
    const { planner } = setup();
    const result = await planner.preview({
      origin: origin.name,
      destination: destination.name,
      budget_amount: 80_000,
      budget_currency: 'RUB',
      budget_limit: true,
      fuel_in_budget: false,
    }, new AbortController().signal);
    expect(result.roadTrip).toMatchObject({ save_unavailable: 'budget', budget: { status: 'limit_unverified' } });
  });

  it('tries a closer destination when the outbound roads to the farthest ones are not available', async () => {
    const { planner, providers, preview } = setup(2400);
    const near = city('Близкий город', 85.65);
    providers.findRoadTripDestinations.mockResolvedValue([city('Дальний город', 86.9), city('Другой дальний город', 86.8), city('Третий дальний город', 86.6), near]);
    const available = preview.getMockImplementation()!;
    preview.mockImplementation(async (request) => {
      const base = await available(request);
      return request.to.lon > near.position.lon ? { ...base, status: 'unavailable' as const } : base;
    });
    const result = await planner.preview({ origin: origin.name, duration_days: 1, round_trip: false }, new AbortController().signal);
    expect(result.city).toBe(near.name);
  });

  it('cannot substitute a nearby hotel for an unreachable requested destination', async () => {
    const { planner, preview } = setup();
    const available = preview.getMockImplementation()!;
    preview.mockImplementation(async (request) => {
      const base = await available(request);
      return request.to.lon === destination.position.lon ? { ...base, status: 'unavailable' as const } : base;
    });
    await expect(planner.preview({
      origin: origin.name,
      destination: destination.name,
      duration_days: 10,
      round_trip: true,
    }, new AbortController().signal))
      .rejects.toMatchObject({ code: 'ROUTE_BUILD_UNAVAILABLE' });
  });

  it('separates short time from an unavailable road, and fails if the graph changes', async () => {
    const { planner, routingGraph } = setup();
    await expect(planner.preview({
      origin: origin.name,
      destination: destination.name,
      duration_days: 1,
      round_trip: true,
    }, new AbortController().signal))
      .rejects.toMatchObject({ code: 'AI_TRIP_DURATION_TOO_SHORT' });
    routingGraph.mockResolvedValueOnce('test').mockResolvedValueOnce('new');
    await expect(planner.preview({ origin: origin.name, destination: destination.name }, new AbortController().signal))
      .rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  });
});
