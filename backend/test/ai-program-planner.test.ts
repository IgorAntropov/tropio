import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { AiPreviewPlanner } from '../src/ai/ai-preview-planner.js';
import type {
  AiCandidate,
  AiPreviewProviders,
} from '../src/ai/preview-providers.js';
import type {
  LonLat,
  Preview,
  PreviewRequest,
} from '../src/geo/providers/index.js';

const signal = new AbortController().signal;

function stop(name: string, lon: number, area = name): AiCandidate {
  return {
    id: randomUUID(),
    name,
    area,
    category: 'museum',
    position: { lon, lat: 0 },
    sourceUrl: `https://www.openstreetmap.org/node/${Math.round(lon * 1000)}`,
  };
}

function journey(options: {
  carRate?: number;
  borderlessCarRate?: number;
  bicycleUnavailable?: boolean;
  extraArrivalLongitude?: number;
  blockedBicycleDeparture?: number;
} = {}) {
  const { carRate = 0.072, borderlessCarRate = carRate, bicycleUnavailable = false, extraArrivalLongitude, blockedBicycleDeparture } = options;
  const found = Array.from({ length: 4 }, (_, index) => {
    const area = `Район ${index + 1}`;
    return Array.from({ length: 3 }, (_, stopIndex) => stop(`${area}.${stopIndex + 1}`, 6.05 + index * 0.1 + stopIndex * 0.02, area));
  });
  const arrival = stop('Гостиница', 6);
  const arrivals = extraArrivalLongitude === undefined ? [arrival] : [arrival, stop('Вторая гостиница', extraArrivalLongitude)];
  const destination = {
    name: 'Челябинск',
    country: 'Россия',
    countryCode: 'RU',
    center: arrival.position,
    areas: [],
  };
  const assignDays = vi.fn<AiPreviewProviders['assignDays']>().mockImplementation(async (_, __, ___, ____, options) => ({
    days: found.slice(0, options?.days ?? 3).map((stops, index) => ({ day: index + 1, stop_ids: stops.map(({ id }) => id) })),
  }));
  const preview = vi.fn(async (request: PreviewRequest): Promise<Preview> => {
    const { from, to, transport_mode } = request;
    const snapped = (position: LonLat) => ({ requested: position, snapped: position, distance_m: 0 });
    const distance = Math.abs(to.lon - from.lon) * 100_000;
    if (transport_mode === 'bicycle' && (bicycleUnavailable || from.lon === blockedBicycleDeparture)) {
      return {
        status: 'unavailable',
        from: snapped(from),
        to: snapped(to),
        geometry: null,
        distance_m: null,
        duration_s: null,
        provider: 'valhalla',
        graph_version: 'valid-graph',
        alternatives: [{
          transport_mode: 'foot',
          build_mode: 'automatic',
          geometry: [[from.lon, from.lat], [to.lon, to.lat]],
          distance_m: distance,
          duration_s: distance / 4,
        }],
      };
    }
    return {
      status: 'available',
      from: snapped(from),
      to: snapped(to),
      geometry: [[from.lon, from.lat], [to.lon, to.lat]],
      distance_m: distance,
      duration_s: transport_mode === 'car' ? distance * (request.avoidBorders ? borderlessCarRate : carRate) : distance / 4,
      provider: 'valhalla',
      graph_version: 'valid-graph',
      alternatives: [],
      borders: transport_mode === 'car' && !request.avoidBorders ? [{ from: 'RU', to: 'KZ' }] : [],
    };
  });
  const planner = new AiPreviewPlanner({
    async findCandidates() {
      return found.flat();
    },
    async resolveDestination() {
      return { destination, candidates: found.flat() };
    },
    async resolveOrigin() {
      return stop('Томск', 0);
    },
    async findOvernightHotels(center) {
      return center.lon > 5 ? arrivals : [stop('Ночёвка', center.lon)];
    },
    assignDays,
  }, { preview, routingGraph: async () => 'valid-graph' }, 0);
  return { planner, preview, assignDays };
}

it('plans bicycle days in the remaining trip time after verified overnight driving legs', async () => {
  const { planner, preview, assignDays } = journey();
  const plan = await planner.preview({
    city: 'Челябинск',
    origin: { city: 'Томск' },
    interests: [],
    days: 4,
    durationScope: 'trip',
    transportMode: 'bicycle',
  }, signal);

  expect(plan.days).toHaveLength(4);
  expect(assignDays.mock.calls[0]?.[4]).toEqual({ days: 2, transportMode: 'bicycle' });
  expect(plan.days.map(day => new Set(day.sections.map(section => section.transportMode))))
    .toEqual([new Set(['car']), new Set(['car']), new Set(['bicycle']), new Set(['bicycle'])]);
  expect(preview.mock.calls.every(([request]) => request.transport_mode !== 'foot')).toBe(true);
  expect(plan.transportMode).toBe('bicycle');
});

it('reports when the drive alone requires the whole explicit trip duration before generating days', async () => {
  const { planner, assignDays } = journey();
  await expect(planner.preview({
    city: 'Челябинск',
    origin: { city: 'Томск' },
    interests: [],
    days: 2,
    durationScope: 'trip',
  }, signal)).rejects.toMatchObject({ code: 'AI_TRIP_DURATION_TOO_SHORT' });
  expect(assignDays).not.toHaveBeenCalled();
});

it('reports an unavailable route if a shorter approach fits the trip but cannot reach the bicycle program', async () => {
  const { planner, preview, assignDays } = journey({
    carRate: 0.03,
    extraArrivalLongitude: 3.6,
    blockedBicycleDeparture: 3.6,
  });

  await expect(planner.preview({
    city: 'Челябинск',
    origin: { city: 'Томск' },
    interests: [],
    days: 1,
    durationScope: 'trip',
    transportMode: 'bicycle',
  }, signal)).rejects.toMatchObject({ code: 'ROUTE_BUILD_UNAVAILABLE' });
  expect(assignDays.mock.calls[0]?.[4]).toEqual({ days: 1, transportMode: 'bicycle' });
  expect(preview).toHaveBeenCalledWith(expect.objectContaining({ transport_mode: 'bicycle', from: { lon: 3.6, lat: 0 } }));
});

it('keeps the explicit trip duration when a borderless route needs another driving day', async () => {
  const { planner, preview, assignDays } = journey({ borderlessCarRate: 0.144 });
  const plan = await planner.preview({
    city: 'Челябинск',
    origin: { city: 'Томск' },
    interests: [],
    days: 4,
    durationScope: 'trip',
    transportMode: 'bicycle',
  }, signal);

  const revised = await planner.rebuildWithoutBorders(plan, signal);

  expect(revised.avoidBorders).toBe(true);
  expect(revised.days.map(day => day.sections[0]?.transportMode)).toEqual(['car', 'car', 'car', 'bicycle']);
  expect(revised.days.at(-1)?.sections.every(section => section.transportMode === 'bicycle')).toBe(true);
  expect(preview.mock.calls.every(([request]) => request.transport_mode !== 'foot')).toBe(true);
  expect(assignDays).toHaveBeenCalledTimes(1);
});

it('rejects a borderless rebuild that cannot fill the requested trip duration with verified program days', async () => {
  const { planner } = journey({ borderlessCarRate: 0.01 });
  const plan = await planner.preview({
    city: 'Челябинск',
    origin: { city: 'Томск' },
    interests: [],
    days: 4,
    durationScope: 'trip',
  }, signal);

  await expect(planner.rebuildWithoutBorders(plan, signal)).rejects.toMatchObject({ code: 'ROUTE_BUILD_UNAVAILABLE' });
  expect(plan.days).toHaveLength(4);
});

it('combines a short transfer and the bicycle program within one requested trip day', async () => {
  const { planner, assignDays } = journey({ carRate: 0.012 });
  const plan = await planner.preview({
    city: 'Челябинск',
    origin: { city: 'Томск' },
    interests: [],
    days: 1,
    durationScope: 'trip',
    transportMode: 'bicycle',
  }, signal);

  expect(plan.days).toHaveLength(1);
  expect(plan.days[0]?.sections[0]?.transportMode).toBe('car');
  expect(plan.days[0]?.sections.slice(1).every(section => section.transportMode === 'bicycle')).toBe(true);
  expect(assignDays.mock.calls[0]?.[4]).toEqual({ days: 1, transportMode: 'bicycle' });
});

it('rejects an unavailable bicycle route even if Geo offers a walking alternative', async () => {
  const { planner, preview } = journey({ bicycleUnavailable: true });
  await expect(planner.preview({
    city: 'Челябинск',
    interests: [],
    days: 1,
    transportMode: 'bicycle',
  }, signal)).rejects.toMatchObject({ code: 'ROUTE_BUILD_UNAVAILABLE' });
  expect(preview).toHaveBeenCalled();
  expect(preview.mock.calls.every(([request]) => request.transport_mode === 'bicycle')).toBe(true);
});
