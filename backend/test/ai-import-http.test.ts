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
import { AiPreviewVersions } from '../src/ai/ai-preview-versions.js';
import { AiPreviewModule } from '../src/ai/ai-preview.module.js';
import { createTestVehicleFerry } from '../src/ai/test-vehicle-ferry.js';
import type {
  AiCandidate,
  AiPreviewProviders,
} from '../src/ai/preview-providers.js';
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
type PreviewPlace = { id: string; name: string; category: string; position: LonLat; source_url: string; can_reposition?: true };
type Preview = {
  city: string;
  transport_mode: string;
  version_id: string;
  version_token: string;
  expires_at: string;
  days: {
    day: number;
    area: string;
    geometry: GeoLine;
    stops: PreviewPlace[];
    suggestions: PreviewPlace[];
    graph_version: string;
  }[];
};
type Draft = {
  trip_id: string;
  publication_id: string | null;
  title: string;
  start_date: string | null;
  end_date: string | null;
  days: { day_id: string; route_id: string; position: number; local_date: string | null }[];
  visibility: string;
};
type Route = {
  route_revision_id: string;
  points: { point_id: string; name: string; position: LonLat; description: string }[];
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
const ferryInquiry = 'Автопутешествие Томск → Мельниково, на 1 день, только туда, без бюджета, без топлива';
const ferryDate = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
const ferryReturnDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
const ferryRequest = `Добавь тестовый паром на ${ferryDate}, легковой автомобиль без прицепа`;
const vehicleFerry = createTestVehicleFerry(Date.now, { outbound: ferryDate, return: ferryReturnDate });
const ferryCities = {
  Томск: { position: { lon: 84.95, lat: 56.48 }, sourceUrl: 'https://www.openstreetmap.org/node/9001' },
  Мельниково: { position: { lon: 84.085, lat: 56.56 }, sourceUrl: 'https://www.openstreetmap.org/node/9002' },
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
const otherCities = {
  Казань: {
    title: 'Три пеших дня по Казани',
    areas: [
      { name: 'Кремль', lon: 49.109, lat: 55.798 },
      { name: 'Старо-Татарская слобода', lon: 49.120, lat: 55.778 },
      { name: 'Казанка', lon: 49.116, lat: 55.815 },
    ],
  },
  Стамбул: {
    title: 'Три пеших дня по Стамбулу',
    areas: [
      { name: 'Султанахмет', lon: 28.975, lat: 41.007 },
      { name: 'Бейоглу', lon: 28.975, lat: 41.032 },
      { name: 'Кадыкёй', lon: 29.026, lat: 40.989 },
    ],
  },
} as const;
const placeTypes = ['cafe', 'coffee_shop', 'hotel'] as const;
const findSuggestions = vi.fn<NonNullable<AiPreviewProviders['findSuggestions']>>(async (search) => {
  if (search.city !== 'Казань' && search.city !== 'Стамбул') {
    return [];
  }
  const { areas } = otherCities[search.city];
  const areaIndex = areas.findIndex(area => area.name === search.area);
  const { lon, lat } = areas[areaIndex]!;
  const places = placeTypes.map((category, index) => ({
    id: randomUUID(),
    name: `${search.city}: ${search.area}, ${category}`,
    category,
    position: { lon: lon + (index + 1) * 0.0004, lat: lat + 0.001 },
    sourceUrl: `https://www.openstreetmap.org/node/${(search.city === 'Казань' ? 1000 : 2000) + areaIndex * 10 + index}`,
  }));
  return places.filter(place => search.placeTypes.includes(place.category) && !search.excludedSources.includes(place.sourceUrl));
});
const mail = new Map<string, string>();
let app: NestNodeApplication;
let origin: string;
let geoPool: pg.Pool;
let travelPool: pg.Pool;
let owner: Actor;
let visitor: Actor;
let graph = 1;
let landExitUnavailable = false;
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

function recalculate(body: object, session?: Actor) {
  return send('POST', '/ai/preview/recalculate', session, body);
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

async function tripIds(session = owner) {
  const { rows } = await travelPool.query<{ id: string }>('SELECT id FROM travel.trips WHERE owner_user_id = $1', [session.id]);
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
        if (landExitUnavailable && from.lon === ferryCities.Томск.position.lon && to.lon === ferryCities.Мельниково.position.lon) {
          return Response.json({ error_code: 442 }, { status: 400 });
        }
        const middle = { lon: (from.lon + to.lon) / 2, lat: (from.lat + to.lat) / 2 + 0.0001 };
        return Response.json({
          trip: {
            status: 0,
            summary: { time: from.lon < to.lon ? 80.4 : 40.2, admin_crossings: [] },
            legs: [{ shape: encodeShape([from, middle, to]) }],
          },
        });
      },
    },
  }, identity, travel);
  const preview = AiPreviewModule.configure(identity, geo, travel, {
    providers: {
      resolveRoadTripCity: async (name) => {
        const found = Object.entries(ferryCities).find(([city]) => city.toLowerCase() === name.toLowerCase());
        if (!found) {
          throw new BffProblem('AI_DESTINATION_NOT_FOUND');
        }
        return {
          ...found[1],
          id: randomUUID(),
          name: found[0],
          countryCode: 'RU',
          country: 'Россия',
          category: 'city',
          area: found[0],
        };
      },
      findCandidates: async (_interests, _signal, city) => {
        if (city !== 'Казань' && city !== 'Стамбул') {
          return candidates;
        }
        return otherCities[city].areas.flatMap(({ name: area, lon, lat }, index) =>
          [0, 1, 2].map(point => ({
            id: randomUUID(),
            name: `${city}: ${area}, остановка ${point + 1}`,
            category: 'museum',
            area,
            position: { lon: lon + point * 0.001, lat },
            sourceUrl: `https://www.openstreetmap.org/node/${(city === 'Казань' ? 1100 : 2100) + index * 10 + point}`,
          })),
        );
      },
      assignDays: async (found, _interests, _signal, city) => ({
        days: city === 'Казань' || city === 'Стамбул'
          ? otherCities[city].areas.map(({ name }, index) => ({
              day: index + 1,
              stop_ids: found.filter(place => place.area === name).map(place => place.id),
            }))
          : assignment,
      }),
      findSuggestions,
    },
    signingKey: Buffer.alloc(32, 7),
    routeIntervalMs: 0,
    vehicleFerry,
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
      expect(route.tracks).toHaveLength(expected.stops.length - 1);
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

  it('keeps the planned time at a named stop after importing the road trip', async () => {
    graph = 1;
    const start = { name: 'Старт', position: { lon: 84.95, lat: 56.48 }, sourceUrl: 'https://www.openstreetmap.org/node/8001' };
    const stop = {
      name: 'Музей',
      position: { lon: 84.96, lat: 56.48 },
      sourceUrl: 'https://www.openstreetmap.org/node/8002',
      visitMinutes: 240,
    };
    const signed = app.get(AiPreviewVersions).issue(visitor.id, {
      city: 'Томск',
      originCity: 'Старт',
      graphVersion: 'http-test-osm/1',
      days: [{ description: 'Посещение музея', stops: [start, stop], sections: [{
        geometry: [[84.95, 56.48], [84.96, 56.48]],
        distance_m: 615,
        duration_s: 120,
        transportMode: 'car',
      }] }],
    });
    const saved = await json<Confirmation>(await confirm(signed.version_token, visitor), 200);
    const draft = await json<Draft>(await send('GET', `/trips/${saved.trip_id}/draft`, visitor), 200);
    const route = await json<Route>(await send('GET', `/routes/${draft.days[0]!.route_id}`, visitor), 200);
    expect(route.points.map(point => point.description)).toEqual([start.sourceUrl, `${stop.sourceUrl}\nНа посещение — 240 мин.`]);
  });

  it('proposes an optional ferry, then imports the requested sailing between two separate road tracks as a dated private draft', async () => {
    graph = 1;
    const interpret = (text: string, contextToken?: string) => send('POST', '/ai/dialog/interpret', visitor, {
      messages: [{ role: 'user', text }],
      ...(contextToken ? { road_trip_token: contextToken } : {}),
    });
    const initialTrips = await tripIds(visitor);
    const choice = await json<{ context_token: string }>(await interpret(ferryInquiry), 200);
    expect(choice).toMatchObject({ action: 'road_trip', ferry_offer: { name: 'Тестовый паром через Томь' } });
    const selected = await json<{ context_token: string }>(await interpret(ferryRequest, choice.context_token), 200);
    expect(selected).toMatchObject({ action: 'road_trip', context: { ferry_requested: true } });
    landExitUnavailable = true;
    let preview: { version_token: string; days: { segments: { transport_mode: string; geometry: GeoLine; ferry?: object }[] }[] };
    try {
      preview = await json(await send('POST', '/ai/preview/road-trip', visitor, { road_trip_token: selected.context_token }), 200);
    }
    finally {
      landExitUnavailable = false;
    }
    const day = preview.days[0]!;
    expect(day).toMatchObject({ local_date: ferryDate, ferry_duration_s: 1200 });
    expect(day.segments.map(segment => segment.transport_mode)).toEqual(['car', 'ferry', 'car']);
    expect(day.segments[0]!.geometry.at(-1)).toEqual(day.segments[1]!.geometry[0]);
    expect(day.segments[2]!.geometry[0]).toEqual(day.segments[1]!.geometry.at(-1));
    expect(day.segments[1]!.ferry).toMatchObject({ service_date: ferryDate, timezone: 'Asia/Tomsk' });
    expect(day.segments[1]!.ferry).not.toHaveProperty('proof_id');
    expect(await tripIds(visitor)).toEqual(initialTrips);
    expect(await json(await confirm(preview.version_token, owner), 404)).toMatchObject({ code: 'NOT_FOUND' });

    const revisionsBefore = await geoRevisions();
    const recheck = vi.spyOn(vehicleFerry, 'recheck').mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    try {
      expect(await json(await confirm(preview.version_token, visitor), 409)).toMatchObject({ code: 'AI_PREVIEW_STALE' });
      expect(recheck).toHaveBeenCalledTimes(2);
      expect(await tripIds(visitor)).toEqual(initialTrips);
      expect(await geoRevisions()).toHaveLength(revisionsBefore.length + 1);
    }
    finally {
      recheck.mockRestore();
    }

    const confirmations = await Promise.all([confirm(preview.version_token, visitor), confirm(preview.version_token, visitor)]);
    const [saved, repeated] = await Promise.all(confirmations.map(response => json<Confirmation>(response, 200)));
    expect(repeated).toEqual(saved);
    const trip = await json<Draft>(await send('GET', `/trips/${saved!.trip_id}/draft`, visitor), 200);
    expect(trip).toMatchObject({
      visibility: 'private',
      publication_id: null,
      start_date: ferryDate,
      end_date: ferryDate,
    });
    expect(trip.days.map(({ local_date }) => local_date)).toEqual([ferryDate]);

    const routePath = `/routes/${trip.days[0]!.route_id}`;
    const route = await json<Route>(await send('GET', routePath, visitor), 200);
    expect(route.tracks.map(track => track.transport_mode)).toEqual(['car', 'ferry', 'car']);
    expect(route.tracks.map(track => track.geometry.coordinates)).toEqual(day.segments.map(segment => segment.geometry));
    expect(route.tracks[1]).toMatchObject({
      status: 'ready',
      build_mode: 'verified',
      ferry: { service_date: ferryDate, timezone: 'Asia/Tomsk' },
    });
    expect(route.tracks[1]).not.toHaveProperty('ferry.proof_id');
    expect(await json(await send('GET', routePath, owner), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await geoRevisions()).toHaveLength(revisionsBefore.length + 1);
  }, 30_000);

  it.each([
    { city: 'Казань', selectedCategory: 'coffee_shop' },
    { city: 'Стамбул', selectedCategory: 'hotel' },
  ] as const)('AT-12/48/61 recalculates and imports a private three-day walking draft in $city', async ({ city, selectedCategory }) => {
    const config = otherCities[city];
    graph = 1;
    findSuggestions.mockClear();
    const input = { ...previewInput, city, place_types: placeTypes };
    const initialTrips = await tripIds(visitor);
    const initialRevisions = await geoRevisions();
    expect(await json(await send('POST', '/ai/preview', visitor, { ...input, city: 'Другой город' }), 422))
      .toMatchObject({ code: 'AI_DESTINATION_NOT_FOUND' });
    expect(await json(await send('POST', '/ai/preview', visitor, { ...input, place_types: ['cafe', 'cafe'] }), 400))
      .toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await json(await send('POST', '/ai/preview', visitor, { ...input, publish: true }), 400))
      .toMatchObject({ code: 'INVALID_REQUEST' });
    const initial = await json<Preview>(await send('POST', '/ai/preview', visitor, input), 200);
    expect(initial).toMatchObject({ city, transport_mode: 'foot' });
    expect(initial.days.map(day => day.day)).toEqual([1, 2, 3]);
    expect(findSuggestions).toHaveBeenCalledTimes(3);
    for (const [index, day] of initial.days.entries()) {
      expect(day.stops).toHaveLength(index ? 4 : 3);
      if (index) {
        expect(day.stops[0]).toEqual(initial.days[index - 1]!.stops.at(-1));
        expect(day.geometry[0]).toEqual(initial.days[index - 1]!.geometry.at(-1));
      }
      expect(day.graph_version).toBe('http-test-osm/1');
      expect(day.suggestions.map(place => place.category).sort()).toEqual([...placeTypes].sort());
      expect(day.suggestions.every(place => place.source_url.startsWith('https://www.openstreetmap.org/node/'))).toBe(true);
      expect(findSuggestions).toHaveBeenCalledWith(
        expect.objectContaining({
          city,
          area: config.areas[index]!.name,
          geometry: day.geometry.slice(index ? 2 : 0),
          placeTypes,
        }),
        expect.any(AbortSignal),
      );
    }

    const originalDay = initial.days[1]!;
    const selected = originalDay.suggestions.find(place => place.category === selectedCategory)!;
    const request = {
      version_token: initial.version_token,
      day: originalDay.day,
      place_id: selected.id,
      ...(city === 'Стамбул' ? { after_stop_id: originalDay.stops[0]!.id } : {}),
    };
    expect(await json(await recalculate(request), 401)).toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await json(await recalculate(request, { ...visitor, csrf: owner.csrf }), 403))
      .toMatchObject({ code: 'CSRF_REJECTED' });
    expect(await json(await recalculate(request, owner), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await recalculate({ ...request, day: 0 }, visitor), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await json(await recalculate({ ...request, position: selected.position }, visitor), 400))
      .toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await json(await recalculate({ ...request, day: 1 }, visitor), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await recalculate({ ...request, place_id: randomUUID() }, visitor), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await recalculate({ ...request, after_stop_id: initial.days[0]!.stops[0]!.id }, visitor), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
    graph = 2;
    expect(await json(await recalculate(request, visitor), 409)).toMatchObject({ code: 'AI_PREVIEW_STALE' });
    graph = 1;
    const updated = await json<Preview>(await recalculate(request, visitor), 200);
    expect(updated.version_id).not.toBe(initial.version_id);
    expect(updated.version_token).not.toBe(initial.version_token);
    expect(updated).toMatchObject({ city, transport_mode: 'foot' });
    expect(updated.days[0]).toEqual(initial.days[0]);
    expect(updated.days[2]!.stops.slice(1)).toEqual(initial.days[2]!.stops.slice(1));
    const updatedDay = updated.days[1]!;
    expect(updatedDay.stops).toHaveLength(5);
    expect(updatedDay.stops).toContainEqual({ ...selected, can_reposition: true });
    expect(updatedDay.stops).toEqual(expect.arrayContaining(originalDay.stops));
    expect(updatedDay.geometry).not.toEqual(originalDay.geometry);
    expect(updatedDay.suggestions.map(place => place.source_url)).not.toContain(selected.source_url);
    expect(await json(await recalculate({
      version_token: updated.version_token,
      day: originalDay.day,
      place_id: selected.id,
    }, visitor), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
    let reviewed = updated;
    if (city === 'Стамбул') {
      const priorIds = originalDay.stops.map(stop => stop.id);
      expect(updatedDay.stops.map(stop => stop.id)).toEqual([priorIds[0], selected.id, ...priorIds.slice(1)]);
      for (const [index, place] of updatedDay.suggestions.entries()) {
        const change = { ...request, version_token: reviewed.version_token, place_id: place.id };
        reviewed = await json<Preview>(await recalculate(change, visitor), 200);
        expect(reviewed.days[1]?.stops).toHaveLength(6 + index);
        expect(reviewed.days[1]?.stops).toContainEqual({ ...place, can_reposition: true });
      }
      const orderedBeforeMove = reviewed.days[1]!.stops.filter(stop => stop.id !== selected.id).map(stop => stop.id);
      reviewed = await json<Preview>(await recalculate({
        ...request,
        version_token: reviewed.version_token,
        after_stop_id: priorIds.at(-1)!,
      }, visitor), 200);
      expect(reviewed.days[1]!.stops.map(stop => stop.id)).toEqual([...orderedBeforeMove, selected.id]);
      expect(reviewed.days[1]?.suggestions).toEqual([]);
      expect(reviewed.days[0]).toEqual(initial.days[0]);
      expect(reviewed.days[2]!.stops[0]).toEqual(selected);
      expect(reviewed.days[2]!.stops.slice(1)).toEqual(initial.days[2]!.stops.slice(1));
      expect(reviewed.days[2]!.geometry[0]).toEqual(reviewed.days[1]!.geometry.at(-1));
      expect(reviewed.days[2]!.geometry.slice(2)).toEqual(initial.days[2]!.geometry.slice(2));
    }
    expect(await tripIds(visitor)).toEqual(initialTrips);
    expect(await geoRevisions()).toEqual(initialRevisions);

    const responses = await Promise.all([
      confirm(reviewed.version_token, visitor),
      confirm(reviewed.version_token, visitor),
    ]);
    const [first, repeated] = await Promise.all(responses.map(response => json<Confirmation>(response, 200)));
    expect(repeated).toEqual(first);
    expect(first?.version_id).toBe(reviewed.version_id);
    const tripId = first!.trip_id;
    expect(new Set(await tripIds(visitor))).toEqual(new Set([...initialTrips, tripId]));
    const draft = await json<Draft>(await send('GET', `/trips/${tripId}/draft`, visitor), 200);
    expect(draft).toMatchObject({
      trip_id: tripId,
      publication_id: null,
      visibility: 'private',
      title: config.title,
    });
    expect(draft.days.map(day => day.position)).toEqual([1, 2, 3]);
    expect(await json(await send('GET', `/trips/${tripId}/draft`, owner), 404)).toMatchObject({ code: 'NOT_FOUND' });

    for (const [index, day] of draft.days.entries()) {
      const expected = reviewed.days[index]!;
      const route = await json<Route>(await send('GET', `/routes/${day.route_id}`, visitor), 200);
      expect(route.points.map(point => point.name)).toEqual(expected.stops.map(stop => stop.name));
      for (const [pointIndex, stop] of expected.stops.entries()) {
        expect(route.points[pointIndex]?.position.lon).toBeCloseTo(stop.position.lon, 6);
        expect(route.points[pointIndex]?.position.lat).toBeCloseTo(stop.position.lat, 6);
        expect(route.points[pointIndex]?.description).toContain(stop.source_url);
      }
      expect(route.tracks).toHaveLength(expected.stops.length - 1);
      for (const track of route.tracks) {
        expect(track).toMatchObject({ build_mode: 'automatic', transport_mode: 'foot', status: 'ready' });
      }
      expect(route.tracks.flatMap((track, i) => track.geometry.coordinates.slice(i ? 1 : 0))).toEqual(expected.geometry);
    }
    expect((await geoRevisions()).filter(row => !initialRevisions.some(previous => previous.revision_id === row.revision_id)))
      .toHaveLength(3);
  }, 30_000);

  it('AT-12 preserves three walking days when one day of recommendation search fails', async () => {
    graph = 1;
    findSuggestions.mockClear();
    findSuggestions.mockRejectedValueOnce(new BffProblem('DEPENDENCY_UNAVAILABLE'));
    const previousTrips = await tripIds(visitor);
    const previousRevisions = await geoRevisions();
    const response = await send('POST', '/ai/preview', visitor, { ...previewInput, city: 'Казань', place_types: ['hotel'] });
    const plan = await json<Preview>(response, 200);
    expect(plan.days.map(day => day.stops.length)).toEqual([3, 4, 4]);
    expect(plan.days.map(day => day.suggestions.map(place => place.category))).toEqual([[], ['hotel'], ['hotel']]);
    expect(await tripIds(visitor)).toEqual(previousTrips);
    expect(await geoRevisions()).toEqual(previousRevisions);
  });

  it.each([1, 2])('imports a signed %i-day cycling draft and preserves its route revisions on retry', async (dayCount) => {
    graph = 1;
    const stops = Array.from({ length: dayCount + 1 }, (_, index) => ({
      id: randomUUID(),
      name: `Остановка ${index + 1}`,
      position: { lon: 84.95 + index * 0.001, lat: 56.48 },
      sourceUrl: `https://www.openstreetmap.org/node/${7000 + index}`,
    }));
    const days = stops.slice(1).map((stop, index) => {
      const start = stops[index]!;
      const geometry: GeoLine = [[start.position.lon, start.position.lat], [stop.position.lon, stop.position.lat]];
      return {
        description: `Веломаршрут ${index + 1}`,
        stops: [start, stop],
        sections: [{
          geometry,
          distance_m: 60,
          duration_s: 30,
          transportMode: 'bicycle' as const,
        }],
      };
    });
    const before = await geoRevisions();
    const signed = app.get(AiPreviewVersions).issue(visitor.id, {
      city: 'Томск',
      linkedDays: true,
      transportMode: 'bicycle',
      graphVersion: 'http-test-osm/1',
      days,
    });
    const responses = await Promise.all([confirm(signed.version_token, visitor), confirm(signed.version_token, visitor)]);
    const [saved, repeated] = await Promise.all(responses.map(response => json<Confirmation>(response, 200)));
    expect(repeated).toEqual(saved);
    expect(saved?.version_id).toBe(signed.version_id);
    const draft = await json<Draft>(await send('GET', `/trips/${saved!.trip_id}/draft`, visitor), 200);
    expect(draft.days.map(day => day.position)).toEqual(days.map((_, index) => index + 1));
    const routes = await Promise.all(draft.days.map(day => send('GET', `/routes/${day.route_id}`, visitor).then(response => json<Route>(response, 200))));
    expect(routes.map(route => route.tracks.map(track => track.transport_mode))).toEqual(days.map(() => ['bicycle']));
    expect(routes.map(route => route.tracks[0]?.geometry.coordinates)).toEqual(days.map(day => day.sections[0]?.geometry));
    expect((await geoRevisions()).filter(row => !before.some(previous => previous.revision_id === row.revision_id))).toHaveLength(dayCount);
  });

  it('imports all four signed days with repeated hotel visits and preserves each track mode on retry', async () => {
    graph = 1;
    const stops = Array.from({ length: 8 }, (_, index) => ({
      id: randomUUID(),
      name: index === 1 ? 'Отель в дороге' : `Остановка ${index + 1}`,
      position: { lon: 84.95 + index * 0.001, lat: 56.48 },
      sourceUrl: `https://www.openstreetmap.org/node/${6000 + index}`,
    }));
    const hotel = { ...stops[2]!, name: 'Отель в городе' };
    const firstReturn = { ...hotel, id: randomUUID() };
    const secondReturn = { ...hotel, id: randomUUID() };
    const stopsByDay = [
      [stops[0]!, stops[1]!],
      [stops[1]!, hotel, stops[3]!, firstReturn],
      [firstReturn, stops[4]!, secondReturn],
      [secondReturn, stops[5]!, stops[6]!],
    ];
    const days = stopsByDay.map((points, index) => {
      const sections = points.slice(1).map((stop, step) => ({
        geometry: [[points[step]!.position.lon, points[step]!.position.lat], [stop.position.lon, stop.position.lat]] as GeoLine,
        distance_m: 60,
        duration_s: 80,
        ...(index === 0 || (index === 1 && step === 0) ? { transportMode: 'car' as const } : {}),
      }));
      return { description: `День ${index + 1}`, stops: points, sections };
    });
    const initialTrips = await tripIds(visitor);
    const signed = app.get(AiPreviewVersions).issue(visitor.id, {
      city: 'Кемерово',
      originCity: 'Томск',
      linkedDays: true,
      graphVersion: 'http-test-osm/1',
      days,
    });
    const saved = await json<Confirmation>(await confirm(signed.version_token, visitor), 200);
    expect(await json<Confirmation>(await confirm(signed.version_token, visitor), 200)).toEqual(saved);
    expect(await tripIds(visitor)).toHaveLength(initialTrips.length + 1);
    const draft = await json<Draft>(await send('GET', `/trips/${saved.trip_id}/draft`, visitor), 200);
    expect(draft.title).toBe('Томск → Кемерово');
    const routes = await Promise.all(draft.days.map(day => send('GET', `/routes/${day.route_id}`, visitor).then(response => json<Route>(response, 200))));
    expect(routes.map(route => route.tracks.map(track => track.transport_mode))).toEqual([['car'], ['car', 'foot', 'foot'], ['foot', 'foot'], ['foot', 'foot']]);
    expect(routes.map(route => route.points.map(point => point.name))).toEqual(days.map(day => day.stops.map(stop => stop.name)));
  });
});
