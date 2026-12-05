import { randomUUID } from 'node:crypto';
import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AiPreviewPlanner } from '../src/ai/ai-preview-planner.js';
import { AiPreviewVersions } from '../src/ai/ai-preview-versions.js';
import type {
  AiCandidate,
  AiPreviewProviders,
  AiSuggestedPlace,
} from '../src/ai/preview-providers.js';
import type {
  GeoProviders,
  LonLat,
  Preview,
} from '../src/geo/providers/index.js';

const signal = new AbortController().signal;
const crossings = [{ from: 'RU', to: 'KZ' }, { from: 'KZ', to: 'RU' }];
const graphVersion = 'test-graph';

function stop(name: string, position: LonLat, area = name, category = 'museum'): AiCandidate {
  return {
    id: randomUUID(),
    name,
    category,
    area,
    sourceUrl: `https://www.openstreetmap.org/node/${name}`,
    position,
  };
}

function fixture(restrictedDriving: Pick<Preview, 'borders'> = { borders: [] }) {
  const start = stop('Кемерово', { lon: 86.06, lat: 55.35 }, undefined, 'city');
  const hotel = stop('Гостиница', { lon: 84.945, lat: 56.475 }, undefined, 'hotel');
  const cafe = {
    ...stop('Кафе', { lon: 84.949, lat: 56.475 }),
    category: 'cafe' as const,
  } satisfies AiSuggestedPlace;
  const groups = ['Набережная', 'Университет', 'Белое озеро'].map((area, index) =>
    [1, 2, 3].map(point => stop(`${index}-${point}`, { lon: 84.945 + index * 0.008 + point * 0.001, lat: 56.475 }, area)),
  );
  const providers: AiPreviewProviders = {
    findCandidates: vi.fn(async () => groups.flat()),
    assignDays: vi.fn(async () => ({ days: groups.map((places, index) => ({ day: index + 1, stop_ids: places.map(item => item.id) })) })),
    resolveOrigin: vi.fn(async () => start),
    findSuggestions: vi.fn(async search => search.area === groups[0]![0]!.area ? [cafe] : []),
    findOvernightHotels: vi.fn(async () => [hotel]),
  };
  const preview = vi.fn<GeoProviders['preview']>().mockImplementation(async (request) => {
    const { from, to, transport_mode } = request;
    return {
      status: 'available',
      from: { requested: from, snapped: from, distance_m: 0 },
      to: { requested: to, snapped: to, distance_m: 0 },
      geometry: [[from.lon, from.lat], [to.lon, to.lat]],
      distance_m: transport_mode === 'car' ? 200_000 : 100,
      duration_s: transport_mode === 'car' ? 9_000 : 120,
      provider: 'valhalla',
      graph_version: graphVersion,
      alternatives: [],
      borders: transport_mode === 'car' ? request.avoidBorders ? restrictedDriving.borders : crossings : [],
    };
  });
  const planner = new AiPreviewPlanner(providers, { preview, routingGraph: async () => graphVersion }, 0);
  const query = {
    city: 'Томск',
    origin: { city: start.name },
    interests: ['culture'],
    placeTypes: ['cafe'],
  } as const;
  return {
    planner,
    preview,
    query,
    cafe,
    providers,
    start,
    hotel,
  };
}

describe('routing without international borders', () => {
  it('pins the rule to each new route and subsequent edit of its signed version', async () => {
    const { planner, preview, query, cafe } = fixture();
    const snapshot = await planner.preview({ ...query, avoidBorders: true }, signal);
    expect(snapshot).toHaveProperty('avoidBorders', true);
    expect(snapshot.days.flatMap(day => day.sections).every(section => section.borders?.length === 0)).toBe(true);
    expect(preview.mock.calls.every(([request]) => request.avoidBorders && request.includeBorders)).toBe(true);
    const versions = new AiPreviewVersions(Buffer.alloc(32));
    const version = versions.issue('owner', snapshot);
    const signed = versions.read(version.version_token, 'owner');
    const first = signed.days[0]!.stops[2]!;

    preview.mockClear();
    const updated = await planner.recalculate(signed, 1, cafe.id, signal, first.id);

    expect(updated.days[0]!.stops[3]!.id).toBe(cafe.id);
    expect(updated).toHaveProperty('avoidBorders', true);
    expect(preview.mock.calls.every(([request]) => request.avoidBorders && request.includeBorders)).toBe(true);
  });

  it('rebuilds the existing intercity route and preserves the walking order and inserted places', async () => {
    const { planner, preview, query, cafe, providers } = fixture();
    const original = await planner.preview(query, signal);
    const edited = await planner.recalculate(original, 1, cafe.id, signal, original.days[0]!.stops[2]!.id);
    const expectedStops = edited.days.map(day => day.stops.map(stop => stop.name));

    preview.mockClear();
    const rebuilt = await planner.rebuildWithoutBorders(edited, signal);

    expect(rebuilt).toHaveProperty('avoidBorders', true);
    expect(rebuilt.days.map(day => day.stops.map(stop => stop.name))).toEqual(expectedStops);
    expect(rebuilt.days.flatMap(day => day.sections).every(section => section.borders?.length === 0)).toBe(true);
    expect(providers.assignDays).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls.every(([request]) => request.avoidBorders)).toBe(true);
    expect(edited.days[0]!.sections[0]!.borders).toEqual(crossings);
  });

  it.each([{ borders: crossings }, { borders: undefined }])('rejects a restricted drive with unverified absence of crossings %j', async ({ borders }) => {
    const { planner, query } = fixture();
    const blocked = fixture({ borders });

    await expect(blocked.planner.preview({ ...blocked.query, avoidBorders: true }, signal)).rejects.toMatchObject({ code: 'ROUTE_BUILD_UNAVAILABLE' });
    const snapshot = await planner.preview(query, signal);
    await expect(blocked.planner.rebuildWithoutBorders(snapshot, signal)).rejects.toMatchObject({ code: 'ROUTE_BUILD_UNAVAILABLE' });
    expect(snapshot.days[0]!.sections[0]!.borders).toEqual(crossings);
  });

  it('tries another overnight hotel when candidate legs cross a border or lack border data', async () => {
    const { planner, preview, query, providers, start, hotel } = fixture();
    const journeyHotels = [
      stop('Первый отель', { lon: 85.50, lat: 55.90 }, undefined, 'hotel'),
      stop('Второй отель', { lon: 85.52, lat: 55.91 }, undefined, 'hotel'),
      stop('Третий отель', { lon: 85.54, lat: 55.92 }, undefined, 'hotel'),
    ];
    vi.mocked(providers.findOvernightHotels!).mockResolvedValueOnce([hotel]).mockResolvedValue(journeyHotels);
    const ordinary = preview.getMockImplementation()!;
    preview.mockImplementation(async (request) => {
      const route = await ordinary(request);
      if (request.transport_mode !== 'car') {
        return route;
      }
      if (request.from.lon === start.position.lon && request.to.lon === hotel.position.lon) {
        return { ...route, duration_s: 43_200 };
      }
      const arrival = journeyHotels.findIndex(place => place.position.lon === request.to.lon);
      const borders = [crossings, undefined, []];
      return {
        ...route,
        distance_m: 100_000,
        duration_s: 21_600,
        borders: arrival < 0 ? [] : borders[arrival],
      };
    });

    const result = await planner.preview({ ...query, avoidBorders: true }, signal);

    expect(result.days[0]!.stops.at(-1)?.id).toBe(journeyHotels[2]!.id);
    expect(result.days[1]!.stops[0]?.id).toBe(journeyHotels[2]!.id);
    expect(result.days.flatMap(day => day.sections).every(section => section.borders?.length === 0)).toBe(true);
  });

  it('rejects an added place when its walk cannot be verified without a border crossing', async () => {
    const { planner, preview, query, cafe } = fixture();
    const snapshot = await planner.preview({ ...query, avoidBorders: true }, signal);
    const ordinary = preview.getMockImplementation()!;
    preview.mockImplementation(async (request) => {
      const route = await ordinary(request);
      return request.to.lon === cafe.position.lon ? { ...route, borders: crossings } : route;
    });

    await expect(planner.recalculate(snapshot, 1, cafe.id, signal, snapshot.days[0]!.stops[2]!.id))
      .rejects.toMatchObject({ code: 'ROUTE_BUILD_UNAVAILABLE' });
    expect(snapshot.days[0]!.suggestions?.[0]?.id).toBe(cafe.id);
  });
});
