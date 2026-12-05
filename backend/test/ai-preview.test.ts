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
  Preview,
  PreviewRequest,
} from '../src/geo/providers/index.js';
import {
  BffProblem,
  BffProblemFilter,
} from '../src/http/bff-problem.js';
import { IDENTITY_SETTINGS } from '../src/identity/identity.config.js';
import { csrfToken } from '../src/identity/identity-crypto.js';
import { IdentityService } from '../src/identity/identity.service.js';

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
const preview = vi.fn(async ({ from, to }: PreviewRequest): Promise<Preview> => ({
  status: 'available',
  from: { requested: from, snapped: from, distance_m: 0 },
  to: { requested: to, snapped: to, distance_m: 0 },
  geometry: [[from.lon, from.lat], [to.lon, to.lat]],
  distance_m: 60,
  duration_s: from.lon < to.lon ? 80 : 40,
  provider: 'valhalla',
  graph_version: 'test-graph',
  alternatives: [],
}));

@Module({})
class IdentityFixture {}

@Module({})
class GeoFixture {}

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
  providers: [{ provide: GeoProviders, useValue: { preview, routingGraph } }],
  exports: [GeoProviders],
};

describe('Tomsk AI preview BFF', () => {
  let app: NestNodeApplication;
  let url: string;

  beforeAll(async () => {
    app = await NestFactory.create<NestNodeApplication>(AiPreviewModule.configure(identity, geo, {
      providers: { findCandidates, assignDays },
      routeIntervalMs: 0,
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
  }) {
    return fetch(`${url}/api/v1/ai/preview`, {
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
