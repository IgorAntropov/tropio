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
import { AiPreviewModule } from '../src/ai/ai-preview.module.js';
import type { AiCandidate } from '../src/ai/preview-providers.js';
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
  stops: { id: string; source_url: string; position: LonLat }[];
  geometry: GeoLine;
  graph_version: string;
};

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

describe('AI walking preview BFF', () => {
  let app: NestNodeApplication;
  let url: string;

  beforeAll(async () => {
    app = await NestFactory.create<NestNodeApplication>(AiPreviewModule.configure(identity, geo, travel, {
      providers: { findCandidates, assignDays },
      routeIntervalMs: 0,
      signingKey: Buffer.alloc(32, 1),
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

  it('authenticates, builds three optimized days with sources and never needs a Travel writer', async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const result = await response.json() as { days: unknown[] };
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
    expect(preview).toHaveBeenCalledTimes(18);
    expect(reserve).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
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
      for (const [index, day] of result.days.entries()) {
        expect(day).toMatchObject({ area: expectedDays[index]![0]!.area, graph_version: 'test-graph' });
        expect(day.stops.map(stop => [stop.id, stop.source_url]).sort())
          .toEqual(expectedDays[index]!.map(stop => [stop.id, stop.sourceUrl]).sort());
        expect(day.geometry).toEqual(day.stops.map(({ position: { lon, lat } }) => [lon, lat]));
      }
      const routeCalls = preview.mock.calls.map(([input]) => input);
      for (const stops of [planned[0]!, planned[2]!]) {
        const areaCalls = routeCalls.filter(({ from }) => from.lat === stops[0]!.position.lat);
        const expectedPairs = stops.flatMap(from => stops.filter(to => to !== from)
          .map(to => [from.position, to.position]));
        expect(areaCalls).toHaveLength(6);
        expect(areaCalls.map(({ from, to }) => [from, to])).toEqual(expect.arrayContaining(expectedPairs));
      }
      expect(routeCalls.some(({ from, to }) => [from, to].some(position => samePosition(position, disconnected.position)))).toBe(true);
      expect(routeCalls.some(({ from, to }) => [from, to].some(position => samePosition(position, replacement.position)))).toBe(true);
      expect(routeCalls.every(({ from, to }) => from.lat === to.lat
        && ![from, to].some(position => samePosition(position, differentAreaReserve.position)))).toBe(true);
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
    expect(preview).toHaveBeenCalledTimes(18);
  });
});
