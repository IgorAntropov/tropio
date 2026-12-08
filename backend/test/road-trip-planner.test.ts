import { randomUUID } from 'node:crypto';
import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AiRoadTripPlanner } from '../src/ai/ai-road-trip-planner.js';
import { roadTripExpenseScope } from '../src/ai/road-trip-expense-scope.js';
import type { AiRoadTripCity } from '../src/ai/preview-providers.js';
import type {
  LonLat,
  Preview,
  PreviewRequest,
} from '../src/geo/providers/index.js';
import { BffProblem } from '../src/http/bff-problem.js';
import { distanceBetween } from '../src/geo/providers/geometry.js';

const origin = city('Томск', 85);
const destination = city('Красноярск', 93);
const hotel = {
  ...destination,
  id: randomUUID(),
  category: 'hotel',
  position: { lon: 93.01, lat: 56 },
};

function city(name: string, lon: number): AiRoadTripCity {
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

function setup(
  seconds = 29_000,
  locateRoadPoint?: (point: LonLat) => Promise<LonLat | undefined>,
  priceAccommodation?: ConstructorParameters<typeof AiRoadTripPlanner>[4],
  priceFood?: ConstructorParameters<typeof AiRoadTripPlanner>[5],
) {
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
    resolveRoadTripStop: vi.fn<(name: string, around: LonLat, signal: AbortSignal) => Promise<AiRoadTripCity | undefined>>(),
    findRoadTripLandmarks: vi.fn<(center: LonLat, radiusKm: number, signal: AbortSignal) => Promise<readonly AiRoadTripCity[]>>().mockResolvedValue([]),
    findRoadTripDestinations: vi.fn().mockResolvedValue([destination]),
    findOvernightHotels: vi.fn().mockResolvedValue([hotel]),
  };
  return {
    planner: new AiRoadTripPlanner(providers, { preview, routingGraph, locateRoadPoint }, 0, undefined, priceAccommodation, priceFood),
    providers,
    preview,
    routingGraph,
  };
}

describe('road trip planning', () => {
  it('applies scoped expenses to an identical recalculation and clears them for a different route', async () => {
    const { planner } = setup(2700);
    const context = { origin: origin.name, destination: destination.name, budget_open: true as const };
    const signal = new AbortController().signal;
    const shown = await planner.preview(context, signal);
    const priced = {
      ...context,
      expenseScope: roadTripExpenseScope(shown.days),
      road_fees_total: { amount: 1500, currency: 'RUB' as const },
    };
    const same = await planner.preview(priced, signal);
    expect(same.roadTrip?.budget.lines[4]).toMatchObject({ category: 'road_fees', amount: 1500, entered_by_traveler: true });
    const changed = await planner.preview({ ...priced, round_trip: true }, signal);
    expect(changed.roadTrip?.budget.lines[4]).toEqual({ category: 'road_fees', status: 'unknown' });
  });

  it('routes through named stops in the requested order and records visit time separately', async () => {
    const first = city('Первый музей', 89);
    const second = city('Второй музей', 87);
    const { planner, providers, preview } = setup(2700);
    providers.resolveRoadTripStop.mockResolvedValueOnce(first).mockResolvedValueOnce(second);

    const result = await planner.preview({
      origin: origin.name,
      destination: destination.name,
      budget_open: true,
      duration_days: 1,
      stops: [{ name: first.name, visit_minutes: 120 }, { name: second.name, visit_minutes: 30 }],
    }, new AbortController().signal);

    expect(result.days).toHaveLength(1);
    expect(result.days[0]?.stops).toMatchObject([
      { name: origin.name }, { name: first.name, visitMinutes: 120 }, { name: second.name, visitMinutes: 30 }, { name: destination.name },
    ]);
    expect(result.days[0]?.sections.map(section => section.duration_s)).toEqual([2700, 2700, 2700]);
    expect(preview).toHaveBeenCalledWith(expect.objectContaining({ from: first.position, to: second.position, graphVersion: 'test' }));
    expect(result.roadTrip?.requested_stops_added_m).toBe(1_200_000);
    expect(result.roadTrip?.save_unavailable).toBeUndefined();
  });

  it('keeps verified requested stops when other named places cannot be confirmed', async () => {
    const reachable = city('Доступное место', 88);
    const blocked = city('Закрытый подъезд', 90);
    const { planner, providers, preview } = setup(2700);
    const options = ['Первый музей', 'Второй музей', 'Третий музей', 'Четвёртый музей', 'Пятый музей'];
    providers.resolveRoadTripStop.mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new BffProblem('AI_DESTINATION_AMBIGUOUS', { destinationOptions: options }))
      .mockResolvedValueOnce(blocked).mockResolvedValueOnce(reachable);
    const available = preview.getMockImplementation()!;
    preview.mockImplementation(async (request) => {
      const base = await available(request);
      return request.to.lon === blocked.position.lon ? { ...base, status: 'unavailable', geometry: null } : base;
    });

    const result = await planner.preview({
      origin: origin.name,
      destination: destination.name,
      stops: [{ name: 'Потерянный музей' }, { name: 'Музей' }, { name: blocked.name }, { name: reachable.name }],
    }, new AbortController().signal);

    expect(result.days.flatMap(day => day.stops.map(stop => stop.name))).toEqual([origin.name, reachable.name, destination.name]);
    expect(result.roadTrip).toMatchObject({
      save_unavailable: 'stops',
      unresolved_stops: [
        { name: 'Потерянный музей', reason: 'not_found' },
        { name: 'Музей', reason: 'ambiguous', options: options.slice(0, 4) },
        { name: blocked.name, reason: 'unreachable' },
      ],
    });
  });

  it('keeps eight hours at a named stop on a day with at most two hours of driving and checks the hotel', async () => {
    const museum = city('Большой музей', 87);
    const overnight = { ...hotel, position: { lon: 87.1, lat: 56 } };
    const { planner, providers, preview } = setup();
    providers.resolveRoadTripStop.mockResolvedValueOnce(museum);
    providers.findOvernightHotels.mockResolvedValue([overnight]);
    const available = preview.getMockImplementation()!;
    preview.mockImplementation(async request => ({
      ...await available(request),
      distance_m: Math.abs(request.to.lon - request.from.lon) * 70_000,
      duration_s: Math.abs(request.to.lon - request.from.lon) * 3100,
    }));

    const result = await planner.preview({
      origin: origin.name,
      destination: destination.name,
      duration_days: 2,
      stops: [{ name: museum.name, visit_minutes: 480 }],
    }, new AbortController().signal);

    expect(result.days).toHaveLength(2);
    expect(result.days[0]).toMatchObject({ endsAtHotel: true, stops: [{ name: origin.name }, { name: museum.name, visitMinutes: 480 }, { id: overnight.id }] });
    expect(result.days[0]!.sections.reduce((sum, section) => sum + section.duration_s, 0)).toBeLessThanOrEqual(7200);
    expect(result.days[1]?.sections[0]?.geometry[0]).toEqual(result.days[0]?.sections.at(-1)?.geometry.at(-1));
    expect(preview).toHaveBeenCalledWith(expect.objectContaining({ from: museum.position, to: overnight.position }));
    expect(preview).toHaveBeenCalledWith(expect.objectContaining({ from: overnight.position, to: destination.position }));
  });

  it('keeps a named stop on the outward journey when returning home', async () => {
    const museum = city('Музей по пути', 88);
    const { planner, providers } = setup(2700);
    providers.resolveRoadTripStop.mockResolvedValueOnce(museum);

    const result = await planner.preview({
      origin: origin.name,
      destination: destination.name,
      round_trip: true,
      stops: [{ name: museum.name, visit_minutes: 60 }],
    }, new AbortController().signal);

    expect(result.days).toHaveLength(1);
    expect(result.days[0]!.stops.map(stop => stop.name)).toEqual([origin.name, museum.name, destination.name, origin.name]);
    expect(result.days[0]!.stops.filter(stop => stop.visitMinutes !== undefined)).toHaveLength(1);
    expect(result.days[0]!.stops[0]!.id).not.toBe(result.days[0]!.stops.at(-1)!.id);
  });

  it('reserves a place for a confirmed hotel when all requested stops cannot fit on one day', async () => {
    const stops = Array.from({ length: 8 }, (_, index) => city(`Остановка ${index + 1}`, 85.1 + index * 0.1));
    const lodging = { ...hotel, position: { lon: 85.75, lat: 56 } };
    const { planner, providers } = setup(2700);
    providers.resolveRoadTripStop.mockImplementation(async name => stops.find(stop => stop.name === name));
    providers.findOvernightHotels.mockResolvedValue([lodging]);

    const result = await planner.preview({
      origin: origin.name,
      destination: destination.name,
      duration_days: 2,
      stops: stops.map(({ name }) => ({ name })),
    }, new AbortController().signal);

    expect(result.roadTrip?.unresolved_stops).toBeUndefined();
    expect(result.days.map(day => day.stops.length)).toEqual([9, 3]);
    expect(result.days[0]!.stops.at(-1)).toMatchObject({ id: lodging.id });
    expect(result.days[1]!.stops[0]).toMatchObject({ id: lodging.id });
  });

  it('offers checked stops without adding them until the traveler chooses', async () => {
    const museum = city('Музей у маршрута', 93.04);
    const { planner, providers } = setup(2700);
    providers.findRoadTripLandmarks.mockResolvedValue([museum]);

    const result = await planner.preview({
      origin: origin.name,
      destination: destination.name,
      max_detour_km: 5,
      suggest_stops: true,
    }, new AbortController().signal);

    expect(result.roadTrip?.stop_offers).toMatchObject([{
      place_id: museum.id,
      name: museum.name,
      distance_from_route_m: 1000,
      added_distance_m: 2000,
    }]);
    expect(result.roadTrip?.detours).toEqual([]);
    expect(result.days[0]!.stops.map(stop => stop.name)).toEqual([origin.name, destination.name]);
  });

  it('only searches the outward road for offers even on a same-day round trip', async () => {
    const { planner, providers, preview } = setup(2700);
    const base = preview.getMockImplementation()!;
    preview.mockImplementation(async (request) => {
      const { from, to } = request;
      return { ...await base(request), geometry: [[from.lon, from.lat], [(from.lon + to.lon) / 2, from.lon > to.lon ? 56.3 : 55.8], [to.lon, to.lat]] };
    });
    const result = await planner.preview({
      origin: origin.name,
      destination: destination.name,
      round_trip: true,
      suggest_stops: true,
    }, new AbortController().signal);
    expect(result.days[0]!.stops.map(stop => stop.name)).toEqual([origin.name, destination.name, origin.name]);
    expect(providers.findRoadTripLandmarks.mock.calls.map(([point]) => point.lat)).toContain(55.8);
    expect(providers.findRoadTripLandmarks.mock.calls.map(([point]) => point.lat)).not.toContain(56.3);
  });

  it('counts the return drive when checking whether a suggested visit fits into a single day', async () => {
    const { planner, providers, preview } = setup(17_400);
    const base = preview.getMockImplementation()!;
    const lon = (origin.position.lon + destination.position.lon) / 2;
    const place = { ...city('Музей', lon), category: 'museum', position: { lon, lat: 56.001 } };
    providers.findRoadTripLandmarks.mockResolvedValue([place]);
    preview.mockImplementation(async (request) => {
      const { from, to } = request;
      const route = await base(request);
      if (from.lat === place.position.lat || to.lat === place.position.lat) {
        return {
          ...route,
          duration_s: 1500,
          distance_m: 300,
          geometry: [[from.lon, from.lat], [to.lon, to.lat]],
        };
      }
      return { ...route, geometry: [[from.lon, from.lat], [(from.lon + to.lon) / 2, 56], [to.lon, to.lat]] };
    });
    const result = await planner.preview({
      origin: origin.name,
      destination: destination.name,
      round_trip: true,
      duration_days: 1,
      suggest_stops: true,
    }, new AbortController().signal);
    expect(result.days).toHaveLength(1);
    expect(result.roadTrip?.stop_offers).toEqual([]);
  });

  it('uses verified road points for the cities while retaining their names and search center', async () => {
    const locateRoadPoint = vi.fn(async (point: LonLat) => ({ ...point, lat: point.lat + 0.0006 }));
    const { planner, preview } = setup(2400, locateRoadPoint);
    const available = preview.getMockImplementation()!;
    preview.mockImplementation(async (request) => {
      const base = await available(request);
      return request.from.lat === origin.position.lat
        ? {
            ...base,
            status: 'unavailable',
            geometry: null,
            reason: 'no_edge',
          }
        : base;
    });
    const result = await planner.preview({ origin: origin.name, destination: destination.name }, new AbortController().signal);
    const start = { ...origin.position, lat: 56.0006 };
    const finish = { ...destination.position, lat: 56.0006 };
    expect(preview).toHaveBeenCalledWith(expect.objectContaining({ from: start, to: finish, graphVersion: 'test' }));
    expect(result.center).toEqual(destination.position);
    expect(result.days[0]?.stops).toMatchObject([{ name: origin.name, position: start }, { name: destination.name, position: finish }]);
  });

  it('keeps the original endpoint when the returned road point is outside its geocoded extent', async () => {
    const locateRoadPoint = vi.fn(async (point: LonLat) => ({ ...point, lat: point.lat + 0.0006 }));
    const { planner, providers, preview } = setup(2400, locateRoadPoint);
    providers.resolveRoadTripCity.mockResolvedValueOnce(origin).mockResolvedValueOnce({
      ...destination,
      bounds: [92.99, 55.999, 93.01, 56.0001],
    });
    const available = preview.getMockImplementation()!;
    preview.mockImplementation(async (request) => {
      const base = await available(request);
      return request.from.lat === origin.position.lat
        ? {
            ...base,
            status: 'unavailable',
            geometry: null,
            reason: 'no_edge',
          }
        : base;
    });
    await planner.preview({ origin: origin.name, destination: destination.name }, new AbortController().signal);
    expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ from: { ...origin.position, lat: 56.0006 }, to: destination.position }));
  });

  it('does not request new road points when the original city coordinates already have a valid route', async () => {
    const locateRoadPoint = vi.fn().mockRejectedValue(new BffProblem('DEPENDENCY_UNAVAILABLE'));
    const { planner, preview } = setup(2400, locateRoadPoint);
    const result = await planner.preview({ origin: origin.name, destination: destination.name }, new AbortController().signal);
    expect(preview).toHaveBeenCalledWith(expect.objectContaining({ from: origin.position, to: destination.position }));
    expect(locateRoadPoint).not.toHaveBeenCalled();
    expect(result.days).toHaveLength(1);
  });

  it.each([false, true])('uses an ordered highway corridor when the direct distance exceeds the routing limit, reversed: %s', async (reverse) => {
    const east = { ...origin, name: 'Владивосток', position: { lon: 131.885526, lat: 43.114574 } };
    const west = { ...destination, name: 'Калининград', position: { lon: 20.510346, lat: 54.709614 } };
    const [start, finish] = reverse ? [west, east] : [east, west];
    const { planner, providers, preview } = setup(2400);
    providers.resolveRoadTripCity.mockResolvedValueOnce(start).mockResolvedValueOnce(finish);
    const available = preview.getMockImplementation()!;
    preview.mockImplementation(async (request) => {
      const base = await available(request);
      return distanceBetween(request.from, request.to) > 1_500_000
        ? {
            ...base,
            status: 'unavailable',
            geometry: null,
            distanceLimitExceeded: true,
          }
        : base;
    });
    const result = await planner.preview({ origin: start.name, destination: finish.name }, new AbortController().signal);
    expect(result.days).toHaveLength(1);
    expect(result.days[0]?.stops.map(stop => stop.name)).toEqual([start.name, finish.name]);
    const line = result.days[0]?.sections[0]?.geometry;
    expect(line?.[0]).toEqual([start.position.lon, start.position.lat]);
    expect(line?.at(-1)).toEqual([finish.position.lon, finish.position.lat]);
    expect(line?.slice(1, -1)).toEqual(expect.arrayContaining([
      expect.arrayContaining([expect.closeTo(104.28, 1), expect.closeTo(52.29, 1)]),
      expect.arrayContaining([expect.closeTo(82.92, 1), expect.closeTo(55.03, 1)]),
    ]));
  });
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

  it('prices a daily lunch for each traveler using the calculated days only for ruble itineraries', async () => {
    const price = vi.fn().mockResolvedValue({
      amount: 637.51,
      currency: 'RUB',
      source_url: 'https://prices.example/lunch',
      checked_at: new Date(Date.now() - 1000).toISOString(),
      valid_until: new Date(Date.now() + 60_000).toISOString(),
    });
    const { planner } = setup(29_000, undefined, undefined, price);
    const context = {
      origin: origin.name,
      destination: destination.name,
      round_trip: true,
      budget_open: true as const,
      party_size: 2,
      food_lunches: 'daily' as const,
    };
    const signal = new AbortController().signal;
    const priced = await planner.preview(context, signal);
    expect(priced.days).toHaveLength(2);
    expect(priced.roadTrip?.budget).toMatchObject({
      party_size: 2,
      lunches_per_traveler: 2,
      lines: expect.arrayContaining([expect.objectContaining({ category: 'food', status: 'estimated', amount: 2550.04 })]),
    });

    const extra = await planner.preview({ ...context, food_lunches: 3 }, signal);
    expect(extra.roadTrip?.budget?.food_inputs_needed).toBe(true);
    const foreign = await planner.preview({ ...context, budget_currency: 'EUR' }, signal);
    expect(foreign.roadTrip?.budget?.food_inputs_needed).toBeUndefined();
    const excluded = await planner.preview({ ...context, food_in_budget: false }, signal);
    expect(excluded.roadTrip?.budget?.lines[2]).toEqual({ category: 'food', status: 'excluded' });
    expect(price).toHaveBeenCalledOnce();
  });

  it('asks for lodging inputs only when the itinerary has nights and applicable pricing', async () => {
    const price = vi.fn().mockResolvedValue({
      amount: 1945.56,
      currency: 'RUB',
      source_url: 'https://prices.example/accommodation',
      checked_at: new Date(Date.now() - 1000).toISOString(),
      valid_until: new Date(Date.now() + 60_000).toISOString(),
    });
    const { planner } = setup(29_000, undefined, price);
    const round = {
      origin: origin.name,
      destination: destination.name,
      round_trip: true,
      budget_open: true as const,
    };
    const signal = new AbortController().signal;

    const incomplete = await planner.preview(round, signal);
    expect(incomplete.roadTrip?.budget).toMatchObject({ nights: 1, accommodation_inputs_needed: true });
    const oneWay = await planner.preview({
      ...round,
      round_trip: false,
      party_size: 2,
      accommodation_class: 'hotel_2',
    }, signal);
    expect(oneWay.roadTrip?.budget?.lines[1]).toEqual({ category: 'accommodation', status: 'excluded' });
    const foreign = await planner.preview({
      ...round,
      budget_currency: 'EUR',
      party_size: 2,
      accommodation_class: 'hotel_2',
    }, signal);
    expect(foreign.roadTrip?.budget?.lines[1]).toEqual({ category: 'accommodation', status: 'unknown' });
    expect(price).not.toHaveBeenCalled();
    const priced = await planner.preview({ ...round, party_size: 2, accommodation_class: 'hotel_2' }, signal);
    expect(price).toHaveBeenCalledOnce();
    expect(priced.roadTrip?.budget).toMatchObject({
      nights: 1,
      party_size: 2,
      accommodation_class: 'hotel_2',
      estimated_subtotal: 3891.12,
    });
    expect(priced.roadTrip?.budget?.lines[1]).toMatchObject({ category: 'accommodation', status: 'estimated', amount: 3891.12 });
  });

  it('compares equally priced lodging classes with a budget without choosing one or counting excluded meals', async () => {
    const now = Date.now();
    const price = vi.fn<NonNullable<ConstructorParameters<typeof AiRoadTripPlanner>[4]>>().mockResolvedValue({
      amount: 1199.99,
      currency: 'RUB',
      source_url: 'https://prices.example/accommodation',
      checked_at: new Date(now - 1000).toISOString(),
      valid_until: new Date(now + 60_000).toISOString(),
    });
    const foodPrice = vi.fn();
    const { planner } = setup(29_000, undefined, price, foodPrice);
    const context = {
      origin: origin.name,
      destination: destination.name,
      round_trip: true,
      party_size: 2,
      food_lunches: 'daily' as const,
      food_in_budget: false,
    };
    const signal = new AbortController().signal;
    const withoutBudget = await planner.preview({ ...context, budget_open: true, accommodation_class: 'hostel' }, signal);
    expect(price).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ accommodation_class: 'hostel' }), expect.any(AbortSignal));
    expect(withoutBudget.roadTrip?.budget.affordability).toBeUndefined();
    price.mockClear();

    const result = await planner.preview({
      ...context,
      budget_amount: 2399.98,
      budget_currency: 'RUB',
      budget_limit: true,
    }, signal);

    expect(price.mock.calls.map(([request]) => request.accommodation_class)).toEqual(['hostel', 'motel', 'hotel_2', 'hotel_3', 'hotel_4_5']);
    expect(foodPrice).not.toHaveBeenCalled();
    expect(result.roadTrip?.save_unavailable).toBe('budget');
    expect(result.roadTrip?.budget.accommodation_class).toBeUndefined();
    expect(result.roadTrip?.budget.lines[1]).toEqual({ category: 'accommodation', status: 'unknown' });
    expect(result.roadTrip?.budget.lines[2]).toEqual({ category: 'food', status: 'excluded' });
    const affordability = result.roadTrip?.budget.affordability;
    expect(affordability).toMatchObject({ remaining_amount: 2399.98, unknown_expenses: true });
    expect(affordability?.lodging_options.map(({ accommodation_class, estimated_total }) => [accommodation_class, estimated_total])).toEqual([
      ['hostel', 2399.98], ['motel', 2399.98], ['hotel_2', 2399.98], ['hotel_3', 2399.98], ['hotel_4_5', 2399.98],
    ]);
    expect(affordability?.lunch_ceiling_per_person).toBeUndefined();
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

  it('tries at most two available open destinations and chooses the one that includes more named stops', async () => {
    const first = city('Первое направление', 85.9);
    const second = city('Второе направление', 85.6);
    const third = city('Третье направление', 85.4);
    const museum = city('Обязательный музей', 85.71);
    const { planner, providers, preview } = setup(2700);
    providers.findRoadTripDestinations.mockResolvedValue([first, second, third]);
    providers.resolveRoadTripStop.mockResolvedValue(museum);
    const available = preview.getMockImplementation()!;
    preview.mockImplementation(async (request) => {
      const base = await available(request);
      return request.to.lon === first.position.lon && request.from.lon !== origin.position.lon
        ? { ...base, status: 'unavailable', geometry: null }
        : base;
    });

    const result = await planner.preview({
      origin: origin.name,
      duration_days: 2,
      stops: [{ name: museum.name }],
    }, new AbortController().signal);

    expect(result.city).toBe(second.name);
    expect(result.days.flatMap(day => day.stops.map(stop => stop.name))).toContain(museum.name);
    expect(result.roadTrip?.unresolved_stops).toBeUndefined();
    expect(providers.resolveRoadTripStop).toHaveBeenCalledTimes(2);
    expect(preview).not.toHaveBeenCalledWith(expect.objectContaining({ to: third.position }));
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
