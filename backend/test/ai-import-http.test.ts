import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { NodeAdapter } from '@nestjs/platform-node';
import pg from 'pg';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AiPreviewModule } from '../src/ai/ai-preview.module.js';
import type { AiCandidate } from '../src/ai/preview-providers.js';
import { CommerceModule } from '../src/commerce/commerce.module.js';
import { GeoModule } from '../src/geo/geo.module.js';
import type {
  GeoLine,
  LonLat,
} from '../src/geo/providers/index.js';
import { AiRouteImports } from '../src/geo/routes/ai-route-imports.js';
import {
  BffProblem,
  BffProblemFilter,
} from '../src/http/bff-problem.js';
import { IdentityModule } from '../src/identity/identity.module.js';
import { TravelModule } from '../src/travel/travel.module.js';

type Actor = { id: string; cookie: string; csrf: string };
type Confirmation = { trip_id: string; version_id: string };
type Preview = {
  version_id: string;
  version_token: string;
  expires_at: string;
  days: { geometry: GeoLine; stops: { name: string; source_url: string }[] }[];
};
type Draft = {
  trip_id: string;
  days: { day_id: string; route_id: string }[];
  visibility: string;
};
type Route = {
  route_revision_id: string;
  points: { point_id: string; name: string; description: string }[];
  tracks: { geometry: { coordinates: GeoLine }; build_mode: string; transport_mode: string; status: string }[];
};

const browserOrigin = 'http://127.0.0.1:3000';
const credentials = { password: 'local-ai-import-verification-password' };
const previewInput = {
  city: 'Томск',
  days: 3,
  transport_mode: 'foot',
  interests: ['culture'],
};
const areas = ['Университетский квартал', 'Набережная Томи', 'Белое озеро'];
const candidates: AiCandidate[] = areas.flatMap((area, index) =>
  [0, 1, 2].map(point => ({
    id: randomUUID(),
    name: `Проверенная остановка ${index}-${point}`,
    category: 'museum',
    area,
    position: { lon: 84.945 + index * 0.008 + point * 0.001, lat: 56.475 + index * 0.005 },
    sourceUrl: `https://www.openstreetmap.org/node/${100 + index * 3 + point}`,
  })),
);
const assignment = [3, 0, 6].map((first, index) => ({
  day: index + 1,
  stop_ids: candidates.slice(first, first + 3).map(candidate => candidate.id),
}));
const mail = new Map<string, string>();
let app: NestNodeApplication;
let origin: string;
let geoPool: pg.Pool;
let travelPool: pg.Pool;
let owner: Actor;
let visitor: Actor;
let graph = 1;
const graphRequests = vi.fn(() => Response.json({ version: 'http-test-osm', tileset_last_modified: graph }));

@Module({})
class AiImportHttpFixture {}

function encodeShape(points: LonLat[]): string {
  let lastLat = 0;
  let lastLon = 0;
  let encoded = '';
  for (const point of points) {
    const lat = Math.round(point.lat * 1e6);
    const lon = Math.round(point.lon * 1e6);
    for (const delta of [lat - lastLat, lon - lastLon]) {
      let value = delta < 0 ? -delta * 2 - 1 : delta * 2;
      while (value >= 32) {
        encoded += String.fromCharCode((value & 31) + 95);
        value >>= 5;
      }
      encoded += String.fromCharCode(value + 63);
    }
    lastLat = lat;
    lastLon = lon;
  }
  return encoded;
}

function send(method: 'GET' | 'POST' | 'PATCH', path: string, actor?: Actor, body?: object, extra?: Record<string, string>) {
  const headers = new Headers(extra);
  if (actor) {
    headers.set('cookie', actor.cookie);
  }
  if (method !== 'GET') {
    headers.set('origin', browserOrigin);
    if (actor) {
      headers.set('x-csrf-token', actor.csrf);
      headers.set('idempotency-key', randomUUID());
    }
  }
  if (body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return fetch(`${origin}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function json<T>(response: Response, status: number): Promise<T> {
  expect(response.status, `${response.url}: ${response.status !== status ? await response.clone().text() : ''}`).toBe(status);
  if (status === 200 && new URL(response.url).pathname.startsWith('/api/v1/ai/preview')) {
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  }
  return response.json() as Promise<T>;
}

function cookie(response: Response, name: string): string {
  const value = response.headers.getSetCookie().find(item => item.startsWith(`${name}=`))?.split(';')[0];
  if (!value) {
    throw new Error(`Expected cookie ${name}`);
  }
  return value;
}

async function actor(): Promise<Actor> {
  const email = `ai-import-${randomUUID()}@example.test`;
  const registration = await send('POST', '/auth/register', undefined, { email, ...credentials, accepted_terms: true });
  expect(registration.status).toBe(202);
  const verified = await send('POST', '/auth/verify-email', undefined, { token: mail.get(email) }, {
    cookie: cookie(registration, 'tropio_registration'),
  });
  expect(verified.status).toBe(204);
  const login = await send('POST', '/auth/login', undefined, { email, ...credentials });
  const profile = await json<{ id: string; csrf_token: string }>(login, 200);
  return { id: profile.id, csrf: profile.csrf_token, cookie: cookie(login, 'tropio_session') };
}

function confirm(version_token: string, session = owner) {
  return send('POST', '/ai/preview/confirm', session, { version_token });
}

async function listTrips(session = owner) {
  return json<{ items: { trip_id: string }[] }>(await send('GET', '/trips', session), 200);
}

async function geoRevisions() {
  const { rows } = await geoPool.query<{ route_id: string; revision_id: string }>(
    'SELECT route_id, revision_id FROM geo.route_geometry_versions ORDER BY route_id, version',
  );
  return rows;
}

async function tripIds() {
  const { rows } = await travelPool.query<{ id: string }>('SELECT id FROM travel.trips WHERE owner_user_id = $1', [owner.id]);
  return rows.map(({ id }) => id);
}

beforeAll(async () => {
  const identityUrl = process.env.TROPIO_IDENTITY_TEST_DATABASE_URL;
  const travelUrl = process.env.TROPIO_TRAVEL_TEST_DATABASE_URL;
  const geoUrl = process.env.TROPIO_GEO_TEST_DATABASE_URL;
  if (!identityUrl || !travelUrl || !geoUrl
    || ![identityUrl, travelUrl, geoUrl].every(url => /^\/tropio_ai_import_test_[0-9a-f]{16}$/u.test(new URL(url).pathname))) {
    throw new Error('Use pnpm db:test:ai-import to provision the isolated PostgreSQL database');
  }
  travelPool = new pg.Pool({ connectionString: travelUrl });
  geoPool = new pg.Pool({ connectionString: geoUrl });
  const identity = IdentityModule.configure({
    databaseUrl: identityUrl,
    browserOrigin,
    secureCookies: false,
    mailer: { send: async (item) => {
      mail.set(item.email, item.token);
    } },
  });
  const commerce = CommerceModule.configure(identity);
  const travel = TravelModule.configure({
    databaseUrl: travelUrl,
    publicationWorker: false,
    departureSeriesWorker: false,
    tripLifecycleWorker: false,
  }, identity, commerce);
  const geo = GeoModule.configure({
    databaseUrl: geoUrl,
    providers: {
      valhallaUrl: 'http://127.0.0.1:1',
      graphVersion: 'http-test-osm/1',
      demManifestPath: '',
      fetcher: async (input, options) => {
        if (new URL(String(input)).pathname === '/status') {
          return graphRequests();
        }
        const { locations: [from, to] } = JSON.parse(String(options?.body)) as { locations: [LonLat, LonLat] };
        const middle = { lon: (from.lon + to.lon) / 2, lat: (from.lat + to.lat) / 2 + 0.0001 };
        return Response.json({
          trip: {
            status: 0,
            summary: { time: from.lon < to.lon ? 80.4 : 40.2 },
            legs: [{ shape: encodeShape([from, middle, to]) }],
          },
        });
      },
    },
  }, identity, travel);
  const preview = AiPreviewModule.configure(identity, geo, travel, {
    providers: {
      findCandidates: async () => candidates,
      assignDays: async () => ({ days: assignment }),
    },
    signingKey: Buffer.alloc(32, 7),
    routeIntervalMs: 0,
  });
  app = await NestFactory.create<NestNodeApplication>({ module: AiImportHttpFixture, imports: [preview] },
    new NodeAdapter(), { logger: false, abortOnError: false, bodyParser: false });
  app.useBodyParser('json', { limit: '256kb', inflate: false });
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new BffProblemFilter());
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  owner = await actor();
  visitor = await actor();
}, 30_000);

afterAll(async () => {
  await app?.close();
  await Promise.all([geoPool?.end(), travelPool?.end()]);
});

describe('AI preview import through the BFF', () => {
  it('AT-48 resumes a hidden partial import, deduplicates concurrent confirmation and preserves manual edits', async () => {
    const plan = await json<Preview>(await send('POST', '/ai/preview', owner, previewInput), 200);
    expect(plan.version_id).toMatch(/^[a-f0-9-]{36}$/u);
    expect(Date.parse(plan.expires_at)).toBeGreaterThan(Date.now());
    expect(plan.days).toHaveLength(3);
    expect((await listTrips()).items).toEqual([]);
    expect(await tripIds()).toEqual([]);
    expect(await geoRevisions()).toEqual([]);

    expect(await json(await send('POST', '/ai/preview/confirm', undefined, { version_token: plan.version_token }), 401))
      .toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await json(await confirm(plan.version_token, { ...owner, csrf: visitor.csrf }), 403))
      .toMatchObject({ code: 'CSRF_REJECTED' });
    expect(await json(await confirm(plan.version_token, visitor), 404)).toMatchObject({ code: 'NOT_FOUND' });
    const tampered = (plan.version_token[0] === 'a' ? 'b' : 'a') + plan.version_token.slice(1);
    expect(await json(await confirm(tampered), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    expect((await listTrips()).items).toEqual([]);
    expect(await geoRevisions()).toEqual([]);

    const imports = app.get(AiRouteImports);
    const write = imports.write.bind(imports);
    const interrupted = vi.spyOn(imports, 'write').mockImplementationOnce(write)
      .mockRejectedValueOnce(new BffProblem('DEPENDENCY_UNAVAILABLE'));
    try {
      expect(await json(await confirm(plan.version_token), 503)).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    }
    finally {
      interrupted.mockRestore();
    }
    expect((await listTrips()).items).toEqual([]);
    expect(await tripIds()).toEqual([]);
    const partial = await geoRevisions();
    expect(partial).toHaveLength(1);
    expect(await json(await send('GET', `/routes/${partial[0]!.route_id}`, owner), 404)).toMatchObject({ code: 'NOT_FOUND' });

    const [firstResponse, secondResponse] = await Promise.all([confirm(plan.version_token), confirm(plan.version_token)]);
    const [first, second] = await Promise.all([
      json<Confirmation>(firstResponse, 200),
      json<Confirmation>(secondResponse, 200),
    ]);
    expect(first).toEqual(second);
    expect(first.version_id).toBe(plan.version_id);
    expect((await listTrips()).items.map(item => item.trip_id)).toEqual([first.trip_id]);
    expect((await listTrips(visitor)).items).toEqual([]);

    const draft = await json<Draft>(await send('GET', `/trips/${first.trip_id}/draft`, owner), 200);
    expect(draft).toMatchObject({ trip_id: first.trip_id, visibility: 'private' });
    expect(draft.days).toHaveLength(3);
    const ready = await geoRevisions();
    expect(ready).toHaveLength(3);
    expect(ready).toContainEqual(partial[0]);
    const routes = await Promise.all(draft.days.map(async day => json<Route>(await send('GET', `/routes/${day.route_id}`, owner), 200)));
    for (const [index, route] of routes.entries()) {
      const expected = plan.days[index]!;
      expect(route.points.map(point => point.name)).toEqual(expected.stops.map(stop => stop.name));
      for (const [i, stop] of expected.stops.entries()) {
        expect(route.points[i]?.description).toContain(stop.source_url);
      }
      expect(route.tracks).toHaveLength(2);
      for (const track of route.tracks) {
        expect(track).toMatchObject({ build_mode: 'automatic', transport_mode: 'foot', status: 'ready' });
      }
      expect(route.tracks.flatMap((track, i) => track.geometry.coordinates.slice(i ? 1 : 0))).toEqual(expected.geometry);
    }
    expect(await json(await send('GET', `/trips/${first.trip_id}/draft`, visitor), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await send('GET', `/routes/${draft.days[0]!.route_id}`, visitor), 404)).toMatchObject({ code: 'NOT_FOUND' });

    const routePath = `/routes/${draft.days[0]!.route_id}`;
    const edited = await json<{ route_revision_id: string }>(await send('PATCH', routePath, owner, {
      route_revision_id: routes[0]!.route_revision_id,
      target: { kind: 'point', id: routes[0]!.points[0]!.point_id },
      changes: { name: 'Ручная правка' },
    }), 200);
    graph = 2;
    const graphChecks = graphRequests.mock.calls.length;
    expect(await json(await confirm(plan.version_token), 200)).toEqual(first);
    expect(graphRequests).toHaveBeenCalledTimes(graphChecks);
    const afterRetry = await json<Route>(await send('GET', routePath, owner), 200);
    expect(afterRetry.route_revision_id).toBe(edited.route_revision_id);
    expect(afterRetry.points[0]?.name).toBe('Ручная правка');
    expect(await geoRevisions()).toHaveLength(4);
    expect(await tripIds()).toEqual([first.trip_id]);
    expect((await listTrips()).items.map(item => item.trip_id)).toEqual([first.trip_id]);
  }, 30_000);

  it('rejects a stale graph before writing a new draft or any Geo revisions', async () => {
    graph = 1;
    const plan = await json<Preview>(await send('POST', '/ai/preview', visitor, previewInput), 200);
    const previous = await geoRevisions();
    graph = 2;
    expect(await json(await confirm(plan.version_token, visitor), 409)).toMatchObject({ code: 'AI_PREVIEW_STALE' });
    expect((await listTrips(visitor)).items).toEqual([]);
    expect(await geoRevisions()).toEqual(previous);
    const refreshed = await json<Preview>(await send('POST', '/ai/preview', visitor, previewInput), 200);
    expect(refreshed.version_id).not.toBe(plan.version_id);
    expect(refreshed.days).toEqual(expect.arrayContaining([
      expect.objectContaining({ graph_version: 'http-test-osm/2' }),
    ]));
    expect(await geoRevisions()).toEqual(previous);
  });
});
