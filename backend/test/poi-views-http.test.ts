import { randomUUID } from 'node:crypto';
import process from 'node:process';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { PoiViews } from '../src/social/poi-views.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import {
  actor,
  categoryId,
  identityPool,
  json,
  moderator,
  owner,
  problem,
  send,
  server,
  start,
  unavailable,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
  Server,
} from './geo-http-fixture.js';

type Publication = { poi_id: string; workflow_revision_id: string };
type ViewCount = { poi_id: string; views: number | null };

const viewContractPath = '/pois/{poiId}/views';
const countsPath = '/me/poi-view-counts';
const viewPath = (poiId: string) => `/pois/${poiId}/views`;
const countsQuery = (ids: string[]) => `${countsPath}?poi_ids=${ids.join(',')}`;
const publicationPath = (poiId: string) => `/pois/${poiId}/publication`;

function assertPrivateHeaders(response: Response) {
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')?.split(',').map(value => value.trim().toLowerCase())).toContain('cookie');
}

async function record(poiId: string, reader: Actor, instance?: Server) {
  const response = await send('POST', viewPath(poiId), reader, undefined, { key: false, server: instance });
  assertPrivateHeaders(response);
  expect(response.status, await response.clone().text()).toBe(204);
  expect(await response.text()).toBe('');
}

async function counts(ids: string[]) {
  const response = await send('GET', countsQuery(ids), owner);
  assertPrivateHeaders(response);
  return json<{ items: ViewCount[] }>(response, 200);
}

function viewProblem(response: Response, status: number, code: string) {
  assertPrivateHeaders(response);
  return problem(response, 'POST', viewContractPath, status, code);
}

function countsProblem(response: Response, status: number, code: string) {
  assertPrivateHeaders(response);
  return problem(response, 'GET', countsPath, status, code);
}

async function newDraft(name: string, lon: number, author = owner) {
  const details = {
    name,
    category_id: categoryId,
    position: { lon, lat: 54.2 },
  };
  const source = await json<Poi>(await send('POST', '/pois', author, { ...details, visibility: 'private' }), 201);
  return json<Publication>(await send('PUT', publicationPath(source.poi_id), author, {
    ...details,
    description: null,
    workflow_revision_id: null,
  }), 200);
}

async function transition(place: Publication, action: 'submit' | 'decide' | 'withdraw') {
  const response = await send('POST', `${publicationPath(place.poi_id)}/${action}`, action === 'decide' ? moderator : owner, {
    workflow_revision_id: place.workflow_revision_id,
    ...(action === 'decide' ? { decision: 'approved' } : {}),
  });
  return json<Publication>(response, 200);
}

async function approve(place: Publication) {
  return transition(await transition(place, 'submit'), 'decide');
}

async function anotherSession(viewer: Actor, replica: Server): Promise<Actor> {
  const { rows: [account] } = await identityPool.query<{ email_normalized: string }>(
    'SELECT email_normalized FROM identity.users WHERE id = $1',
    [viewer.id],
  );
  const response = await send('POST', '/auth/login', undefined, {
    email: account!.email_normalized,
    password: 'geo-pilot-verification-password',
  }, { server: replica });
  const profile = await json<{ id: string; csrf_token: string }>(response, 200);
  const cookie = response.headers.getSetCookie().find(value => value.startsWith('tropio_session='))?.split(';')[0];
  expect(profile.id).toBe(viewer.id);
  expect(cookie).toBeTruthy();
  expect(cookie).not.toBe(viewer.cookie);
  return { id: profile.id, csrf: profile.csrf_token, cookie: cookie! };
}

it('keeps owner statistics private and checks the session, CSRF, UUID and dependencies', async () => {
  const { poi_id: draftId } = await newDraft('Лавочка за воротами', 73.1);
  const { poi_id: publicId } = await approve(await newDraft('Вид на долину', 73.2));
  const { poi_id: foreignId } = await newDraft('Чужая тропа', 73.3, visitor);
  const missing = randomUUID();
  const request = viewPath(publicId);
  const options = { key: false } as const;

  await viewProblem(await send('POST', request, undefined, undefined, options), 401, 'SESSION_REQUIRED');
  await viewProblem(await send('POST', request, visitor, undefined, { ...options, csrf: '' }), 403, 'CSRF_REJECTED');
  await viewProblem(await send('POST', request, visitor, undefined, { ...options, origin: 'https://other.example.test' }),
    403, 'CSRF_REJECTED');
  await viewProblem(await send('POST', request, visitor, {}, options), 400, 'INVALID_REQUEST');
  await viewProblem(await send('POST', `${request}?day=2040-01-01`, visitor, undefined, options), 400, 'INVALID_REQUEST');
  await viewProblem(await send('POST', viewPath('not-a-uuid'), visitor, undefined, options), 400, 'INVALID_REQUEST');
  for (const poiId of [draftId, foreignId, missing]) {
    await viewProblem(await send('POST', viewPath(poiId), owner, undefined, options), 404, 'NOT_FOUND');
  }
  await viewProblem(await send('POST', request, visitor, undefined, { ...options, server: unavailable }),
    503, 'DEPENDENCY_UNAVAILABLE');
  await record(publicId, owner);

  const expected = { items: [{ poi_id: draftId, views: null }, { poi_id: publicId, views: 0 }] };
  expect(await counts([draftId, publicId])).toEqual(expected);
  expect(await counts([publicId, draftId])).toEqual({ items: expected.items.toReversed() });
  await countsProblem(await send('GET', countsQuery([publicId])), 401, 'SESSION_REQUIRED');
  await countsProblem(await send('GET', countsQuery([publicId]), visitor), 404, 'NOT_FOUND');
  for (const poiId of [foreignId, missing]) {
    await countsProblem(await send('GET', countsQuery([publicId, poiId]), owner), 404, 'NOT_FOUND');
  }
  const maxBatch = [publicId, ...Array.from({ length: 49 }, () => randomUUID())];
  await countsProblem(await send('GET', countsQuery(maxBatch), owner), 404, 'NOT_FOUND');
  for (const path of [countsPath, countsQuery([]), countsQuery(['bad']), countsQuery([publicId, publicId.toUpperCase()]),
    countsQuery([...maxBatch, randomUUID()]), `${countsQuery([publicId])}&poi_ids=${draftId}`,
    `${countsQuery([publicId])}&other=1`]) {
    await countsProblem(await send('GET', path, owner), 400, 'INVALID_REQUEST');
  }
  await countsProblem(await send('GET', countsQuery([publicId]), owner, undefined, { server: unavailable }),
    503, 'DEPENDENCY_UNAVAILABLE');
});

it('counts two accounts once across parallel sessions and preserves the original place across reapproval', async () => {
  const published = await approve(await newDraft('Поворот к роднику', 73.4));
  const poiId = published.poi_id;
  const replica = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL!, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
    process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!);
  const sameViewer = await anotherSession(visitor, replica);
  const otherViewer = await actor();
  await Promise.all([
    record(poiId, visitor),
    record(poiId, sameViewer, replica),
    record(poiId, sameViewer),
    record(poiId, otherViewer, replica),
  ]);
  expect(await counts([poiId])).toEqual({ items: [{ poi_id: poiId, views: 2 }] });

  const withdrawn = await transition(published, 'withdraw');
  const newViewer = await actor();
  await viewProblem(await send('POST', viewPath(poiId), newViewer, undefined, { key: false }), 404, 'NOT_FOUND');
  expect(await counts([poiId])).toEqual({ items: [{ poi_id: poiId, views: 2 }] });
  const reapproved = await approve(withdrawn);
  expect(reapproved.poi_id).toBe(poiId);
  await Promise.all([record(poiId, newViewer), record(poiId, sameViewer, replica)]);
  expect(await counts([poiId])).toEqual({ items: [{ poi_id: poiId, views: 3 }] });
  expect(await json<Poi>(await send('GET', `/pois/${poiId}`), 200)).not.toHaveProperty('views');

  await transition(reapproved, 'withdraw');
  const source = await json<Poi>(await send('GET', `/pois/${poiId}`, owner), 200);
  const removed = await send('DELETE', `/pois/${poiId}`, owner, { poi_revision_id: source.poi_revision_id });
  expect(removed.status, await removed.clone().text()).toBe(204);
  const { poi_id: anotherPlace } = await newDraft('Скамейка у тропы', 73.5);
  await countsProblem(await send('GET', countsQuery([anotherPlace, poiId]), owner), 404, 'NOT_FOUND');
  await viewProblem(await send('POST', viewPath(poiId), newViewer, undefined, { key: false }), 404, 'NOT_FOUND');
});

it('rolls back both changes if the viewer signs out before confirmation', async () => {
  const { poi_id: poiId } = await approve(await newDraft('Поляна у дороги', 73.55));
  const views = server.app.get(PoiViews);
  const recordView = views.record.bind(views);
  const viewer = await actor();
  const nextSession = await anotherSession(viewer, server);
  const interception = vi.spyOn(views, 'record').mockImplementationOnce((command, id) => recordView({
    ...command,
    confirmSession: async () => {
      const signedOut = await send('POST', '/auth/logout', viewer);
      expect(signedOut.status).toBe(204);
      await command.confirmSession();
    },
  }, id));
  try {
    await viewProblem(await send('POST', viewPath(poiId), viewer, undefined, { key: false }), 401, 'SESSION_REQUIRED');
  }
  finally {
    interception.mockRestore();
  }
  expect(await counts([poiId])).toEqual({ items: [{ poi_id: poiId, views: 0 }] });
  await record(poiId, nextSession);
  expect(await counts([poiId])).toEqual({ items: [{ poi_id: poiId, views: 1 }] });
});

it('keeps a confirmed duplicate and its primary under their own public card UUIDs', async () => {
  const [duplicate, primary] = await Promise.all([
    newDraft('Старое описание переправы', 73.7).then(approve),
    newDraft('Основное описание переправы', 73.8).then(approve),
  ]);
  const ids = [duplicate.poi_id, primary.poi_id];
  await json(await send('POST', '/poi-duplicate-reports', visitor, {
    poi_ids: ids,
    reason: 'Обе карточки описывают одну переправу',
  }), 201);
  const { items: [pending] } = await json<{ items: { case_id: string }[] }>(
    await send('GET', '/poi-duplicate-cases?state=pending', moderator),
    200,
  );
  const casePath = `/poi-duplicate-cases/${pending!.case_id}`;
  const details = await json<{ case_revision_id: string; pois: Pick<Poi, 'poi_id' | 'poi_revision_id'>[] }>(
    await send('GET', casePath, moderator), 200,
  );
  await json(await send('POST', `${casePath}/decisions`, moderator, {
    action: 'confirm',
    case_revision_id: details.case_revision_id,
    reason: 'Проверены обе карточки переправы',
    primary_poi_id: primary.poi_id,
    poi_revisions: details.pois.map(({ poi_id, poi_revision_id }) => ({ poi_id, poi_revision_id })),
  }), 201);
  const oldCard = await json<Poi>(await send('GET', `/pois/${duplicate.poi_id}`), 200);
  expect(oldCard).toMatchObject({ poi_id: duplicate.poi_id, primary_poi_id: primary.poi_id });
  await record(duplicate.poi_id, visitor);
  expect(await counts(ids)).toEqual({ items: [{ poi_id: duplicate.poi_id, views: 1 }, { poi_id: primary.poi_id, views: 0 }] });
  await record(primary.poi_id, visitor);
  expect(await counts(ids)).toEqual({ items: [{ poi_id: duplicate.poi_id, views: 1 }, { poi_id: primary.poi_id, views: 1 }] });
});

it('counts a new UTC day and prunes old daily keys without changing the owner total', async () => {
  const { poi_id: poiId } = await approve(await newDraft('Отметка на холме', 73.6));
  const database = server.app.get(SocialDatabase);
  await database.transaction(async (client) => {
    await client.query(
      `INSERT INTO social.poi_view_days (view_day, poi_id, viewer_key)
       SELECT view_day, $1::uuid, sha256(convert_to(
         salt::text || ':' || $1::uuid::text || ':' || (view_day - DATE '1970-01-01')::text || ':' || $2::uuid::text, 'UTF8'
       ))
       FROM social.poi_view_key_settings
       CROSS JOIN LATERAL (
         SELECT (statement_timestamp() AT TIME ZONE 'UTC')::date - day_offset AS view_day
         FROM generate_series(1, 2) AS days(day_offset)
       ) AS past`,
      [poiId, visitor.id],
    );
    await client.query('INSERT INTO social.poi_view_totals (poi_id, views) VALUES ($1, 2)', [poiId]);
  });

  await record(poiId, visitor);
  await record(poiId, visitor);
  expect(await counts([poiId])).toEqual({ items: [{ poi_id: poiId, views: 3 }] });
  await server.app.get(PoiViews).prune();
  const offsets = await database.transaction(async (client) => {
    const { rows } = await client.query<{ day_offset: number }>(
      `SELECT (statement_timestamp() AT TIME ZONE 'UTC')::date - view_day AS day_offset
       FROM social.poi_view_days WHERE poi_id = $1 ORDER BY day_offset`,
      [poiId],
    );
    return rows.map(({ day_offset }) => day_offset);
  });
  expect(offsets).toEqual([0, 1]);
  expect(await counts([poiId])).toEqual({ items: [{ poi_id: poiId, views: 3 }] });
});

it('keeps the Social database role away from account rows and restricts view storage changes', async () => {
  const database = server.app.get(SocialDatabase);
  const privileges = await database.transaction(async (client) => {
    const { rows: [result] } = await client.query(
      `SELECT has_schema_privilege('identity', 'USAGE') AS access_identity,
              has_table_privilege((
                SELECT c.oid FROM pg_catalog.pg_class c
                JOIN pg_catalog.pg_namespace n ON (n.oid = c.relnamespace)
                WHERE n.nspname = 'identity' AND c.relname = 'users'
              ), 'SELECT') AS read_accounts,
              has_any_column_privilege('social.poi_view_days', 'UPDATE') AS update_daily_keys,
              has_table_privilege('social.poi_view_totals', 'DELETE') AS delete_totals,
              has_column_privilege('social.poi_view_totals', 'views', 'UPDATE') AS update_total_views,
              has_any_column_privilege('social.poi_view_key_settings', 'UPDATE') AS update_key_settings`,
    );
    return result;
  });
  expect(privileges).toEqual({
    access_identity: false,
    read_accounts: false,
    update_daily_keys: false,
    delete_totals: false,
    update_total_views: true,
    update_key_settings: false,
  });
});
