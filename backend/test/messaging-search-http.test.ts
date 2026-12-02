import { randomUUID } from 'node:crypto';
import process from 'node:process';
import type { NestNodeApplication } from '@nestjs/platform-node';
import type { PoolClient } from 'pg';
import {
  afterAll,
  beforeAll,
  expect,
  it,
  vi,
} from 'vitest';
import { createApplication } from '../src/create-application.js';
import type { IdentityMail } from '../src/identity/identity.config.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { Conversations } from '../src/messaging/conversations.js';
import { MessagingDatabase } from '../src/messaging/messaging-database.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import { TripChatAccess } from '../src/travel/trip-chat-access.js';
import { recordLifecycle } from '../src/travel/trip-lifecycle.js';
import { TravelDatabase } from '../src/travel/travel-database.js';

let app: NestNodeApplication | undefined;
let conversations: Conversations;
let identity: IdentityService;
let messaging: MessagingDatabase;
let travel: TravelDatabase;
let social: SocialDatabase;
let tripAccess: TripChatAccess;
let origin: string;

const browserOrigin = 'http://127.0.0.1:3000';
const password = 'Test-password-535!';
const mail: IdentityMail[] = [];

type Actor = { id: string; csrf: string; cookie: string };
type Message = { id: string; sender_id: string; text: string; created_at: string; position: string; client_message_id: string };

function request(method: string, path: string, actor?: Actor, body?: object | string, overrides: Record<string, string> = {}) {
  const headers = new Headers();
  if (actor) {
    headers.set('cookie', actor.cookie);
    headers.set('x-csrf-token', actor.csrf);
  }
  if (method !== 'GET') {
    headers.set('origin', browserOrigin);
  }
  if (body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  for (const [name, value] of Object.entries(overrides)) {
    headers.set(name, value);
  }
  return fetch(origin + '/api/v1' + path, { method, headers, body: typeof body === 'string' ? body : body && JSON.stringify(body) });
}

async function privateJson<T>(response: Response, status: number) {
  expect(response.status, await response.clone().text()).toBe(status);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Cookie');
  return response.json() as Promise<T>;
}

function sessionCookie(response: Response, name: string) {
  return response.headers.getSetCookie().find(value => value.startsWith(name + '='))!.split(';')[0]!;
}

async function actor(): Promise<Actor> {
  const email = 'messaging-' + randomUUID() + '@example.test';
  const registration = await request('POST', '/auth/register', undefined, { email, password, accepted_terms: true });
  expect(registration.status).toBe(202);
  const verified = await request('POST', '/auth/verify-email', undefined, { token: mail.find(item => item.email === email)?.token }, {
    cookie: sessionCookie(registration, 'tropio_registration'),
  });
  expect(verified.status).toBe(204);
  const login = await request('POST', '/auth/login', undefined, { email, password });
  expect(login.status).toBe(200);
  const profile = await login.json() as { id: string; csrf_token: string };
  return { id: profile.id, csrf: profile.csrf_token, cookie: sessionCookie(login, 'tropio_session') };
}

function testDatabase(service: string) {
  const url = process.env[`TROPIO_${service}_TEST_DATABASE_URL`];
  if (!url) {
    throw new Error(`Messaging tests require a migrated ${service} test database URL`);
  }
  return url;
}

function friend(first: string, second: string) {
  return social.transaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO social.friendships (first_user_id, second_user_id)
       VALUES (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid)) RETURNING id`,
      [first, second],
    );
    return rows[0]!.id;
  });
}

async function publishTripVersion(
  client: PoolClient,
  trip: { id: string; trip_revision_id: string },
  organizer: string,
  version: number,
  title: string,
  coverId: string | null,
) {
  const operation = await client.query<{ id: string }>(
    `INSERT INTO travel.route_operations (trip_id, initiator_user_id, kind, status, expected_trip_revision_id,
       idempotency_key, request_fingerprint, created_at, manifest_sealed_at, finished_at, deadline_at, result_trip_revision_id)
     VALUES ($1, $2, 'publish', 'succeeded', $3, gen_random_uuid(), 'fixture', statement_timestamp(),
       statement_timestamp(), statement_timestamp(), statement_timestamp() + interval '1 minute', $3)
     RETURNING id`,
    [trip.id, organizer, trip.trip_revision_id],
  );
  const publication = await client.query<{ publication_id: string }>(
    `INSERT INTO travel.trip_versions (trip_id, trip_version, operation_id, snapshot, cover_id)
     VALUES ($1, $2, $3, jsonb_build_object('title', $4::text), $5) RETURNING publication_id`,
    [trip.id, version, operation.rows[0]!.id, title, coverId],
  );
  return publication.rows[0]!.publication_id;
}

function publishedTrip(organizer: string, participant?: string, title = 'Опубликованный выезд') {
  return travel.transaction(async (client) => {
    const { rows } = await client.query<{ id: string; trip_revision_id: string }>(
      `INSERT INTO travel.trips (owner_user_id, created_by_user_id, title, visibility)
       VALUES ($1, $1, 'Messaging fixture', 'public') RETURNING id, trip_revision_id`,
      [organizer],
    );
    const trip = rows[0]!;
    const publicationId = await publishTripVersion(client, trip, organizer, 1, title, null);
    await client.query('UPDATE travel.trips SET publication_id = $2 WHERE id = $1', [trip.id, publicationId]);
    await client.query('INSERT INTO travel.trip_catalog_entries (trip_id, publication_id, search_text) VALUES ($1, $2, $3)', [trip.id, publicationId, title]);
    if (participant) {
      await client.query('INSERT INTO travel.trip_participants (trip_id, user_id) VALUES ($1, $2)', [trip.id, participant]);
    }
    return trip;
  });
}

function revokeParticipation(tripId: string, participant: string) {
  return travel.transaction(client => client.query(
    'UPDATE travel.trip_participants SET status = \'removed\' WHERE trip_id = $1 AND user_id = $2',
    [tripId, participant],
  ));
}

function addParticipant(tripId: string, userId: string) {
  return travel.transaction(async (client) => {
    const { rows: [participant] } = await client.query<{ id: string }>(
      'INSERT INTO travel.trip_participants (trip_id, user_id) VALUES ($1, $2) RETURNING id',
      [tripId, userId],
    );
    return participant!.id;
  });
}

beforeAll(async () => {
  app = await createApplication({ logger: false }, {
    databaseUrl: testDatabase('IDENTITY'),
    browserOrigin,
    secureCookies: false,
    mailer: { send: async (message) => {
      mail.push(message);
    } },
  }, {
    databaseUrl: testDatabase('TRAVEL'),
    publicationWorker: false,
    tripLifecycleWorker: false,
  }, { databaseUrl: testDatabase('GEO') }, testDatabase('SOCIAL'), { worker: false }, {
    databaseUrl: testDatabase('MESSAGING'),
    tripConversationIntakeWorker: false,
  });
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  conversations = app.get(Conversations);
  identity = app.get(IdentityService);
  messaging = app.get(MessagingDatabase);
  travel = app.get(TravelDatabase);
  social = app.get(SocialDatabase);
  tripAccess = app.get(TripChatAccess);
});

afterAll(async () => {
  await app?.close();
});

function searchList(viewer: Actor, q: string, extra?: object) {
  return request('POST', '/conversations/search', viewer, { q, ...extra });
}

function chatPath(chat: { id: string }) {
  return `/conversations/${chat.id}`;
}

it('filters conversations across pages by authorized published titles and names', async () => {
  const [viewer, organizer, outsider] = await Promise.all([actor(), actor(), actor()]);
  const trip = await publishedTrip(organizer.id, viewer.id, 'Поход на Басандайку');
  const chat = await conversations.openTrip(viewer.id, trip.id);
  const { rows: peers } = await messaging.transaction(client => client.query<{ id: string; peer_id: string }>(
    `INSERT INTO messaging.conversations (kind, direct_user_low_id, direct_user_high_id, created_at)
     SELECT 'direct', least($1::uuid, peer), greatest($1::uuid, peer), timestamptz '2100-01-01' + n * interval '1 microsecond'
     FROM (SELECT gen_random_uuid() AS peer, n FROM generate_series(1, 52) n) peers
     RETURNING id, CASE WHEN direct_user_low_id = $1 THEN direct_user_high_id ELSE direct_user_low_id END AS peer_id`,
    [viewer.id],
  ));
  expect(await privateJson(await searchList(viewer, 'басандайку'), 200)).toMatchObject({
    items: [{ id: chat.id, trip_title: 'Поход на Басандайку' }],
    next_cursor: null,
  });
  expect(await privateJson(await searchList(outsider, 'басандайку'), 200)).toMatchObject({ items: [], next_cursor: null });
  await friend(viewer.id, organizer.id);
  const direct = await conversations.openDirect(viewer.id, organizer.id);
  expect(await privateJson(await searchList(viewer, 'ПУТЕШЕСТВЕННИК'), 200)).toMatchObject({ items: [{ id: direct.id }] });
  expect(await privateJson(await searchList(viewer, 'басандайку', { unread_only: true }), 200)).toMatchObject({ items: [] });
  await conversations.send(organizer.id, chat.id, randomUUID(), 'Сбор у реки');
  expect(await privateJson(await searchList(viewer, 'басандайку', { unread_only: true }), 200)).toMatchObject({ items: [{ id: chat.id, unread_count: 1 }] });
  const names = vi.spyOn(identity, 'publicOrganizers').mockRejectedValueOnce(new Error('unavailable'));
  try {
    await privateJson(await searchList(viewer, 'басандайку'), 503);
  }
  finally {
    names.mockRestore();
  }
  const titles = vi.spyOn(tripAccess, 'groupMetadata').mockRejectedValueOnce(new Error('unavailable'));
  try {
    await privateJson(await searchList(viewer, 'басандайку'), 503);
  }
  finally {
    titles.mockRestore();
  }
  const namesForPaging = vi.spyOn(identity, 'publicOrganizers').mockImplementation(async ids => new Map(
    ids.filter(id => peers.some(peer => peer.peer_id === id))
      .map(id => [id, { id, display_name: 'Видимый турист', avatar: null }]),
  ));
  try {
    type Page = { items: { id: string }[]; next_cursor: string | null };
    const first = await privateJson<Page>(await searchList(viewer, 'ТУРИСТ'), 200);
    expect(first.items).toHaveLength(50);
    expect(first.next_cursor).toEqual(expect.any(String));
    const second = await privateJson<Page>(await searchList(viewer, 'турист', { cursor: first.next_cursor }), 200);
    expect(second.items).toHaveLength(2);
    expect(second.next_cursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map(item => item.id))).toEqual(new Set(peers.map(peer => peer.id)));
    await privateJson(await searchList(viewer, 'турист', { cursor: first.next_cursor, unread_only: true }), 400);
    await privateJson(await searchList(viewer, 'другой', { cursor: first.next_cursor }), 400);
    await privateJson(await searchList(outsider, 'турист', { cursor: first.next_cursor }), 400);
  }
  finally {
    namesForPaging.mockRestore();
  }
}, 15_000);

it('finds literal message matches across pages and opens contiguous windows without marking history read', async () => {
  const [viewer, organizer, outsider] = await Promise.all([actor(), actor(), actor()]);
  const trip = await publishedTrip(organizer.id, viewer.id);
  const chat = await conversations.openTrip(viewer.id, trip.id);
  const other = await conversations.openTrip(viewer.id, (await publishedTrip(viewer.id)).id);
  const { rows } = await messaging.transaction(async (client) => {
    await client.query('UPDATE messaging.conversations SET last_message_position = 130 WHERE id = $1', [chat.id]);
    return client.query<Message>(
      `INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, created_at)
       SELECT $1, n, CASE WHEN n = 1 THEN $3 ELSE $2 END::uuid, gen_random_uuid(),
         CASE WHEN n IN (2, 130) THEN 'Сбор 10%_ у реки' WHEN n = 129 THEN 'СБОР 10%_ в İğdır' ELSE 'СБОР 10%_' END,
         timestamptz '2026-12-01 17:00:00+00' + (n - 1) * interval '1 hour'
       FROM generate_series(1, 130) n RETURNING id, position`,
      [chat.id, organizer.id, viewer.id],
    );
  });
  const search = `${chatPath(chat)}/messages/search`;
  const first = await privateJson<{ items: Message[]; next_cursor: string }>(await request('POST', search, viewer, { q: 'сбор 10%_' }), 200);
  expect(first).toMatchObject({ total_count: 130 });
  expect(first.items).toHaveLength(50);
  expect(first.items[0]?.position).toBe('130');
  const second = await privateJson<{ items: Message[]; next_cursor: string }>(await request('POST', search, viewer, { q: 'СБОР 10%_', cursor: first.next_cursor }), 200);
  expect(second.items[0]?.position).toBe('80');
  await privateJson(await request('POST', search, viewer, { q: 'сбор 10%', cursor: first.next_cursor }), 400);
  await privateJson(await request('POST', `${chatPath(other)}/messages/search`, viewer, { q: 'сбор 10%_', cursor: first.next_cursor }), 400);
  await privateJson(await request('POST', search, outsider, { q: 'сбор' }), 404);
  await privateJson(await request('POST', search, viewer, { q: 'сбор' }, { origin: 'https://example.test' }), 403);
  expect(await privateJson(await request('POST', search, viewer, {
    q: '10%_ у реки',
    author_id: organizer.id,
    from: '2026-12-02T00:00:00+07:00',
    until: '2026-12-02T02:00:00+07:00',
  }), 200)).toMatchObject({
    items: [{ position: '2', sender_id: organizer.id }],
    total_count: 1,
    next_cursor: null,
  });
  expect(await privateJson(await request('POST', search, viewer, { q: '10__' }), 200)).toMatchObject({ items: [], total_count: 0 });
  expect(await privateJson(await request('POST', search, viewer, { q: 'İğdır' }), 200)).toMatchObject({
    items: [{ position: '129' }],
    total_count: 1,
  });
  await privateJson(await request('POST', search, viewer, { q: 'Сбор', from: '2026-02-31T00:00:00Z' }), 400);
  await privateJson(await request('POST', search, viewer, { q: ' '.repeat(2001), author_id: organizer.id }), 400);
  expect(await privateJson(await request('POST', search, viewer, { q: '', author_id: viewer.id }), 200)).toMatchObject({
    items: [{ position: '1' }],
    total_count: 1,
  });
  const target = rows.find(row => row.position === '57')!;
  const around = `${chatPath(chat)}/messages/around/${target.id}`;
  type Window = { items: Message[]; older_cursor: string; newer_cursor: string; read_position: string | null };
  const window = await privateJson<Window>(await request('GET', around, viewer), 200);
  expect(window.items.some(item => item.id === target.id)).toBe(true);
  expect(window.read_position).toBeNull();
  for (const [direction, cursor, boundary] of [
    ['older', window.older_cursor, Number(window.items.at(-1)?.position)],
    ['newer', window.newer_cursor, Number(window.items[0]?.position)],
  ] as const) {
    const page = await privateJson<Window>(await request('GET', `${around}?cursor=${cursor}`, viewer), 200);
    expect(page.items.map(row => Number(row.position))).toContain(direction === 'older' ? boundary - 1 : boundary + 1);
    expect(page.items.every(row => direction === 'older' ? Number(row.position) < boundary : Number(row.position) > boundary)).toBe(true);
  }
  await privateJson(await request('GET', `${chatPath(other)}/messages/around/${target.id}`, viewer), 404);
  expect(await privateJson(await request('GET', chatPath(chat), viewer), 200)).toMatchObject({ read_position: null, unread_count: 129 });
}, 15_000);

it('keeps current and final trip roster permissions separate from historical message authors', async () => {
  const [viewer, organizer, removed] = await Promise.all([actor(), actor(), actor()]);
  const trip = await publishedTrip(organizer.id, viewer.id);
  await addParticipant(trip.id, removed.id);
  const chat = await conversations.openTrip(viewer.id, trip.id);
  await conversations.send(removed.id, chat.id, randomUUID(), 'Участник старой переписки');
  await revokeParticipation(trip.id, removed.id);
  const details = `${chatPath(chat)}/details`;
  const authors = `${chatPath(chat)}/message-authors`;
  const expected = [
    { user_id: organizer.id, role: 'organizer', identity: { id: organizer.id } },
    { user_id: viewer.id, role: 'participant', identity: { id: viewer.id } },
  ];
  expect(await privateJson(await request('GET', details, viewer), 200)).toMatchObject({
    conversation: { id: chat.id, can_send: true },
    trip: { roster_kind: 'current', catalog_available: true, participants: expected },
  });
  expect(await privateJson(await request('GET', authors, viewer), 200)).toMatchObject({ items: [{ user_id: removed.id, identity: { id: removed.id } }], next_cursor: null });
  await privateJson(await request('GET', details, removed), 404);
  await privateJson(await request('GET', authors, removed), 404);
  await recordLifecycle(travel, { userId: organizer.id, confirmSession: async () => {} }, trip.id, randomUUID(), trip.trip_revision_id, 'completed');
  await revokeParticipation(trip.id, viewer.id);
  await travel.transaction(async (client) => {
    await client.query('DELETE FROM travel.trip_catalog_entries WHERE trip_id = $1', [trip.id]);
    await client.query('UPDATE travel.trips SET visibility = \'private\', publication_id = NULL WHERE id = $1', [trip.id]);
  });
  expect(await privateJson(await request('GET', details, viewer), 200)).toMatchObject({
    conversation: { id: chat.id, can_send: false },
    trip: { roster_kind: 'final', catalog_available: false, participants: expected },
  });
  await privateJson(await request('GET', details, removed), 404);
  await friend(viewer.id, organizer.id);
  const direct = await conversations.openDirect(viewer.id, organizer.id);
  expect(await privateJson(await request('GET', `${chatPath(direct)}/details`, viewer), 200)).toMatchObject({
    conversation: { id: direct.id, peer: { id: organizer.id } },
    trip: null,
  });
}, 15_000);
