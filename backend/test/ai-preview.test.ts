import { randomUUID } from 'node:crypto';
import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { NodeAdapter } from '@nestjs/platform-node';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AiPreviewVersions } from '../src/ai/ai-preview-versions.js';
import { AiPreviewModule } from '../src/ai/ai-preview.module.js';
import type { AiRoadTripDialog } from '../src/ai/ai-road-trip-dialog.js';
import type {
  AiCandidate,
  AiPreviewProviders,
  AiSuggestedPlace,
} from '../src/ai/preview-providers.js';
import { GeoProviders } from '../src/geo/providers/index.js';
import type {
  GeoLine,
  LonLat,
  Preview,
  PreviewRequest,
} from '../src/geo/providers/index.js';
import { AiRouteImports } from '../src/geo/routes/ai-route-imports.js';
import {
  BffProblem,
  BffProblemFilter,
} from '../src/http/bff-problem.js';
import { IDENTITY_SETTINGS } from '../src/identity/identity.config.js';
import { csrfToken } from '../src/identity/identity-crypto.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { AiDraftImports } from '../src/travel/ai-draft-imports.js';
import type { AiImportReservation } from '../src/travel/ai-draft-imports.js';

const origin = 'http://localhost:3000';
const cookie = 'a'.repeat(43);
const request = {
  city: 'Томск',
  days: 3,
  transport_mode: 'foot',
  interests: ['culture'],
};
const candidates: AiCandidate[] = ['Университетский квартал', 'Набережная Томи', 'Белое озеро'].flatMap((area, index) =>
  [0, 1, 2].map(point => ({
    id: randomUUID(),
    name: `Место ${index}-${point}`,
    category: 'museum',
    area,
    position: { lon: 84.945 + index * 0.008 + point * 0.001, lat: 56.475 + index * 0.005 },
    sourceUrl: `https://www.openstreetmap.org/node/${100 + index * 3 + point}`,
  })),
);
const validDays = [3, 0, 6].map((first, index) => ({
  day: index + 1,
  stop_ids: candidates.slice(first, first + 3).map(candidate => candidate.id),
}));
const authenticate = vi.fn(async () => 'user');
const findCandidates = vi.fn(async () => candidates);
const assignDays = vi.fn(async (): Promise<unknown> => ({ days: validDays }));
const resolveDestination = vi.fn<NonNullable<AiPreviewProviders['resolveDestination']>>();
const resolveNearby = vi.fn<NonNullable<AiPreviewProviders['resolveNearby']>>();
const resolveOrigin = vi.fn<NonNullable<AiPreviewProviders['resolveOrigin']>>();
const resolveRoadTripOrigin = vi.fn<NonNullable<AiPreviewProviders['resolveRoadTripOrigin']>>();
const resolveRoadTripCity = vi.fn<NonNullable<AiPreviewProviders['resolveRoadTripCity']>>();
type RoadTripReply = NonNullable<Awaited<ReturnType<AiRoadTripDialog['interpret']>>>;
const findOvernightHotels = vi.fn<NonNullable<AiPreviewProviders['findOvernightHotels']>>();
const findSuggestions = vi.fn<NonNullable<AiPreviewProviders['findSuggestions']>>().mockResolvedValue([]);
const placeDetails = vi.fn(async (places: readonly AiSuggestedPlace[]) => places.map(({ id }) => ({ id, opening_hours: '24/7' })));
const routingGraph = vi.fn(async () => 'test-graph');
const tripId = randomUUID();
const reservation = {
  tripId,
  days: Array.from({ length: 3 }, () => ({ dayId: randomUUID(), routeId: randomUUID() })),
  ready: false,
};
const find = vi.fn<AiDraftImports['find']>().mockResolvedValue(undefined);
const reserve = vi.fn(async (): Promise<AiImportReservation> => reservation);
const finish = vi.fn(async () => tripId);
const write = vi.fn(async () => randomUUID());
const availableWalk = async ({ from, to }: PreviewRequest): Promise<Preview> => ({
  status: 'available',
  from: { requested: from, snapped: from, distance_m: 0 },
  to: { requested: to, snapped: to, distance_m: 0 },
  geometry: [[from.lon, from.lat], [to.lon, to.lat]],
  distance_m: 60,
  duration_s: from.lon < to.lon ? 80 : 40,
  provider: 'valhalla',
  graph_version: 'test-graph',
  alternatives: [],
});
const preview = vi.fn(availableWalk);

function samePosition(a: LonLat, b: LonLat) {
  return a.lon === b.lon && a.lat === b.lat;
}

function istanbulRouteFixture(hasDistrictReserve: boolean) {
  const areas = [
    { name: 'Султанахмет', lon: 28.974, lat: 41.007 },
    { name: 'Галата', lon: 28.972, lat: 41.028 },
    { name: 'Кадыкёй', lon: 29.026, lat: 40.988 },
  ];
  const [first, problem, last] = areas.map(({ name: area, lon, lat }, index) =>
    [0, 1, 2, 3].map(point => ({
      id: randomUUID(),
      name: `Проверенное место ${area} ${point + 1}`,
      category: 'museum',
      area,
      position: { lon: lon + point * 0.001, lat },
      sourceUrl: `https://www.openstreetmap.org/node/${1000 + index * 10 + point}`,
    })),
  ) as [AiCandidate[], AiCandidate[], AiCandidate[]];
  const [before, disconnected, after, replacement] = problem as [AiCandidate, AiCandidate, AiCandidate, AiCandidate];
  const differentAreaReserve = first[3]!;
  const planned = [first.slice(0, 3), problem.slice(0, 3), last.slice(0, 3)];
  const found = [...first, ...(hasDistrictReserve ? problem : problem.slice(0, 3)), ...planned[2]!];
  findCandidates.mockResolvedValueOnce(found);
  assignDays.mockResolvedValueOnce({
    days: planned.map((stops, index) => ({ day: index + 1, stop_ids: stops.map(stop => stop.id) })),
  });
  const disconnectedWalk = async (input: PreviewRequest): Promise<Preview> => {
    const result = await availableWalk(input);
    if ([input.from, input.to].some(position => samePosition(position, disconnected.position))) {
      return {
        ...result,
        status: 'unavailable',
        reason: 'disconnected',
        from: { requested: input.from, snapped: null, distance_m: null },
        to: { requested: input.to, snapped: null, distance_m: null },
        geometry: null,
        distance_m: null,
        duration_s: null,
      };
    }
    return result;
  };
  return {
    before,
    disconnected,
    after,
    replacement,
    differentAreaReserve,
    planned,
    found,
    disconnectedWalk,
  };
}

type PreviewDay = {
  day: number;
  area: string;
  stops: { id: string; source_url: string; position: LonLat; can_reposition?: boolean }[];
  suggestions: { id: string; category: string; source_url: string; position: LonLat }[];
  geometry: GeoLine;
  graph_version: string;
};
type OpenPreview = { city: string; country: string; center: LonLat; version_id: string; version_token: string; days: PreviewDay[] };

function expectLinkedDays(days: readonly PreviewDay[]) {
  for (const [index, day] of days.slice(1).entries()) {
    const previous = days[index]!;
    expect(day.stops[0]).toEqual(expect.objectContaining({ id: previous.stops.at(-1)!.id }));
    expect(day.stops[0]?.can_reposition).toBeUndefined();
    expect(day.geometry[0]).toEqual(previous.geometry.at(-1));
  }
}

function pragueRouteFixture() {
  const areas = [
    { name: 'Старе-Место', center: { lon: 14.421, lat: 50.087 } },
    { name: 'Мала-Страна', center: { lon: 14.402, lat: 50.087 } },
    { name: 'Вышеград', center: { lon: 14.417, lat: 50.064 } },
  ].map(({ name, center }) => ({
    name,
    center,
    bounds: [center.lon - 0.006, center.lat - 0.006, center.lon + 0.006, center.lat + 0.006] as const,
  }));
  const destination = {
    name: 'Прага',
    country: 'Чехия',
    countryCode: 'CZ',
    center: areas[0]!.center,
    areas,
  };
  const planned = areas.map(({ name: area, center }, index): AiCandidate[] => [0, 1, 2].map(point => ({
    id: randomUUID(),
    name: `${area}, остановка ${point + 1}`,
    category: 'museum',
    area,
    position: { lon: center.lon + point * 0.001, lat: center.lat },
    sourceUrl: `https://www.openstreetmap.org/node/${3000 + index * 10 + point}`,
  })));
  const nearby = areas.map(({ name, center }, index) => (['cafe', 'hotel'] as const).map((category, place) => ({
    id: randomUUID(),
    name: `${name}, ${category}`,
    category,
    position: { lon: center.lon + (place + 1) * 0.0004, lat: center.lat + 0.0002 },
    sourceUrl: `https://www.openstreetmap.org/node/${4000 + index * 10 + place}`,
  })));
  const found = planned.flat();
  resolveDestination.mockResolvedValueOnce({ destination, candidates: found });
  assignDays.mockResolvedValueOnce({
    days: planned.map((stops, index) => ({ day: index + 1, stop_ids: stops.map(stop => stop.id) })),
  });
  for (const places of nearby) {
    findSuggestions.mockResolvedValueOnce(places);
  }
  return {
    destination,
    planned,
    found,
    nearby,
  };
}

@Module({})
class IdentityFixture {}

@Module({})
class GeoFixture {}

@Module({})
class TravelFixture {}

const identity: DynamicModule = {
  module: IdentityFixture,
  providers: [
    { provide: IDENTITY_SETTINGS, useValue: { browserOrigin: origin } },
    { provide: IdentityService, useValue: { authenticate } },
  ],
  exports: [IDENTITY_SETTINGS, IdentityService],
};
const geo: DynamicModule = {
  module: GeoFixture,
  providers: [
    { provide: GeoProviders, useValue: { preview, routingGraph } },
    { provide: AiRouteImports, useValue: { write } },
  ],
  exports: [GeoProviders, AiRouteImports],
};
const travel: DynamicModule = {
  module: TravelFixture,
  providers: [{ provide: AiDraftImports, useValue: { find, reserve, finish } }],
  exports: [AiDraftImports],
};

it('round-trips compressed preview geometry and refuses to sign a snapshot beyond the read limit', () => {
  const versions = new AiPreviewVersions(Buffer.alloc(32, 1));
  const snapshot = (count: number) => ({
    graphVersion: 'test-graph',
    days: [{
      description: 'Переезд',
      stops: [],
      sections: [{
        geometry: Array.from({ length: count }, () => [84.945123, 56.489123] as [number, number]),
        distance_m: 3000000,
        duration_s: 32400,
      }],
    }],
  });
  const fit = snapshot(20_000);
  const { version_token } = versions.issue('owner', fit);
  expect(version_token).toMatch(/^z-/u);
  expect(versions.read(version_token, 'owner')).toMatchObject(fit);
  expect(() => versions.issue('owner', snapshot(100_000))).toThrow('ROUTE_BUILD_UNAVAILABLE');
});

it('signs a dense route above the legacy token limit with exact geometry', () => {
  const versions = new AiPreviewVersions(Buffer.alloc(32, 1));
  let longitude = 30_000_001;
  let latitude = 54_000_001;
  let seed = 23_589;
  function step() {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return (seed >>> 16) % 1001 - 500;
  }
  const geometry: GeoLine = Array.from({ length: 80_000 }, () => {
    longitude += step();
    latitude += step();
    return [longitude / 1e6, latitude / 1e6];
  });
  const snapshot = {
    graphVersion: 'test-graph',
    days: [{
      description: 'Переезд',
      stops: [],
      sections: [
        { geometry, distance_m: 3_000_000, duration_s: 32_400 },
        { geometry: [[30.000000123, 54], [30.000000234, 54]] as GeoLine, distance_m: 1, duration_s: 1 },
      ],
    }],
  };
  const { version_token } = versions.issue('owner', snapshot);
  expect(version_token).toMatch(/^g-/u);
  expect(version_token.length).toBeGreaterThan(200_000);
  expect(version_token.length).toBeLessThanOrEqual(500_000);
  expect(versions.read(version_token, 'owner').days).toEqual(snapshot.days);
  expect(() => versions.read(version_token, 'another-owner')).toThrow('NOT_FOUND');
  const [payload, signature] = version_token.split('.');
  expect(() => versions.read(`a${payload!.slice(1)}.${signature}`, 'owner')).toThrow('INVALID_REQUEST');
});

describe('AI walking preview BFF', () => {
  let app: NestNodeApplication;
  let url: string;

  beforeAll(async () => {
    app = await NestFactory.create<NestNodeApplication>(AiPreviewModule.configure(identity, geo, travel, {
      providers: {
        findCandidates,
        assignDays,
        resolveDestination,
        resolveNearby,
        resolveOrigin,
        resolveRoadTripOrigin,
        resolveRoadTripCity,
        findOvernightHotels,
        findSuggestions,
      },
      routeIntervalMs: 0,
      signingKey: Buffer.alloc(32, 1),
      placeDetails: { read: placeDetails },
    }), new NodeAdapter(), { logger: false, abortOnError: false, bodyParser: false });
    app.useBodyParser('json', { limit: '8kb', inflate: false });
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new BffProblemFilter());
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function post(body: unknown = request, headers: Record<string, string> = {
    'cookie': `tropio_session=${cookie}`,
    origin,
    'x-csrf-token': csrfToken(cookie),
  }, path = 'preview') {
    return fetch(`${url}/api/v1/ai/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  }

  it('AT-50 keeps road trip answers across signed turns and asks to confirm a suggested start', async () => {
    const interpret = (text: string, token?: string, position?: LonLat) => post({
      messages: [{ role: 'user', text }],
      ...(token ? { road_trip_token: token } : {}),
      ...(position ? { road_trip_position: position } : {}),
    }, undefined, 'dialog/interpret');

    const started = await interpret('Есть 10 дней, хочу автопутешествие. Максимум день на город, без интересных мест едем транзитом.');
    expect(started.status).toBe(200);
    const initial = await started.json() as RoadTripReply;
    expect(initial).toMatchObject({ action: 'road_trip', question: 'return', context: { duration_days: 10, max_city_days: 1 } });
    const insufficient = await interpret('Из Томска', undefined, { lat: 56.489, lon: 84.945 });
    expect(insufficient.status).toBe(400);
    const replied = await interpret('С возвращением домой', initial.context_token);
    expect(replied.status).toBe(200);
    const start = await replied.json() as RoadTripReply;
    expect(start).toMatchObject({ question: 'origin', context: { duration_days: 10, round_trip: true, max_city_days: 1 } });
    expect(resolveRoadTripOrigin).not.toHaveBeenCalled();

    resolveRoadTripOrigin.mockResolvedValueOnce('Томск');
    const located = await interpret('С возвращением домой', start.context_token, { lat: 56.489243, lon: 84.945342 });
    expect(located.status).toBe(200);
    const suggestion = await located.json() as RoadTripReply;
    expect(suggestion).toMatchObject({ question: 'confirm_origin', origin_suggestion: 'Томск' });
    expect(suggestion.context).not.toHaveProperty('origin');
    expect(resolveRoadTripOrigin).toHaveBeenCalledExactlyOnceWith({ lat: 56.489, lon: 84.945 }, expect.any(AbortSignal));

    const declined = await interpret('Нет, спасибо', suggestion.context_token);
    expect(declined.status).toBe(200);
    expect(await declined.json()).toMatchObject({ question: 'origin', context: { duration_days: 10, round_trip: true } });

    authenticate.mockResolvedValueOnce('another-user');
    expect((await interpret('Да', suggestion.context_token)).status).toBe(404);
    const confirmed = await interpret('Да', suggestion.context_token);
    expect(confirmed.status).toBe(200);
    const budget = await confirmed.json() as RoadTripReply;
    expect(budget).toMatchObject({ question: 'budget', context: { origin: 'Томск', duration_days: 10, round_trip: true } });
    expect((await interpret('Да', budget.context_token, { lat: 56.489, lon: 84.945 })).status).toBe(400);
    expect((await interpret('Да', budget.context_token + 'a')).status).toBe(400);
    expect(resolveRoadTripOrigin).toHaveBeenCalledTimes(1);
    const completed = await (await interpret('Без жёсткого бюджета', budget.context_token)).json();
    expect(completed).toMatchObject({ action: 'road_trip', context: {
      origin: 'Томск',
      duration_days: 10,
      round_trip: true,
      budget_open: true,
    } });
    expect(completed).not.toHaveProperty('question');
    expect(completed).not.toHaveProperty('version_token');
    expect(assignDays).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('AT-61 records a long route corridor without handing the chat or the token to route providers', async () => {
    const response = await post({ messages: [{
      role: 'user',
      text: 'Автопутешествие из Владивостока до Калининграда с заездами к достопримечательностям в пределах 20 км от основной дороги',
    }] }, undefined, 'dialog/interpret');
    expect(response.status).toBe(200);
    const result = await response.json() as RoadTripReply;
    expect(result).toMatchObject({ action: 'road_trip', question: 'budget', context: { max_detour_km: 20, sightseeing: true } });
    expect(result.context.origin).toMatch(/владивосток/iu);
    expect(result.context.destination).toMatch(/калининград/iu);
    expect((await post({ version_token: result.context_token }, undefined, 'preview/confirm')).status).toBe(400);
    expect(resolveOrigin).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(assignDays).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
  });

  it('falls back to manual entry while one road trip geolocation is pending', async () => {
    const messages = [{ role: 'user' as const, text: 'Хочу автопутешествие на десять дней с возвращением домой' }];
    const first = await post({ messages }, undefined, 'dialog/interpret');
    const initial = await first.json() as RoadTripReply;
    expect(initial.question).toBe('origin');
    const input = { messages, road_trip_token: initial.context_token, road_trip_position: { lat: 56.489, lon: 84.945 } };
    let finishOrigin!: (city: string) => void;
    const pendingOrigin = new Promise<string>((resolve) => {
      finishOrigin = resolve;
    });
    resolveRoadTripOrigin.mockReturnValueOnce(pendingOrigin);

    const firstLookup = post(input, undefined, 'dialog/interpret');
    await vi.waitFor(() => expect(resolveRoadTripOrigin).toHaveBeenCalledTimes(1));
    try {
      const competing = await post(input, undefined, 'dialog/interpret');
      expect(competing.status).toBe(200);
      expect(await competing.json()).toMatchObject({ question: 'origin' });
      expect(resolveRoadTripOrigin).toHaveBeenCalledTimes(1);
    }
    finally {
      finishOrigin('Томск');
      const completed = await firstLookup;
      expect(await completed.json()).toMatchObject({ question: 'confirm_origin', origin_suggestion: 'Томск' });
    }
  });

  it('calculates only a complete owner-bound road context and blocks applying an unverified hard budget', async () => {
    const interpret = (text: string) => post({ messages: [{ role: 'user', text }] }, undefined, 'dialog/interpret');
    const unready = await (await interpret('Придумай автопутешествие на десять дней')).json() as RoadTripReply;
    expect((await post({ road_trip_token: unready.context_token }, undefined, 'preview/road-trip')).status).toBe(400);
    expect(resolveRoadTripCity).not.toHaveBeenCalled();

    const ready = await (await interpret('Автопутешествие из Томска до Кемерово. Бюджет до 50000 рублей. Топливо отдельно.')).json() as RoadTripReply;
    expect(ready.question).toBeUndefined();
    const body = { road_trip_token: ready.context_token };
    authenticate.mockResolvedValueOnce('other');
    expect((await post(body, undefined, 'preview/road-trip')).status).toBe(404);
    expect((await post({ ...body, duration_days: 10 }, undefined, 'preview/road-trip')).status).toBe(400);
    expect(resolveRoadTripCity).not.toHaveBeenCalled();

    const city = (name: string, lon: number) => ({
      id: randomUUID(),
      name,
      area: name,
      category: 'city',
      country: 'Россия',
      countryCode: 'RU',
      position: { lon, lat: 56 },
      sourceUrl: `https://www.openstreetmap.org/node/${lon}`,
    });
    resolveRoadTripCity.mockResolvedValueOnce(city('Томск', 85)).mockResolvedValueOnce(city('Кемерово', 86));
    preview.mockImplementationOnce(availableWalk);
    const response = await post(body, undefined, 'preview/road-trip');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const result = await response.json() as { version_token: string };
    expect(result).toMatchObject({
      city: 'Кемерово',
      origin_city: 'Томск',
      road_trip: { budget: { status: 'limit_unverified' }, save_unavailable: 'budget' },
    });
    expect((await post({ version_token: result.version_token }, undefined, 'preview/avoid-borders')).status).toBe(400);
    const confirmation = await post({ version_token: result.version_token }, undefined, 'preview/confirm');
    expect(confirmation.status).toBe(422);
    expect(await confirmation.json()).toMatchObject({ code: 'AI_ROAD_TRIP_PREVIEW_ONLY' });
    expect(assignDays).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
  });

  it('AT-54 serves only the requested day of the current owner’s signed preview', async () => {
    const versions = app.get(AiPreviewVersions);
    const suggestedPlace = (name: string, id: number): AiSuggestedPlace => ({
      id: randomUUID(),
      category: 'cafe',
      name,
      sourceUrl: `https://www.openstreetmap.org/node/${id}`,
      position: { lon: 84.945, lat: 56.489 },
    });
    const first = suggestedPlace('Первое кафе', 12345);
    const second = suggestedPlace('Второе кафе', 23456);
    const stop = { ...suggestedPlace('Музей', 34567), category: 'museum' };
    const start = { id: randomUUID(), name: 'Старт', position: first.position };
    const snapshot = {
      graphVersion: 'test-graph',
      days: [first, second].map((place, index) => ({
        description: 'Томск',
        stops: index === 0 ? [start, stop] : [],
        sections: [],
        suggestions: [place],
      })),
    };
    const issue = (owner: string) => versions.issue(owner, snapshot).version_token;

    expect((await post({ version_token: issue('user'), day: 1 }, {}, 'preview/places')).status).toBe(401);
    expect((await post({ version_token: issue('user'), day: 1 }, { cookie: `tropio_session=${cookie}`, origin }, 'preview/places')).status).toBe(403);
    expect((await post({ version_token: issue('another-user'), day: 1 }, undefined, 'preview/places')).status).toBe(404);
    expect((await post({ version_token: issue('user'), day: 3 }, undefined, 'preview/places')).status).toBe(404);
    expect((await post({ version_token: issue('user'), day: 0 }, undefined, 'preview/places')).status).toBe(400);
    expect((await post({ version_token: issue('user'), day: 2, place_id: 'invalid' }, undefined, 'preview/places')).status).toBe(400);
    expect((await post({ version_token: issue('user'), day: 2, place_id: first.id }, undefined, 'preview/places')).status).toBe(404);
    expect((await post({ version_token: issue('user'), place_id: start.id }, undefined, 'preview/places')).status).toBe(404);
    const clock = vi.spyOn(Date, 'now').mockReturnValueOnce(Date.now() - 3_600_001);
    const expired = issue('user');
    clock.mockRestore();
    expect((await post({ version_token: expired, day: 2 }, undefined, 'preview/places')).status).toBe(404);
    expect(placeDetails).not.toHaveBeenCalled();

    const response = await post({ version_token: issue('user'), day: 2 }, undefined, 'preview/places');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toStrictEqual({ places: [{ id: second.id, opening_hours: '24/7' }] });
    expect(placeDetails).toHaveBeenCalledExactlyOnceWith([second], expect.any(AbortSignal));
    const allDays = await post({ version_token: issue('user') }, undefined, 'preview/places');
    expect(allDays.status).toBe(200);
    expect(await allDays.json()).toStrictEqual({
      places: [first, second].map(({ id }) => ({ id, opening_hours: '24/7' })),
    });
    expect(placeDetails).toHaveBeenLastCalledWith([first, second], expect.any(AbortSignal));
    const single = await post({ version_token: issue('user'), place_id: stop.id }, undefined, 'preview/places');
    expect(single.status).toBe(200);
    expect(await single.json()).toStrictEqual({ places: [{ id: stop.id, opening_hours: '24/7' }] });
    expect(placeDetails).toHaveBeenLastCalledWith([stop], expect.any(AbortSignal));
    expect(reserve).not.toHaveBeenCalled();
  });

  it('authenticates, builds three optimized days with sources and never needs a Travel writer', async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const result = await response.json() as { days: PreviewDay[] };
    expect(result).toMatchObject({
      city: 'Томск',
      transport_mode: 'foot',
      version_id: expect.stringMatching(/^[\da-f-]{36}$/u),
      version_token: expect.any(String),
      expires_at: expect.any(String),
      days: [{ day: 1, area: 'Набережная Томи' }, { day: 2, area: 'Университетский квартал' }, { day: 3, area: 'Белое озеро' }],
    });
    expect(result.days[0]).toMatchObject({
      duration_s: 80,
      distance_m: 120,
      graph_version: 'test-graph',
      stops: [
        { id: candidates[5]!.id, source_url: candidates[5]!.sourceUrl },
        { id: candidates[4]!.id },
        { id: candidates[3]!.id },
      ],
      geometry: [[candidates[5]!.position.lon, candidates[5]!.position.lat],
        [candidates[4]!.position.lon, candidates[4]!.position.lat],
        [candidates[3]!.position.lon, candidates[3]!.position.lat]],
    });
    expect(authenticate).toHaveBeenCalledWith(cookie);
    expect(preview).toHaveBeenCalledTimes(20);
    expectLinkedDays(result.days);
    expect(reserve).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('uses the requested bicycle profile for two linked days, a place change and confirmation', async () => {
    const place = {
      id: randomUUID(),
      name: 'Кофейня по пути',
      category: 'cafe' as const,
      position: { lon: 84.95, lat: 56.48 },
      sourceUrl: 'https://www.openstreetmap.org/node/9001',
    };
    findCandidates.mockResolvedValueOnce(candidates.slice(0, 6));
    assignDays.mockResolvedValueOnce({ days: validDays.slice(0, 2) });
    findSuggestions.mockResolvedValueOnce([place]);
    const result = await post({
      ...request,
      days: 2,
      duration_scope: 'destination',
      transport_mode: 'bicycle',
      place_types: ['cafe'],
    });
    expect(result.status).toBe(200);
    const initial = await result.json() as OpenPreview;
    expect(initial).toMatchObject({ transport_mode: 'bicycle' });
    expect(initial.days).toHaveLength(2);
    expectLinkedDays(initial.days);
    expect(initial.days[0]).toMatchObject({
      cycling_duration_s: expect.any(Number),
      segments: [{ transport_mode: 'bicycle', geometry: initial.days[0]!.geometry }],
    });

    const updated = await post({
      day: 1,
      place_id: place.id,
      after_stop_id: initial.days[0]!.stops[0]!.id,
      version_token: initial.version_token,
    }, undefined, 'preview/recalculate');
    expect(updated.status).toBe(200);
    const revised = await updated.json() as OpenPreview;
    expectLinkedDays(revised.days);
    expect(revised.days[0]!.stops[1]).toMatchObject({ id: place.id, can_reposition: true });
    expect(preview.mock.calls.every(([query]) => query.transport_mode === 'bicycle')).toBe(true);
    expect(write).not.toHaveBeenCalled();

    const confirmed = await post({ version_token: revised.version_token }, undefined, 'preview/confirm');
    expect(confirmed.status).toBe(200);
    expect(reserve).toHaveBeenCalledWith(expect.anything(), revised.version_id, 2);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls).toEqual(expect.arrayContaining([
      [expect.objectContaining({ segments: expect.arrayContaining([expect.objectContaining({ transportMode: 'bicycle' })]) })],
    ]));
  });

  it.each([{ days: 0 }, { days: 6 }, { days: 2.5 }, { days: '2' }, { duration_scope: 'unknown' }, { transport_mode: 'car' }])(
    'rejects invalid planning fields before invoking route providers: %j', async (invalid) => {
      expect((await post({ ...request, ...invalid })).status).toBe(400);
      expect(findCandidates).not.toHaveBeenCalled();
      expect(preview).not.toHaveBeenCalled();
    },
  );

  it('starts a nearby plan at the provided position and keeps it out of the model input', async () => {
    const position = { lon: 84.946, lat: 56.465 };
    const destination = {
      name: 'Томск',
      country: 'Россия',
      countryCode: 'RU',
      center: position,
      areas: [],
    };
    resolveNearby.mockResolvedValueOnce({ destination, candidates });
    const response = await post({ ...request, city: undefined, origin: { position } });
    expect(response.status).toBe(200);
    const result = await response.json() as { days: PreviewDay[] };
    expect(result.days[0]?.stops[0]).toMatchObject({ name: 'Твоя геопозиция', position });
    expect(result.days[0]?.stops[0]?.source_url).toBeUndefined();
    expect(assignDays).toHaveBeenCalledWith(candidates, ['culture'], expect.any(AbortSignal), destination);
    expectLinkedDays(result.days);
    expect((await post({ ...request, origin: { position } })).status).toBe(400);
    expect((await post({ ...request, city: undefined, origin: { position: { ...position, accuracy: 10 } } })).status).toBe(400);
  });

  it('uses the arrival hotel for both overnight stops and preserves the hotel when adding a place', async () => {
    const start = {
      ...candidates[0]!,
      id: randomUUID(),
      name: 'Кемерово',
      category: 'city',
      position: { lon: 86.06, lat: 55.35 },
    };
    const hotel = {
      ...candidates[0]!,
      id: randomUUID(),
      name: 'Гостиница',
      sourceUrl: 'https://www.openstreetmap.org/node/11345',
      category: 'hotel',
      position: { lon: 84.951, lat: 56.48 },
    };
    const cafe = {
      id: randomUUID(),
      name: 'Кафе у гостиницы',
      category: 'cafe' as const,
      position: { lon: 84.952, lat: 56.48 },
      sourceUrl: 'https://www.openstreetmap.org/node/12345',
    };
    findSuggestions.mockResolvedValueOnce([cafe]);
    const borders = [{ from: 'DE', to: 'FR' }];
    resolveOrigin.mockResolvedValueOnce(start);
    findOvernightHotels.mockResolvedValueOnce([hotel]);
    preview.mockImplementation(async (route) => {
      const available = await availableWalk(route);
      return route.transport_mode === 'car'
        ? {
            ...available,
            duration_s: 9_000,
            distance_m: 200_000,
            borders,
          }
        : { ...available, borders: [] };
    });
    try {
      const response = await post({ ...request, origin: { city: start.name }, place_types: ['cafe'] });
      expect(response.status).toBe(200);
      const result = await response.json() as OpenPreview;
      expect(result).toMatchObject({ origin_city: start.name, border_data: 'available', borders });
      expect(result.days).toHaveLength(3);
      const [first, second, third] = result.days;
      expect(first).toMatchObject({ driving_duration_s: 9_000, segments: [
        { transport_mode: 'car' }, { transport_mode: 'foot' },
      ] });
      expect(first!.stops.slice(0, 2).map(stop => stop.id)).toEqual([start.id, hotel.id]);
      const returnFirst = first!.stops.at(-1)!;
      const returnSecond = second!.stops.at(-1)!;
      expect(returnFirst).toMatchObject({ source_url: hotel.sourceUrl, can_insert_after: false });
      expect(returnSecond).toMatchObject({ source_url: hotel.sourceUrl, can_insert_after: false });
      expect(new Set([hotel.id, returnFirst.id, returnSecond.id]).size).toBe(3);
      expect(returnFirst.can_reposition).toBeUndefined();
      expect(returnSecond.can_reposition).toBeUndefined();
      expect(third!.stops.at(-1)!.source_url).not.toBe(hotel.sourceUrl);
      expect(first!.geometry.at(-1)).toEqual([hotel.position.lon, hotel.position.lat]);
      expect(second!.geometry.at(-1)).toEqual(first!.geometry.at(-1));
      expectLinkedDays(result.days);
      expect(preview).toHaveBeenCalledWith(expect.objectContaining({
        transport_mode: 'foot',
        from: first!.stops.at(-2)!.position,
        to: hotel.position,
      }));

      const update = { version_token: result.version_token, day: 1, place_id: cafe.id };
      const afterReturn = await post({ ...update, after_stop_id: returnFirst.id }, undefined, 'preview/recalculate');
      expect(afterReturn.status).toBe(404);
      const moveReturn = await post({ ...update, place_id: returnFirst.id, after_stop_id: hotel.id }, undefined, 'preview/recalculate');
      expect(moveReturn.status).toBe(404);
      const revised = await post({ ...update, after_stop_id: first!.stops.at(-2)!.id }, undefined, 'preview/recalculate');
      expect(revised.status).toBe(200);
      const updated = await revised.json() as OpenPreview;
      expect(updated.days[0]!.stops.slice(-2).map(stop => stop.id)).toEqual([cafe.id, returnFirst.id]);
      expect(updated.days.slice(1)).toEqual([second, third]);
      expectLinkedDays(updated.days);
    }
    finally {
      preview.mockImplementation(availableWalk);
    }
  });

  it('preserves a short linked trip when the destination has no verified hotel', async () => {
    const start = {
      ...candidates[0]!,
      id: randomUUID(),
      name: 'Кемерово',
      category: 'city',
      position: { lon: 86.06, lat: 55.35 },
    };
    resolveOrigin.mockResolvedValueOnce(start);
    findOvernightHotels.mockResolvedValueOnce([]);
    const response = await post({ ...request, origin: { city: start.name } });
    expect(response.status).toBe(200);
    const result = await response.json() as OpenPreview;
    expect(result).toMatchObject({ overnight_base_unavailable: true });
    expect(result.days).toHaveLength(3);
    expect(result.days[0]!.stops[0]!.id).toBe(start.id);
    expect(result.days.flatMap(day => day.stops.map(stop => stop.source_url)).every(url => url !== undefined)).toBe(true);
    expectLinkedDays(result.days);
  });

  it('keeps verified en-route night stops and uses one hotel for the three destination days after a long transfer', async () => {
    const start = {
      ...candidates[0]!,
      id: randomUUID(),
      name: 'Челябинск',
      category: 'city',
      position: { lon: 86.06, lat: 55.35 },
    };
    const hotel = {
      ...candidates[0]!,
      id: randomUUID(),
      name: 'Гостиница в городе',
      sourceUrl: 'https://www.openstreetmap.org/node/11345',
      category: 'hotel',
      position: { lon: 84.951, lat: 56.48 },
    };
    const overnight = {
      ...hotel,
      id: randomUUID(),
      name: 'Гостиница в дороге',
      sourceUrl: 'https://www.openstreetmap.org/node/11346',
      position: { lon: 85.5, lat: 56.0 },
    };
    resolveOrigin.mockResolvedValueOnce(start);
    findOvernightHotels.mockResolvedValueOnce([hotel]).mockResolvedValueOnce([overnight]);
    await preview.withImplementation(async (route) => {
      const available = await availableWalk(route);
      if (route.transport_mode === 'foot') {
        return available;
      }
      const initial = samePosition(route.from, start.position);
      const complete = initial && samePosition(route.to, hotel.position);
      return {
        ...available,
        duration_s: complete ? 39_600 : initial ? 21_600 : 18_000,
        distance_m: complete ? 660_000 : initial ? 360_000 : 300_000,
      };
    }, async () => {
      const response = await post({ ...request, origin: { city: start.name } });
      expect(response.status).toBe(200);
      const { days } = await response.json() as OpenPreview;
      expect(days).toHaveLength(5);
      expect(days[0]!.stops.map(stop => stop.id)).toEqual([start.id, overnight.id]);
      expect(days[1]!.stops.map(stop => stop.id)).toEqual([overnight.id, hotel.id]);
      expect(days.slice(2).map(day => day.stops[0]!.source_url)).toEqual([hotel.sourceUrl, hotel.sourceUrl, hotel.sourceUrl]);
      expect(days.slice(2, 4).map(day => day.stops.at(-1)!.source_url)).toEqual([hotel.sourceUrl, hotel.sourceUrl]);
      expect(days[4]!.stops.at(-1)!.source_url).not.toBe(hotel.sourceUrl);
      expectLinkedDays(days);
    });
  });

  it('AT-12/51 repairs only the disconnected Istanbul day with one verified stop from its district', async () => {
    const {
      before,
      disconnected,
      after,
      replacement,
      differentAreaReserve,
      planned,
      found,
      disconnectedWalk,
    } = istanbulRouteFixture(true);
    await preview.withImplementation(disconnectedWalk, async () => {
      const response = await post({ ...request, city: 'Стамбул' });
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      const result = await response.json() as { city: string; days: PreviewDay[] };
      expect(result.city).toBe('Стамбул');
      expect(result.days.map(day => day.day)).toEqual([1, 2, 3]);
      const expectedDays = [planned[0]!, [before, after, replacement], planned[2]!];
      expectLinkedDays(result.days);
      for (const [index, day] of result.days.entries()) {
        expect(day).toMatchObject({ area: expectedDays[index]![0]!.area, graph_version: 'test-graph' });
        expect(day.stops.slice(index ? 1 : 0).map(stop => [stop.id, stop.source_url]).sort())
          .toEqual(expectedDays[index]!.map(stop => [stop.id, stop.sourceUrl]).sort());
        expect(day.geometry).toEqual(day.stops.map(({ position: { lon, lat } }) => [lon, lat]));
      }
      const routeCalls = preview.mock.calls.map(([input]) => input);
      for (const stops of [planned[0]!, planned[2]!]) {
        const areaCalls = routeCalls.filter(({ from, to }) => from.lat === stops[0]!.position.lat && from.lat === to.lat);
        const expectedPairs = stops.flatMap(from => stops.filter(to => to !== from)
          .map(to => [from.position, to.position]));
        expect(areaCalls).toHaveLength(6);
        expect(areaCalls.map(({ from, to }) => [from, to])).toEqual(expect.arrayContaining(expectedPairs));
      }
      expect(routeCalls.some(({ from, to }) => [from, to].some(position => samePosition(position, disconnected.position)))).toBe(true);
      expect(routeCalls.some(({ from, to }) => [from, to].some(position => samePosition(position, replacement.position)))).toBe(true);
      expect(routeCalls.filter(({ from, to }) => from.lat !== to.lat)).toHaveLength(2);
      expect(routeCalls.every(({ from, to }) => ![from, to].some(position => samePosition(position, differentAreaReserve.position))))
        .toBe(true);
      expect(findCandidates).toHaveBeenCalledExactlyOnceWith(['culture'], expect.any(AbortSignal), 'Стамбул');
      expect(assignDays).toHaveBeenCalledExactlyOnceWith(found, ['culture'], expect.any(AbortSignal), 'Стамбул');
      expect(find).not.toHaveBeenCalled();
      expect(reserve).not.toHaveBeenCalled();
      expect(finish).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    });
  });

  it('AT-51 returns 422 when the only spare verified stop belongs to a different district', async () => {
    const { disconnectedWalk } = istanbulRouteFixture(false);
    await preview.withImplementation(disconnectedWalk, async () => {
      const response = await post({ ...request, city: 'Стамбул' });
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: 'ROUTE_BUILD_UNAVAILABLE' });
      expect(assignDays).toHaveBeenCalledTimes(1);
      expect(reserve).not.toHaveBeenCalled();
      expect(finish).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    });
  });

  it('AT-12/51 plans a resolved city with nearby places and carries that destination through recalculate and confirm', async () => {
    const { destination, planned, found, nearby } = pragueRouteFixture();
    const placeTypes = ['cafe', 'hotel'];
    const response = await post({
      ...request,
      city: 'Prague',
      country: 'Чехия',
      place_types: placeTypes,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const result = await response.json() as OpenPreview;
    expect(result).toMatchObject({ city: 'Прага', country: 'Чехия', center: destination.center });
    expect(result.days.map(day => day.day)).toEqual([1, 2, 3]);
    expectLinkedDays(result.days);
    for (const [index, day] of result.days.entries()) {
      expect(day).toMatchObject({ area: destination.areas[index]!.name, graph_version: 'test-graph' });
      expect(day.stops.slice(index ? 1 : 0).map(stop => [stop.id, stop.source_url]).sort())
        .toEqual(planned[index]!.map(stop => [stop.id, stop.sourceUrl]).sort());
      expect(day.geometry).toEqual(day.stops.map(({ position: { lon, lat } }) => [lon, lat]));
      expect(day.suggestions.map(place => [place.id, place.category, place.source_url]))
        .toEqual(nearby[index]!.map(place => [place.id, place.category, place.sourceUrl]));
      expect(findSuggestions).toHaveBeenNthCalledWith(index + 1, expect.objectContaining({
        city: destination,
        area: day.area,
        geometry: day.geometry.slice(index ? 1 : 0),
        placeTypes,
      }), expect.any(AbortSignal));
    }
    expect(findCandidates).not.toHaveBeenCalled();
    expect(resolveDestination).toHaveBeenCalledExactlyOnceWith('Prague', 'Чехия', ['culture'], expect.any(AbortSignal));
    expect(assignDays).toHaveBeenCalledExactlyOnceWith(found, ['culture'], expect.any(AbortSignal), destination);
    expect(preview).toHaveBeenCalledTimes(20);
    expect(reserve).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();

    const selected = nearby[1]![0]!;
    const recalculate = { version_token: result.version_token, day: 2, place_id: selected.id };
    expect((await post({ ...recalculate, city: 'Томск' }, undefined, 'preview/recalculate')).status).toBe(400);
    const recalculated = await post(recalculate, undefined, 'preview/recalculate');
    expect(recalculated.status).toBe(200);
    const updated = await recalculated.json() as OpenPreview;
    expect(updated).toMatchObject({ city: result.city, country: result.country, center: result.center });
    expect(updated.version_id).not.toBe(result.version_id);
    expect(updated.days[0]).toEqual(result.days[0]);
    expectLinkedDays(updated.days);
    expect(updated.days[2]!.stops.slice(1)).toEqual(result.days[2]!.stops.slice(1));
    expect(updated.days[1]!.stops).toHaveLength(5);
    expect(updated.days[1]!.stops).toEqual(expect.arrayContaining([
      ...result.days[1]!.stops,
      expect.objectContaining({ id: selected.id, source_url: selected.sourceUrl, can_reposition: true }),
    ]));
    expect(updated.days[1]!.geometry).toEqual(updated.days[1]!.stops.map(({ position: { lon, lat } }) => [lon, lat]));
    expect(updated.days[1]!.suggestions.map(place => place.id)).not.toContain(selected.id);
    expect(resolveDestination).toHaveBeenCalledTimes(1);
    expect(assignDays).toHaveBeenCalledTimes(1);
    expect(findSuggestions).toHaveBeenCalledTimes(3);
    expect(write).not.toHaveBeenCalled();

    expect((await post({ version_token: updated.version_token, country: 'Франция' }, undefined, 'preview/confirm')).status).toBe(400);
    const confirmed = await post({ version_token: updated.version_token }, undefined, 'preview/confirm');
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toEqual({ trip_id: tripId, version_id: updated.version_id });
    expect(resolveDestination).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(3);
    expect(write).toHaveBeenNthCalledWith(2, expect.objectContaining({
      graphVersion: 'test-graph',
      stops: expect.arrayContaining([expect.objectContaining({ sourceUrl: selected.sourceUrl })]),
    }));
    expect(finish).toHaveBeenCalledExactlyOnceWith(expect.anything(), updated.version_id, expect.stringContaining('Прага'), expect.any(Array));
  });

  it('inserts and moves a nearby place after a stop in the signed day, then confirms that order', async () => {
    pragueRouteFixture();
    const response = await post({ ...request, city: 'Prague', country: 'Чехия' });
    expect(response.status).toBe(200);
    const initial = await response.json() as OpenPreview;
    const { stops: [first, second, third, fourth], suggestions: [place] } = initial.days[1]!;
    const change = {
      version_token: initial.version_token,
      day: 2,
      place_id: place!.id,
      after_stop_id: first!.id,
    };
    preview.mockClear();
    const recalculate = (body: object) => post(body, undefined, 'preview/recalculate');
    expect((await recalculate({ ...change, after_stop_id: 'stop' })).status).toBe(400);
    expect((await recalculate({ ...change, after_stop_id: null })).status).toBe(400);
    expect((await recalculate({ ...change, after_stop_id: initial.days[0]!.stops[0]!.id })).status).toBe(404);
    expect((await recalculate({ ...change, after_stop_id: place!.id })).status).toBe(404);
    expect((await recalculate({ ...change, place_id: second!.id })).status).toBe(404);
    expect(preview).not.toHaveBeenCalled();

    const added = await recalculate(change);
    expect(added.status).toBe(200);
    const inserted = await added.json() as OpenPreview;
    expect(inserted.days[1]!.stops.map(stop => stop.id)).toEqual([first!.id, place!.id, second!.id, third!.id, fourth!.id]);
    expect(inserted.days[1]!.stops[1]).toMatchObject({ can_reposition: true });
    expect(inserted.days[1]!.geometry).toEqual(inserted.days[1]!.stops.map(({ position: { lon, lat } }) => [lon, lat]));
    expect(preview).toHaveBeenCalledTimes(4);

    preview.mockClear();
    const moved = await recalculate({ ...change, version_token: inserted.version_token, after_stop_id: fourth!.id });
    expect(moved.status).toBe(200);
    const updated = await moved.json() as OpenPreview;
    expect(updated.days[1]!.stops.map(stop => stop.id)).toEqual([first!.id, second!.id, third!.id, fourth!.id, place!.id]);
    expect(updated.days[1]!.geometry).toEqual(updated.days[1]!.stops.map(({ position: { lon, lat } }) => [lon, lat]));
    expect(updated.days[1]!.suggestions).toEqual(inserted.days[1]!.suggestions);
    expect(updated.days[0]).toEqual(initial.days[0]);
    expectLinkedDays(updated.days);
    expect(updated.days[2]!.stops.slice(1)).toEqual(initial.days[2]!.stops.slice(1));
    expect(updated.days[2]!.geometry.slice(1)).toEqual(initial.days[2]!.geometry.slice(1));
    expect(preview).toHaveBeenCalledTimes(5);
    expect((await recalculate({
      version_token: updated.version_token,
      day: 3,
      place_id: place!.id,
      after_stop_id: updated.days[2]!.stops[1]!.id,
    })).status).toBe(404);
    expect(write).not.toHaveBeenCalled();
    expect((await post({ version_token: updated.version_token }, undefined, 'preview/confirm')).status).toBe(200);
    expect(write).toHaveBeenNthCalledWith(2, expect.objectContaining({
      stops: updated.days[1]!.stops.map(({ id }) => expect.objectContaining({ id })),
    }));
  });

  it('leaves the preceding preview usable if the selected location in the order is disconnected', async () => {
    pragueRouteFixture();
    const response = await post({ ...request, city: 'Prague', country: 'Чехия' });
    expect(response.status).toBe(200);
    const initial = await response.json() as OpenPreview;
    const day = initial.days[0]!;
    const first = day.stops[0]!;
    const place = day.suggestions[0]!;
    const change = {
      version_token: initial.version_token,
      day: 1,
      place_id: place.id,
      after_stop_id: first.id,
    };
    preview.mockClear();
    preview.mockImplementationOnce(async ({ from, to }) => ({
      ...await availableWalk({
        from,
        to,
        transport_mode: 'foot',
        build_mode: 'automatic',
      }),
      status: 'unavailable',
      reason: 'disconnected',
      from: { requested: from, snapped: null, distance_m: null },
      to: { requested: to, snapped: null, distance_m: null },
      geometry: null,
      distance_m: null,
      duration_s: null,
    }));
    const failed = await post(change, undefined, 'preview/recalculate');
    expect(failed.status).toBe(422);
    expect(await failed.json()).toMatchObject({ code: 'ROUTE_BUILD_UNAVAILABLE' });
    expect(preview).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ from: first.position, to: place.position }));
    expect(write).not.toHaveBeenCalled();
    expect((await post({ version_token: initial.version_token }, undefined, 'preview/confirm')).status).toBe(200);
    expect(write).toHaveBeenNthCalledWith(1, expect.objectContaining({
      stops: day.stops.map(({ id }) => expect.objectContaining({ id })),
    }));
  });

  it('updates the next start after appending a hotel and rejects the new order when its connection is unavailable', async () => {
    pragueRouteFixture();
    const response = await post({ ...request, city: 'Prague', country: 'Чехия' });
    expect(response.status).toBe(200);
    const initial = await response.json() as OpenPreview;
    const first = initial.days[0]!;
    const second = initial.days[1]!;
    const hotel = first.suggestions.find(place => place.category === 'hotel')!;
    const change = {
      version_token: initial.version_token,
      day: 1,
      place_id: hotel.id,
      after_stop_id: first.stops.at(-1)!.id,
    };
    const recalculate = () => post(change, undefined, 'preview/recalculate');
    const disconnectedHotelWalk = async (input: PreviewRequest): Promise<Preview> => {
      const walk = await availableWalk(input);
      return samePosition(input.from, hotel.position) && samePosition(input.to, second.stops[1]!.position)
        ? {
            ...walk,
            status: 'unavailable',
            reason: 'disconnected',
            from: { requested: input.from, snapped: null, distance_m: null },
            to: { requested: input.to, snapped: null, distance_m: null },
            geometry: null,
            distance_m: null,
            duration_s: null,
          }
        : walk;
    };
    await preview.withImplementation(disconnectedHotelWalk, async () => {
      const failed = await recalculate();
      expect(failed.status).toBe(422);
      expect(await failed.json()).toMatchObject({ code: 'ROUTE_BUILD_UNAVAILABLE' });
      expect(write).not.toHaveBeenCalled();
    });
    preview.mockClear();
    const saved = await recalculate();
    expect(saved.status).toBe(200);
    const revised = await saved.json() as OpenPreview;
    expectLinkedDays(revised.days);
    expect(revised.days[0]!.stops.at(-1)).toMatchObject({ id: hotel.id, can_reposition: true });
    expect(revised.days[1]!.stops[0]).toMatchObject({ id: hotel.id });
    expect(revised.days[1]!.stops.slice(1)).toEqual(second.stops.slice(1));
    expect(revised.days[1]!.geometry.slice(1)).toEqual(second.geometry.slice(1));
    expect(revised.days[2]).toEqual(initial.days[2]);
    expect(preview).toHaveBeenCalledTimes(4);
  });

  it('can still recalculate a signed preview issued before days were linked', async () => {
    pragueRouteFixture();
    const response = await post({ ...request, city: 'Prague', country: 'Чехия' });
    expect(response.status).toBe(200);
    const initial = await response.json() as OpenPreview;
    const versions = app.get(AiPreviewVersions);
    const snapshot = versions.read(initial.version_token, 'user');
    const days = snapshot.days.map((day, index) => index
      ? { ...day, stops: day.stops.slice(1), sections: day.sections.slice(1) }
      : day);
    const { version_token } = versions.issue('user', { ...snapshot, days, linkedDays: undefined });
    const result = await post({
      version_token,
      day: 2,
      place_id: days[1]!.suggestions![0]!.id,
    }, undefined, 'preview/recalculate');
    expect(result.status).toBe(200);
    const independent = await result.json() as OpenPreview;
    expect(independent.days.map(day => day.stops.length)).toEqual([3, 4, 3]);
    expect(independent.days[1]!.stops[0]!.id).not.toBe(independent.days[0]!.stops.at(-1)!.id);
  });

  it('AT-51 gives same-name city choices and skips planning until the destination is resolved', async () => {
    const destinationOptions = ['Париж, Иль-де-Франс, Франция', 'Париж, Техас, США'];
    resolveDestination.mockRejectedValueOnce(new BffProblem('AI_DESTINATION_AMBIGUOUS', { destinationOptions }));
    const response = await post({ ...request, city: 'Париж' });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'AI_DESTINATION_AMBIGUOUS', destination_options: destinationOptions });
    expect(resolveDestination).toHaveBeenCalledExactlyOnceWith('Париж', undefined, ['culture'], expect.any(AbortSignal));
    expect(findCandidates).not.toHaveBeenCalled();
    expect(assignDays).not.toHaveBeenCalled();
    expect(routingGraph).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
  });

  it('AT-61 rejects an unverified location and does not send arbitrary location fields to providers', async () => {
    expect((await post({ ...request, city: 'Прага', destination: { lon: 0, lat: 0 } })).status).toBe(400);
    expect((await post({ ...request, city: 'Прага', country: 'а'.repeat(81) })).status).toBe(400);
    expect(resolveDestination).not.toHaveBeenCalled();
    resolveDestination.mockRejectedValueOnce(new BffProblem('AI_DESTINATION_NOT_FOUND'));
    const response = await post({ ...request, city: 'Вымышленный Город' });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'AI_DESTINATION_NOT_FOUND' });
    expect(assignDays).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
  });

  it('can confirm the exact signed plan once and replay the completed result without accessing Geo', async () => {
    const planned = await post();
    const { version_id, version_token } = await planned.json() as { version_id: string; version_token: string };
    const first = await post({ version_token }, undefined, 'preview/confirm');
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ trip_id: tripId, version_id });
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(3);

    find.mockResolvedValueOnce({ ...reservation, ready: true });
    routingGraph.mockResolvedValueOnce('new-graph');
    const repeat = await post({ version_token }, undefined, 'preview/confirm');
    expect(repeat.status).toBe(200);
    expect(await repeat.json()).toEqual({ trip_id: tripId, version_id });
    expect(write).toHaveBeenCalledTimes(3);
    expect(routingGraph).toHaveBeenCalledTimes(4);
    routingGraph.mockReset().mockResolvedValue('test-graph');
  });

  it('rejects a tampered signed plan or one belonging to a different user before Travel', async () => {
    const { version_token } = await (await post()).json() as { version_token: string };
    const altered = (version_token.startsWith('e') ? 'a' : 'e') + version_token.slice(1);
    expect((await post({ version_token: altered }, undefined, 'preview/confirm')).status).toBe(400);
    authenticate.mockResolvedValueOnce('other-user');
    expect((await post({ version_token }, undefined, 'preview/confirm')).status).toBe(404);
    expect(reserve).not.toHaveBeenCalled();
  });

  it('requests a fresh preview if the routing graph changed before import', async () => {
    const { version_token } = await (await post()).json() as { version_token: string };
    routingGraph.mockResolvedValueOnce('updated-graph');
    const response = await post({ version_token }, undefined, 'preview/confirm');
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'AI_PREVIEW_STALE' });
    expect(reserve).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('rejects an older car plan with the Lena ice road before reissuing or saving it', async () => {
    const east = { lon: 129.8895841, lat: 62.0175398 };
    const west = { lon: 129.8765623, lat: 62.0272667 };
    const versions = app.get(AiPreviewVersions);
    const { version_token } = versions.issue('user', {
      graphVersion: 'test-graph',
      originCity: 'Томск',
      city: 'Якутск',
      days: [{
        description: 'Переезд',
        stops: [{ name: 'Старт', position: east }, { name: 'Финиш', position: west }],
        sections: [{
          transportMode: 'car',
          borders: [],
          geometry: [[east.lon, east.lat], [west.lon, west.lat]],
          distance_m: 1400,
          duration_s: 300,
        }],
      }],
    });

    for (const action of ['preview/avoid-borders', 'preview/confirm']) {
      const response = await post({ version_token }, undefined, action);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'AI_PREVIEW_STALE' });
    }
    expect(reserve).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('does not start an expired import and still returns its existing completed trip', async () => {
    const { version_token, expires_at } = await (await post()).json() as { version_token: string; expires_at: string };
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(expires_at) + 1);
    try {
      expect((await post({ version_token }, undefined, 'preview/confirm')).status).toBe(404);
      expect(reserve).not.toHaveBeenCalled();
      find.mockResolvedValueOnce({ ...reservation, ready: true });
      const replay = await post({ version_token }, undefined, 'preview/confirm');
      expect(replay.status).toBe(200);
      expect(await replay.json()).toMatchObject({ trip_id: tripId });
      expect(write).not.toHaveBeenCalled();
    }
    finally {
      clock.mockRestore();
    }
  });

  it('rejects a guest, invalid CSRF and unknown input fields before external calls', async () => {
    expect((await post(request, { origin })).status).toBe(401);
    expect((await post(request, { cookie: `tropio_session=${cookie}`, origin })).status).toBe(403);
    expect((await post({ ...request, message: 'Личные данные' })).status).toBe(400);
    expect(findCandidates).not.toHaveBeenCalled();
  });

  it('rejects an unknown model ID before asking Geo for a route', async () => {
    assignDays.mockResolvedValueOnce({ days: [
      { day: 1, stop_ids: [randomUUID(), ...validDays[0]!.stop_ids.slice(1)] }, ...validDays.slice(1),
    ] });
    const response = await post();
    expect(response.status).toBe(503);
    expect(preview).not.toHaveBeenCalled();
  });

  it('returns an explicit failure when the free quota is exhausted', async () => {
    assignDays.mockRejectedValueOnce(new BffProblem('RATE_LIMITED', { retryAfter: 30 }));
    const response = await post();
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('30');
    expect(preview).not.toHaveBeenCalled();
  });

  it('discards the preview if the upstream routing graph changes during the job', async () => {
    routingGraph.mockResolvedValueOnce('test-graph').mockResolvedValueOnce('updated-graph');
    const response = await post();
    expect(response.status).toBe(503);
    expect(preview).toHaveBeenCalledTimes(20);
  });
});
