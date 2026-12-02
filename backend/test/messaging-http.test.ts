import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import type { NestNodeApplication } from '@nestjs/platform-node';
import type { PoolClient } from 'pg';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createApplication } from '../src/create-application.js';
import type { IdentityMail } from '../src/identity/identity.config.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { ChatNotificationFacts } from '../src/messaging/chat-notification-facts.js';
import { Conversations } from '../src/messaging/conversations.js';
import { MessagingDatabase } from '../src/messaging/messaging-database.js';
import { SocialFriendships } from '../src/social/friendships.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import { TripChatAccess } from '../src/travel/trip-chat-access.js';
import { recordLifecycle } from '../src/travel/trip-lifecycle.js';
import { TravelDatabase } from '../src/travel/travel-database.js';

let app: NestNodeApplication | undefined;
let notificationFacts: ChatNotificationFacts;
let conversations: Conversations;
let identity: IdentityService;
let messaging: MessagingDatabase;
let travel: TravelDatabase;
let social: SocialDatabase;
let friendships: SocialFriendships;
let tripAccess: TripChatAccess;
let origin: string;

const browserOrigin = 'http://127.0.0.1:3000';
const password = 'Test-password-535!';
const mail: IdentityMail[] = [];
const coverBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0yQAAAAASUVORK5CYII=', 'base64');

type Actor = { id: string; csrf: string; cookie: string };
type Message = { id: string; sender_id: string; text: string; created_at: string; position: string; client_message_id: string };

function visibleMessage({ id, sender_id, text, created_at, position }: Message) {
  return {
    id,
    sender_id,
    text,
    created_at,
    position,
  };
}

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

async function storeTripCover(client: PoolClient, tripId: string) {
  const { rows } = await client.query<{ id: string }>(
    'INSERT INTO travel.trip_covers (trip_id, content_type, bytes) VALUES ($1, \'image/png\', $2) RETURNING id',
    [tripId, coverBytes],
  );
  return rows[0]!.id;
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

function publishedTrip(organizer: string, participant?: string, withCover = false) {
  return travel.transaction(async (client) => {
    const { rows } = await client.query<{ id: string; trip_revision_id: string }>(
      `INSERT INTO travel.trips (owner_user_id, created_by_user_id, title, visibility)
       VALUES ($1, $1, 'Messaging fixture', 'public') RETURNING id, trip_revision_id`,
      [organizer],
    );
    const trip = rows[0]!;
    const coverId = withCover ? await storeTripCover(client, trip.id) : null;
    const publicationId = await publishTripVersion(client, trip, organizer, 1, 'Published chat title', coverId);
    await client.query('UPDATE travel.trips SET publication_id = $2 WHERE id = $1', [trip.id, publicationId]);
    if (participant) {
      await client.query('INSERT INTO travel.trip_participants (trip_id, user_id) VALUES ($1, $2)', [trip.id, participant]);
    }
    return { ...trip, coverId };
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
  notificationFacts = app.get(ChatNotificationFacts);
  conversations = app.get(Conversations);
  identity = app.get(IdentityService);
  messaging = app.get(MessagingDatabase);
  travel = app.get(TravelDatabase);
  social = app.get(SocialDatabase);
  friendships = app.get(SocialFriendships);
  tripAccess = app.get(TripChatAccess);
});

afterAll(async () => {
  await app?.close();
});

describe('Chat notification facts', () => {
  it('stores one durable recipient fact with a concurrent direct message replay', async () => {
    const sender = randomUUID();
    const recipient = randomUUID();
    const friendship = await friend(sender, recipient);
    const chat = await conversations.openDirect(sender, recipient);
    const command = randomUUID();
    const [message, replay] = await Promise.all([
      conversations.send(sender, chat.id, command, 'Сохраняется только в сообщении'),
      conversations.send(sender, chat.id, command, 'Сохраняется только в сообщении'),
    ]);
    expect(replay).toEqual(message);
    const facts = (await notificationFacts.pending()).filter(fact => fact.message_id === message.id);
    expect(facts).toEqual([{
      id: expect.any(String),
      conversation_id: chat.id,
      message_id: message.id,
      recipient_user_id: recipient,
      participant_id: null,
      occurred_at: message.created_at,
    }]);
    const fact = facts[0]!;
    expect(fact.occurred_at).toMatch(/\.\d{6}Z$/u);
    expect(await notificationFacts.eligible([
      { ...fact, id: randomUUID() },
      { ...fact, id: 'invalid' },
      { ...fact, recipient_user_id: sender },
      { ...fact, conversation_id: randomUUID() },
      { ...fact, message_id: randomUUID() },
      { ...fact, participant_id: randomUUID() },
      { ...fact, occurred_at: 'not the original timestamp' },
    ])).toEqual(new Set());

    await Promise.all([notificationFacts.acknowledge([fact.id]), notificationFacts.acknowledge([fact.id])]);
    expect(await notificationFacts.pending()).not.toContainEqual(fact);
    await friendships.endFriendship(sender, friendship);
    expect(await notificationFacts.eligible([fact])).toEqual(new Set([fact.id]));
    await conversations.markRead(recipient, chat.id, message.id);
    expect(await notificationFacts.eligible([fact])).toEqual(new Set());
  });

  it('uses the original trip roster on replay and requires the same participation for eligibility', async () => {
    const organizer = randomUUID();
    const author = randomUUID();
    const member = randomUUID();
    const removed = randomUUID();
    const late = randomUUID();
    const trip = await publishedTrip(organizer, author);
    const participation = await addParticipant(trip.id, member);
    const removedParticipation = await addParticipant(trip.id, removed);
    const chat = await conversations.openTrip(author, trip.id);
    const command = randomUUID();
    const message = await conversations.send(author, chat.id, command, 'Снимок состава');
    const listFacts = async () => (await notificationFacts.pending()).filter(fact => fact.message_id === message.id);
    const facts = await listFacts();
    expect(facts).toHaveLength(3);
    expect(facts).toEqual(expect.arrayContaining([
      expect.objectContaining({ recipient_user_id: organizer, participant_id: null }),
      expect.objectContaining({ recipient_user_id: member, participant_id: participation }),
      expect.objectContaining({ recipient_user_id: removed, participant_id: removedParticipation }),
    ]));
    const removedFact = facts.find(fact => fact.recipient_user_id === removed)!;
    const expected = new Set(facts.filter(fact => fact !== removedFact).map(fact => fact.id));
    expect(await notificationFacts.eligible(facts)).toEqual(new Set(facts.map(fact => fact.id)));
    await revokeParticipation(trip.id, removed);
    await addParticipant(trip.id, late);
    expect(await notificationFacts.eligible(facts)).toEqual(expected);
    await addParticipant(trip.id, removed);
    expect(await conversations.send(author, chat.id, command, message.text)).toEqual(message);
    expect(await listFacts()).toEqual(facts);
    expect(await notificationFacts.eligible(facts)).toEqual(expected);

    await recordLifecycle(travel, { userId: organizer, confirmSession: async () => {} }, trip.id, randomUUID(), trip.trip_revision_id, 'completed');
    expect(await conversations.send(author, chat.id, command, message.text)).toEqual(message);
    await expect(conversations.send(author, chat.id, randomUUID(), message.text)).rejects.toMatchObject({ code: 'CONVERSATION_READ_ONLY' });
    expect(await listFacts()).toEqual(facts);
    expect(await notificationFacts.eligible(facts)).toEqual(expected);
    const unavailable = vi.spyOn(travel, 'transaction').mockRejectedValue(new Error('Travel temporarily unavailable'));
    try {
      await expect(notificationFacts.eligible(facts)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    }
    finally {
      unavailable.mockRestore();
    }
    let reachTravel!: () => void;
    let resumeTravel!: () => void;
    const reachedTravel = new Promise<void>((resolve) => {
      reachTravel = resolve;
    });
    const pausedTravel = new Promise<void>((resolve) => {
      resumeTravel = resolve;
    });
    const eligibleRecipients = tripAccess.notificationRecipients.bind(tripAccess);
    const delayedRecipients = vi.spyOn(tripAccess, 'notificationRecipients').mockImplementationOnce(async (input) => {
      const eligible = await eligibleRecipients(input);
      reachTravel();
      await pausedTravel;
      return eligible;
    });
    try {
      const eligible = notificationFacts.eligible(facts);
      await reachedTravel;
      const memberFact = facts.find(fact => fact.recipient_user_id === member)!;
      await conversations.markRead(member, chat.id, message.id);
      resumeTravel();
      expect(await eligible).toEqual(new Set([...expected].filter(id => id !== memberFact.id)));
    }
    finally {
      resumeTravel();
      delayedRecipients.mockRestore();
    }
  });
});

describe('Messaging REST', () => {
  it('reads the current direct send permission without creating or exposing a conversation', async () => {
    const [viewer, peer, stranger] = await Promise.all([actor(), actor(), actor()]);
    const url = '/conversations/direct/' + peer.id + '/access';
    const access = (user: Actor, path = url) => request('GET', path, user, undefined, { 'x-csrf-token': '' }).then(response => privateJson(response, 200));

    expect(await privateJson(await request('GET', url), 401)).toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await privateJson(await request('GET', '/conversations/direct/invalid/access', viewer), 400))
      .toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await access(peer)).toEqual({ can_send: false });
    expect(await access(viewer, '/conversations/direct/' + randomUUID() + '/access')).toEqual({ can_send: false });
    expect(await access(viewer)).toEqual({ can_send: false });

    const friendship = await friend(viewer.id, peer.id);
    expect(await access(viewer, '/conversations/direct/' + peer.id.toUpperCase() + '/access')).toEqual({ can_send: true });
    expect(await access(stranger)).toEqual({ can_send: false });
    expect(await privateJson(await request('GET', url + '?actor_id=' + viewer.id, stranger), 400))
      .toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await privateJson(await request('GET', '/conversations', viewer), 200)).toEqual({ items: [], next_cursor: null });

    const { id } = await conversations.openDirect(viewer.id, peer.id);
    const message = await conversations.send(viewer.id, id, randomUUID(), 'История личной беседы');
    const trip = await publishedTrip(peer.id, viewer.id);
    await friendships.endFriendship(viewer.id, friendship);
    expect(await access(viewer)).toEqual({ can_send: true });

    const socialError = vi.spyOn(friendships, 'activeFriendshipIds').mockRejectedValue(new Error('Social unavailable'));
    try {
      expect(await access(viewer)).toEqual({ can_send: true });
      expect(await access(stranger)).toEqual({ can_send: null });
    }
    finally {
      socialError.mockRestore();
    }

    await revokeParticipation(trip.id, viewer.id);
    expect(await access(viewer)).toEqual({ can_send: false });
    expect(await privateJson(await request('GET', '/conversations', viewer), 200))
      .toMatchObject({ items: [{ id, can_send: false }] });
    expect(await privateJson(await request('GET', '/conversations/' + id + '/messages', viewer), 200))
      .toMatchObject({ items: [visibleMessage(message)] });
  });

  it('uses delivery acknowledgements and read positions for private outgoing statuses', async () => {
    const [author, reader] = await Promise.all([actor(), actor()]);
    await friend(author.id, reader.id);
    const { id } = await conversations.openDirect(author.id, reader.id);
    const other = await publishedTrip(author.id, reader.id);
    const otherChat = await conversations.openTrip(author.id, other.id);
    const path = '/conversations/' + id;
    const first = await conversations.send(author.id, id, randomUUID(), 'First message');
    const second = await conversations.send(author.id, id, randomUUID(), 'Second message');
    const incoming = await conversations.send(reader.id, id, randomUUID(), 'Reply');
    const foreign = await conversations.send(author.id, otherChat.id, randomUUID(), 'Another conversation');
    const receiptUrl = path + '/receipts?message_ids=' + [first.id, second.id, incoming.id, foreign.id, randomUUID()].join(',');
    const states = (viewer: Actor) => request('GET', receiptUrl, viewer).then(response => privateJson(response, 200));
    const delivered = (viewer: Actor, ids: string[], overrides?: Record<string, string>) =>
      request('POST', path + '/delivered', viewer, { message_ids: ids }, overrides);

    expect(await states(author)).toEqual({ items: [
      { message_id: first.id, status: 'sent' },
      { message_id: second.id, status: 'sent' },
    ] });
    expect((await delivered(reader, [first.id], { 'x-csrf-token': '' })).status).toBe(403);
    expect((await delivered(reader, [])).status).toBe(400);
    expect((await delivered(reader, ['invalid'])).status).toBe(400);
    expect((await delivered(reader, Array.from({ length: 51 }, () => first.id))).status).toBe(400);
    expect((await request('GET', path + '/receipts?message_ids=invalid', author)).status).toBe(400);
    expect((await request('GET', path + '/receipts?message_ids=' + first.id)).status).toBe(401);
    expect((await delivered(author, [first.id])).status).toBe(204);
    expect((await delivered(reader, [first.id, first.id, incoming.id, foreign.id, randomUUID()])).status).toBe(204);
    expect((await delivered(reader, [first.id])).status).toBe(204);
    expect(await states(author)).toEqual({ items: [
      { message_id: first.id, status: 'delivered' },
      { message_id: second.id, status: 'sent' },
    ] });
    expect(await states(reader)).toEqual({ items: [{ message_id: incoming.id, status: 'sent' }] });
    expect(await privateJson(await request('GET', '/conversations/' + otherChat.id + '/receipts?message_ids=' + foreign.id, author), 200))
      .toEqual({ items: [{ message_id: foreign.id, status: 'sent' }] });
    expect(await privateJson(await request('PUT', path + '/read', reader, { through_message_id: second.id }), 200))
      .toEqual({ read_position: second.position, latest_position: incoming.position, unread_count: 0 });
    expect((await delivered(reader, [second.id])).status).toBe(204);
    expect(await states(author)).toEqual({ items: [
      { message_id: first.id, status: 'read' },
      { message_id: second.id, status: 'read' },
    ] });
    const history = await privateJson<{ items: Array<{ id: string; receipt_status?: string }> }>(await request('GET', path + '/messages', author), 200);
    expect(history.items.map(item => [item.id, item.receipt_status]))
      .toEqual([[incoming.id, undefined], [second.id, 'read'], [first.id, 'read']]);
    expect((await request('GET', path + '/messages/' + second.id + '/readers', author)).status).toBe(404);
  });

  it('keeps the original group recipients and first read times after membership changes', async () => {
    const [author, firstReader, removed, late, stranger] = await Promise.all([actor(), actor(), actor(), actor(), actor()]);
    const trip = await publishedTrip(author.id, firstReader.id);
    await addParticipant(trip.id, removed.id);
    const { id } = await conversations.openTrip(author.id, trip.id);
    const first = await conversations.send(author.id, id, randomUUID(), 'Original message');
    const second = await conversations.send(author.id, id, randomUUID(), 'Read through here');
    const path = '/conversations/' + id;
    const readersUrl = path + '/messages/' + first.id + '/readers';
    const receiptUrl = path + '/receipts?message_ids=' + first.id;
    const mark = (reader: Actor, messageId: string) => request('PUT', path + '/read', reader, { through_message_id: messageId });
    expect(await privateJson(await request('GET', readersUrl, author), 200))
      .toEqual({
        recipient_count: 2,
        read_count: 0,
        items: [],
        next_cursor: null,
      });
    expect((await request('GET', readersUrl, firstReader)).status).toBe(404);
    expect((await request('GET', readersUrl, stranger)).status).toBe(404);
    await addParticipant(trip.id, late.id);
    expect((await request('POST', path + '/delivered', late, { message_ids: [first.id] })).status).toBe(204);
    expect((await mark(late, second.id)).status).toBe(200);
    expect(await privateJson(await request('GET', receiptUrl, author), 200)).toEqual({ items: [{ message_id: first.id, status: 'sent' }] });

    const before = Date.now();
    const reads = await Promise.all([mark(firstReader, first.id), mark(firstReader, second.id)]);
    expect(reads.map(reply => reply.status)).toEqual([200, 200]);
    const firstPage = await privateJson<{ items: Array<{ user_id: string; read_at: string }> }>(await request('GET', readersUrl, author), 200);
    expect(firstPage).toEqual({ recipient_count: 2, read_count: 1, items: [
      { user_id: firstReader.id, identity: expect.objectContaining({ id: firstReader.id }), read_at: expect.any(String) },
    ], next_cursor: null });
    expect(Date.parse(firstPage.items[0]!.read_at)).toBeGreaterThanOrEqual(before - 1000);
    expect(Date.parse(firstPage.items[0]!.read_at)).toBeLessThanOrEqual(Date.now() + 1000);
    expect((await mark(firstReader, first.id)).status).toBe(200);
    expect(await privateJson(await request('GET', readersUrl, author), 200)).toEqual(firstPage);

    await revokeParticipation(trip.id, firstReader.id);
    await revokeParticipation(trip.id, removed.id);
    expect((await request('GET', receiptUrl, firstReader)).status).toBe(404);
    expect((await request('POST', path + '/delivered', removed, { message_ids: [first.id] })).status).toBe(404);
    expect((await mark(removed, second.id)).status).toBe(404);
    await recordLifecycle(travel, { userId: author.id, confirmSession: async () => {} }, trip.id, randomUUID(), trip.trip_revision_id, 'completed');
    expect(await privateJson(await request('GET', path, author), 200)).toMatchObject({ can_send: false });
    expect(await privateJson(await request('GET', readersUrl, author), 200)).toEqual(firstPage);
    expect(await privateJson(await request('GET', receiptUrl, author), 200)).toEqual({ items: [{ message_id: first.id, status: 'read' }] });
  });

  it('distinguishes a known empty roster from an older group message with no saved roster', async () => {
    const organizer = await actor();
    const trip = await publishedTrip(organizer.id);
    const { id } = await conversations.openTrip(organizer.id, trip.id);
    const current = await conversations.send(organizer.id, id, randomUUID(), 'New message without recipients');
    const { rows: [legacy] } = await messaging.transaction(client => client.query<{ id: string }>(
      `WITH advanced AS (
         UPDATE messaging.conversations SET last_message_position = last_message_position + 1
         WHERE id = $1 RETURNING id, last_message_position
       )
       INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text)
       SELECT id, last_message_position, $2, gen_random_uuid(), 'Legacy message without a snapshot' FROM advanced RETURNING id`,
      [id, organizer.id],
    ));
    const path = '/conversations/' + id + '/messages/';
    expect(await privateJson(await request('GET', path + current.id + '/readers', organizer), 200))
      .toEqual({
        recipient_count: 0,
        read_count: 0,
        items: [],
        next_cursor: null,
      });
    expect(await privateJson(await request('GET', path + legacy!.id + '/readers', organizer), 200))
      .toEqual({
        recipient_count: null,
        read_count: null,
        items: [],
        next_cursor: null,
      });
  });

  it('continues a reader page in first-read order after a new mark', async () => {
    const [organizer, latest] = await Promise.all([actor(), actor()]);
    const trip = await publishedTrip(organizer.id, latest.id);
    const { id } = await conversations.openTrip(organizer.id, trip.id);
    const other = await conversations.send(organizer.id, id, randomUUID(), 'Another message');
    const readers = Array.from({ length: 51 }, () => randomUUID());
    await travel.transaction(client => client.query(
      'INSERT INTO travel.trip_participants (trip_id, user_id) SELECT $1, unnest($2::uuid[])',
      [trip.id, readers],
    ));
    const sent = await conversations.send(organizer.id, id, randomUUID(), 'Message with 52 recipients');
    await messaging.transaction(client => client.query(
      'UPDATE messaging.chat_notification_facts SET acknowledged_at = statement_timestamp() WHERE conversation_id = $1',
      [id],
    ));
    for (const reader of readers) {
      await conversations.markRead(reader, id, sent.id);
    }
    const path = '/conversations/' + id;
    const url = path + '/messages/' + sent.id + '/readers';
    type Page = { recipient_count: number; read_count: number; items: Array<{ user_id: string }>; next_cursor: string | null };
    const first = await privateJson<Page>(await request('GET', url, organizer), 200);
    expect(first).toMatchObject({ recipient_count: 52, read_count: 51, next_cursor: expect.any(String) });
    expect(first.items.map(item => item.user_id)).toEqual(readers.slice(0, 50));
    const [scope, author, anchor] = Buffer.from(first.next_cursor!, 'base64url').toString().split('|');
    expect(author).toBe(organizer.id);
    expect(anchor).toBe(first.items.at(-1)?.user_id);
    for (const invalid of [[author, randomUUID()], [author, latest.id], [latest.id, anchor]]) {
      const cursor = Buffer.from([scope, ...invalid].join('|')).toString('base64url');
      expect((await request('GET', url + '?cursor=' + cursor, organizer)).status).toBe(400);
    }
    expect((await request('PUT', path + '/read', latest, { through_message_id: sent.id })).status).toBe(200);
    const second = await privateJson<Page>(await request('GET', url + '?cursor=' + first.next_cursor, organizer), 200);
    expect(second).toMatchObject({ recipient_count: 52, read_count: 52, next_cursor: null });
    expect(second.items.map(item => item.user_id)).toEqual([readers.at(-1), latest.id]);
    expect((await request('GET', path + '/messages/' + other.id + '/readers?cursor=' + first.next_cursor, organizer)).status).toBe(400);
  });

  it.each(['delivered', 'read'] as const)('rejects %s if group access is revoked while waiting for the conversation lock', async (operation) => {
    const [organizer, reader] = await Promise.all([actor(), actor()]);
    const trip = await publishedTrip(organizer.id, reader.id);
    const { id } = await conversations.openTrip(organizer.id, trip.id);
    const sent = await conversations.send(organizer.id, id, randomUUID(), 'Before revocation');
    const path = '/conversations/' + id;
    let response: Promise<Response> | undefined;
    await messaging.transaction(async (client) => {
      await client.query('SELECT id FROM messaging.conversations WHERE id = $1 FOR NO KEY UPDATE', [id]);
      response = operation === 'delivered'
        ? request('POST', path + '/delivered', reader, { message_ids: [sent.id] })
        : request('PUT', path + '/read', reader, { through_message_id: sent.id });
      await vi.waitFor(async () => {
        const { rows: [lock] } = await client.query<{ blocked: boolean }>(
          'SELECT EXISTS (SELECT FROM pg_stat_activity WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))) AS blocked',
        );
        expect(lock?.blocked).toBe(true);
      }, { timeout: 2000, interval: 20 });
      await revokeParticipation(trip.id, reader.id);
    });
    expect(await privateJson(await response!, 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await privateJson(await request('GET', path + '/receipts?message_ids=' + sent.id, organizer), 200))
      .toEqual({ items: [{ message_id: sent.id, status: 'sent' }] });
    await addParticipant(trip.id, reader.id);
    expect(await privateJson(await request('GET', path + '/messages', reader), 200)).toMatchObject({ read_position: null });
  });

  it('serves the cover from the published chat version and protects it after access changes', async () => {
    const organizer = await actor();
    const member = await actor();
    const removed = await actor();
    const trip = await publishedTrip(organizer.id, member.id, true);
    const draftCover = await travel.transaction(async (client) => {
      await client.query('INSERT INTO travel.trip_participants (trip_id, user_id) VALUES ($1, $2)', [trip.id, removed.id]);
      const cover = await storeTripCover(client, trip.id);
      await client.query('UPDATE travel.trips SET cover_id = $2, title = \'Private draft\' WHERE id = $1', [trip.id, cover]);
      return cover;
    });
    const summary = { trip_cover_id: trip.coverId, trip_title: 'Published chat title', can_send: true };
    const { id } = await privateJson<{ id: string }>(await request('POST', '/conversations/trip', member, { trip_id: trip.id }), 200);
    const path = '/conversations/' + id;
    const coverPath = path + '/cover/' + trip.coverId;
    expect(await privateJson(await request('GET', path, member), 200)).toMatchObject(summary);
    expect(await privateJson(await request('GET', '/conversations', member), 200)).toMatchObject({ items: [summary] });
    async function expectCover(viewer: Actor) {
      const response = await request('GET', coverPath, viewer);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('vary')).toBe('Cookie');
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(Buffer.from(await response.arrayBuffer())).toEqual(coverBytes);
    }

    await expectCover(member);
    expect(await privateJson(await request('GET', coverPath), 401)).toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await privateJson(await request('GET', path + '/cover/' + draftCover, organizer), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await privateJson(await request('GET', path + '/cover/' + randomUUID(), member), 404)).toMatchObject({ code: 'NOT_FOUND' });
    const direct = await conversations.openDirect(organizer.id, member.id);
    expect(direct).toMatchObject({ trip_cover_id: null });
    expect(await privateJson(await request('GET', '/conversations/' + direct.id + '/cover/' + trip.coverId, organizer), 404))
      .toMatchObject({ code: 'NOT_FOUND' });

    let reachTravel!: () => void;
    let resumeTravel!: () => void;
    const reachedTravel = new Promise<void>((resolve) => {
      reachTravel = resolve;
    });
    const pausedTravel = new Promise<void>((resolve) => {
      resumeTravel = resolve;
    });
    const groupCover = tripAccess.groupCover.bind(tripAccess);
    const delayedCover = vi.spyOn(tripAccess, 'groupCover').mockImplementationOnce(async (...args) => {
      reachTravel();
      await pausedTravel;
      return groupCover(...args);
    });
    try {
      const awaitingCover = request('GET', coverPath, removed);
      await reachedTravel;
      await revokeParticipation(trip.id, removed.id);
      resumeTravel();
      expect(await privateJson(await awaitingCover, 404)).toMatchObject({ code: 'NOT_FOUND' });
    }
    finally {
      resumeTravel();
      delayedCover.mockRestore();
    }
    await recordLifecycle(travel, { userId: organizer.id, confirmSession: async () => {} }, trip.id, randomUUID(), trip.trip_revision_id, 'completed');
    await travel.transaction(async (client) => {
      await publishTripVersion(client, trip, organizer.id, 2, 'Later publication', draftCover);
      await client.query('UPDATE travel.trips SET archived_at = now(), visibility = \'private\', publication_id = NULL WHERE id = $1', [trip.id]);
    });
    expect(await privateJson(await request('GET', path, member), 200)).toMatchObject({ ...summary, can_send: false });
    await expectCover(member);
    expect(await privateJson(await request('GET', coverPath, removed), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await privateJson(await request('GET', path + '/cover/' + draftCover, member), 404)).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('does not expose a draft cover or title for a historical chat without a published version', async () => {
    const organizer = await actor();
    const { tripId, coverId } = await travel.transaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `WITH trip AS (
           INSERT INTO travel.trips (owner_user_id, created_by_user_id, title, lifecycle)
           VALUES ($1, $1, 'Private draft', 'cancelled') RETURNING id
         ), audit AS (
           INSERT INTO travel.trip_audit_events (trip_id, action)
           SELECT id, 'trip.lifecycle.cancelled' FROM trip RETURNING trip_id, id
         )
         INSERT INTO travel.trip_chat_roster_snapshots (trip_id, audit_event_id, organizer_user_id)
         SELECT trip_id, id, $1 FROM audit RETURNING trip_id AS id`,
        [organizer.id],
      );
      const tripId = rows[0]!.id;
      const coverId = await storeTripCover(client, tripId);
      await client.query('UPDATE travel.trips SET cover_id = $2 WHERE id = $1', [tripId, coverId]);
      return { tripId, coverId };
    });
    const { id } = await conversations.openTrip(organizer.id, tripId);
    const path = '/conversations/' + id;
    expect(await privateJson(await request('GET', path, organizer), 200)).toMatchObject({
      trip_title: null,
      trip_cover_id: null,
      can_send: false,
    });
    expect(await privateJson(await request('GET', path + '/cover/' + coverId, organizer), 404)).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('counts only accessible incoming messages above the account read positions', async () => {
    const organizer = await actor();
    const viewer = await actor();
    const friendship = await friend(viewer.id, organizer.id);
    const direct = await conversations.openDirect(viewer.id, organizer.id);
    const closedTrip = await publishedTrip(organizer.id, viewer.id);
    const revokedTrip = await publishedTrip(organizer.id, viewer.id);
    const closed = await conversations.openTrip(viewer.id, closedTrip.id);
    const revoked = await conversations.openTrip(viewer.id, revokedTrip.id);
    const inaccessibleTrip = await publishedTrip(organizer.id);
    const inaccessible = await conversations.openTrip(organizer.id, inaccessibleTrip.id);
    const incoming = await conversations.send(organizer.id, direct.id, randomUUID(), 'Уже прочитано');
    await conversations.send(viewer.id, direct.id, randomUUID(), 'Моё сообщение');
    await conversations.send(organizer.id, direct.id, randomUUID(), 'Новое личное');
    const inClosed = await conversations.send(organizer.id, closed.id, randomUUID(), 'Сообщение в закрытом выезде');
    await conversations.send(organizer.id, revoked.id, randomUUID(), 'Сообщение в выезде до исключения');
    await conversations.send(organizer.id, inaccessible.id, randomUUID(), 'Сообщение в чужом выезде');
    await conversations.markRead(viewer.id, direct.id, incoming.id);
    await recordLifecycle(travel, { userId: organizer.id, confirmSession: async () => {} }, closedTrip.id, randomUUID(), closedTrip.trip_revision_id, 'completed');

    const path = '/conversations/unread-count';
    expect(await privateJson(await request('GET', path), 401)).toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await privateJson(await request('GET', path, viewer), 200)).toEqual({ unread_count: 3 });
    await revokeParticipation(revokedTrip.id, viewer.id);
    await friendships.endFriendship(viewer.id, friendship);
    expect(await privateJson(await request('GET', path, viewer), 200)).toEqual({ unread_count: 2 });
    await conversations.markRead(viewer.id, closed.id, inClosed.id);
    expect(await privateJson(await request('GET', path, viewer), 200)).toEqual({ unread_count: 1 });
    expect(await privateJson(await request('GET', path, organizer), 200)).toEqual({ unread_count: 1 });

    const unavailable = vi.spyOn(travel, 'transaction').mockRejectedValue(new Error('Travel temporarily unavailable'));
    try {
      expect(await privateJson(await request('GET', path, viewer), 503)).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    }
    finally {
      unavailable.mockRestore();
    }
    expect(await privateJson(await request('GET', path, viewer), 200)).toEqual({ unread_count: 1 });
  });

  it('lists recent activity first and pages timestamp ties without reordering on read or replay', async () => {
    const author = await actor();
    const reader = await actor();
    await friend(author.id, reader.id);
    const { rows } = await messaging.transaction(client => client.query<{ id: string; created_at: Date }>(
      `INSERT INTO messaging.conversations (kind, direct_user_low_id, direct_user_high_id, created_at)
       SELECT 'direct', least($1::uuid, peer), greatest($1::uuid, peer), created_at
       FROM (
         SELECT $2::uuid AS peer, '2000-01-01 10:00 UTC'::timestamptz AS created_at
         UNION ALL
         SELECT gen_random_uuid(), '2000-01-01 11:00 UTC' FROM generate_series(1, 51)
       ) AS fixture
       RETURNING id, created_at`,
      [reader.id, author.id],
    ));
    const active = rows.find(row => row.created_at.getUTCHours() === 10)!.id;
    const empty = rows.filter(row => row.id !== active).map(row => row.id).sort().reverse();
    const path = '/conversations/' + active;
    const body = { client_message_id: randomUUID(), text: 'Новая активность' };
    const sent = await privateJson<Message>(await request('POST', path + '/messages', author, body), 200);
    const list = async (cursor?: string) => privateJson<{
      items: { id: string; unread_count: number; last_message: Message | null }[];
      next_cursor: string | null;
    }>(await request('GET', '/conversations' + (cursor ? '?cursor=' + cursor : ''), reader), 200);
    const first = await list();
    expect(first.items.map(chat => chat.id)).toEqual([active, ...empty.slice(0, 49)]);
    expect(first.items[0]).toMatchObject({ unread_count: 1, last_message: visibleMessage(sent) });
    expect(first.items[1]).toMatchObject({ unread_count: 0, last_message: null });
    expect(first.next_cursor).toEqual(expect.any(String));
    const second = await list(first.next_cursor!);
    expect(second.items.map(chat => chat.id)).toEqual(empty.slice(49));
    expect(second.next_cursor).toBeNull();

    expect(await privateJson(await request('PUT', path + '/read', reader, { through_message_id: sent.id }), 200)).toEqual({ unread_count: 0, read_position: '1', latest_position: '1' });
    const refreshed = await list();
    expect(refreshed.items.map(chat => chat.id)).toEqual(first.items.map(chat => chat.id));
    expect(refreshed.items[0]).toMatchObject({ unread_count: 0, last_message: visibleMessage(sent) });
    expect(refreshed.next_cursor).toBe(first.next_cursor);

    const peer = randomUUID();
    await friend(reader.id, peer);
    const newer = await conversations.openDirect(reader.id, peer);
    await privateJson(await request('POST', '/conversations/' + newer.id + '/messages', reader, {
      client_message_id: randomUUID(),
      text: 'Более новое сообщение',
    }), 200);
    expect(await privateJson(await request('POST', path + '/messages', author, body), 200)).toEqual(sent);
    expect((await list()).items.slice(0, 2).map(chat => chat.id)).toEqual([newer.id, active]);
  });

  it('keeps microseconds in list cursors across pages', async () => {
    const reader = await actor();
    const { rows } = await messaging.transaction(async (client) => {
      const inserted = await client.query<{ id: string }>(
        `WITH fixture AS (
           SELECT n, gen_random_uuid() AS peer FROM generate_series(1, 51) AS n
         )
         INSERT INTO messaging.conversations (id, kind, direct_user_low_id, direct_user_high_id, created_at, last_message_position)
         SELECT ('a0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
                'direct', least($1::uuid, peer), greatest($1::uuid, peer), '2000-01-01 10:00 UTC', 1
         FROM fixture RETURNING id`,
        [reader.id],
      );
      const ids = inserted.rows.map(row => row.id).sort();
      await client.query(
        `INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, created_at)
         SELECT id, 1, gen_random_uuid(), gen_random_uuid(), 'Message fixture',
                CASE WHEN ordinal = 51 THEN '2000-01-01 11:00:00.123400 UTC'::timestamptz
                     ELSE '2000-01-01 11:00:00.123456 UTC'::timestamptz END
         FROM unnest($1::uuid[]) WITH ORDINALITY AS fixture(id, ordinal)`,
        [ids],
      );
      return inserted;
    });
    const ids = rows.map(row => row.id).sort();
    const first = await privateJson<{ items: { id: string; last_message: Message }[]; next_cursor: string | null }>(await request('GET', '/conversations', reader), 200);
    expect(first.items.map(chat => chat.id)).toEqual(ids.slice(0, 50).reverse());
    expect(first.items[0]?.last_message.created_at).toBe('2000-01-01T11:00:00.123456Z');
    expect(first.next_cursor).toEqual(expect.any(String));
    const second = await privateJson<{ items: { id: string; last_message: Message }[]; next_cursor: string | null }>(
      await request('GET', '/conversations?cursor=' + first.next_cursor!, reader),
      200,
    );
    expect(second.items.map(chat => chat.id)).toEqual(ids.slice(50));
    expect(second.items[0]?.last_message.created_at).toBe('2000-01-01T11:00:00.123400Z');
    expect(second.next_cursor).toBeNull();

    const history = await privateJson<{ items: Message[] }>(
      await request('GET', '/conversations/' + ids[0] + '/messages', reader), 200,
    );
    expect(history.items[0]?.created_at).toBe('2000-01-01T11:00:00.123456Z');
  });

  it('marks a visible message and all earlier messages as read, preserving later unread', async () => {
    const author = await actor();
    const reader = await actor();
    await friend(author.id, reader.id);
    const created = await privateJson<{ id: string }>(await request('POST', '/conversations/direct', author, { peer_id: reader.id }), 200);
    const path = '/conversations/' + created.id;
    const messages = [];
    for (const text of ['Первое', 'Второе', 'Третье']) {
      const body = { client_message_id: randomUUID(), text };
      const sent = await privateJson<Message>(await request('POST', path + '/messages', author, body), 200);
      expect(await privateJson(await request('POST', path + '/messages', author, body), 200)).toEqual(sent);
      messages.push(sent);
    }

    expect(messages.map(message => message.position)).toEqual(['1', '2', '3']);
    expect(await privateJson(await request('GET', path + '/messages', reader), 200)).toMatchObject({
      items: [...messages].reverse().map(visibleMessage),
      authors: { [author.id]: { id: author.id, display_name: 'Путешественник', avatar: { id: expect.any(String), url: expect.any(String) } } },
      read_position: null,
    });
    expect(await privateJson(await request('GET', path, reader), 200)).toMatchObject({ unread_count: 3, read_position: null });
    for (const position of [messages[1]!, messages[1]!, messages[0]!]) {
      expect(await privateJson(await request('PUT', path + '/read', reader, { through_message_id: position.id }), 200)).toEqual({
        unread_count: 1,
        read_position: '2',
        latest_position: '3',
      });
    }
    expect(await privateJson(await request('GET', '/conversations', reader), 200)).toMatchObject({
      items: [{
        id: created.id,
        unread_count: 1,
        read_position: '2',
        peer: { id: author.id, display_name: 'Путешественник', avatar: { id: expect.any(String), url: expect.any(String) } },
        trip_title: null,
        activity_at: expect.stringMatching(/Z$/u),
        last_message: visibleMessage(messages[2]!),
      }],
    });
  });

  it('degrades display metadata without changing conversation access', async () => {
    const author = await actor();
    const reader = await actor();
    const stranger = await actor();
    await friend(author.id, reader.id);
    const { id } = await privateJson<{ id: string }>(await request('POST', '/conversations/direct', author, { peer_id: reader.id }), 200);
    const path = '/conversations/' + id;
    await privateJson(await request('POST', path + '/messages', author, { client_message_id: randomUUID(), text: 'История' }), 200);

    const profiles = vi.spyOn(identity, 'publicOrganizers');
    const presence = vi.spyOn(identity, 'activeTravelers').mockRejectedValue(new Error('Presence unavailable'));
    try {
      expect(await privateJson(await request('GET', path + '/messages', stranger), 404)).toMatchObject({ code: 'NOT_FOUND' });
      expect(profiles).not.toHaveBeenCalled();
      expect(presence).not.toHaveBeenCalled();
      const available = await privateJson<{ authors: Record<string, unknown> }>(await request('GET', path + '/messages', reader), 200);
      expect(Object.keys(available.authors)).toEqual([author.id]);
      expect(available.authors[author.id]).not.toHaveProperty('is_online');

      profiles.mockRejectedValue(new Error('Public profiles unavailable'));
      expect(await privateJson(await request('GET', path, reader), 200)).toMatchObject({ can_send: true, peer: null });
      expect(await privateJson(await request('GET', path + '/messages', reader), 200)).toMatchObject({ authors: {} });
    }
    finally {
      profiles.mockRestore();
      presence.mockRestore();
    }
  });

  it('hides revoked trip access and keeps the final roster read-only', async () => {
    const organizer = await actor();
    const member = await actor();
    const stranger = await actor();
    const trip = await publishedTrip(organizer.id, member.id);
    const { id } = await privateJson<{ id: string }>(await request('POST', '/conversations/trip', organizer, { trip_id: trip.id }), 200);
    const path = '/conversations/' + id;
    const command = { client_message_id: randomUUID(), text: 'Обсуждение' };
    const sent = await privateJson<Message>(await request('POST', path + '/messages', organizer, command), 200);
    expect(await privateJson(await request('GET', path, member), 200)).toMatchObject({
      can_send: true,
      unread_count: 1,
      trip_title: 'Published chat title',
      peer: null,
    });
    expect(await privateJson(await request('GET', path, stranger), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await privateJson(await request('GET', path), 401)).toMatchObject({ code: 'SESSION_REQUIRED' });
    await revokeParticipation(trip.id, member.id);
    expect(await privateJson(await request('GET', '/conversations', member), 200)).toMatchObject({ items: [] });
    expect(await privateJson(await request('GET', path, member), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await privateJson(await request('GET', path + '/messages', member), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await privateJson(await request('PUT', path + '/read', member, { through_message_id: sent.id }), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await privateJson(await request('POST', path + '/messages', member, command), 404)).toMatchObject({ code: 'NOT_FOUND' });

    await recordLifecycle(travel, { userId: organizer.id, confirmSession: async () => {} }, trip.id, randomUUID(), trip.trip_revision_id, 'completed');
    await travel.transaction(client => client.query(
      `UPDATE travel.trips SET archived_at = now(), visibility = 'private', publication_id = NULL, title = 'Private draft'
       WHERE id = $1`,
      [trip.id],
    ));
    expect(await privateJson(await request('GET', path, organizer), 200)).toMatchObject({ can_send: false, trip_title: 'Published chat title' });
    expect(await privateJson(await request('GET', path + '/messages', organizer), 200)).toMatchObject({ items: [sent] });
    expect(await privateJson(await request('POST', path + '/messages', organizer, command), 200)).toEqual(sent);
    expect(await privateJson(await request('POST', path + '/messages', organizer, { ...command, client_message_id: randomUUID() }), 403))
      .toMatchObject({ code: 'CONVERSATION_READ_ONLY' });
  });

  it('retains personal history for both people after the last send grant disappears', async () => {
    const author = await actor();
    const reader = await actor();
    const stranger = await actor();
    const friendship = await friend(author.id, reader.id);
    const trip = await publishedTrip(author.id, reader.id);
    const { id } = await privateJson<{ id: string }>(await request('POST', '/conversations/direct', author, { peer_id: reader.id }), 200);
    const path = '/conversations/' + id;
    const command = { client_message_id: randomUUID(), text: 'Остаётся в истории' };
    const sent = await privateJson<Message>(await request('POST', path + '/messages', author, command), 200);
    await friendships.endFriendship(author.id, friendship);
    const socialUnavailable = vi.spyOn(friendships, 'activeFriendshipIds').mockRejectedValue(new Error('Temporary Social failure'));
    try {
      expect(await privateJson(await request('GET', path, reader), 200)).toMatchObject({ can_send: true, unread_count: 1 });
    }
    finally {
      socialUnavailable.mockRestore();
    }
    await revokeParticipation(trip.id, reader.id);
    for (const [member, peer, unread] of [[author, reader, 0], [reader, author, 1]] as const) {
      const state = {
        id,
        can_send: false,
        last_message: visibleMessage(sent),
        unread_count: unread,
      };
      expect(await privateJson(await request('POST', '/conversations/direct', member, { peer_id: peer.id }), 200)).toMatchObject(state);
      expect(await privateJson(await request('GET', '/conversations', member), 200)).toMatchObject({ items: [state] });
      expect(await privateJson(await request('GET', path + '/messages', member), 200)).toMatchObject({ items: [member === author ? sent : visibleMessage(sent)] });
      expect(await privateJson(await request('PUT', path + '/read', member, { through_message_id: sent.id }), 200)).toEqual({ unread_count: 0, read_position: '1', latest_position: '1' });
      expect(await privateJson(await request('POST', path + '/messages', member, { ...command, client_message_id: randomUUID() }), 403))
        .toMatchObject({ code: 'CONVERSATION_READ_ONLY' });
    }
    expect(await privateJson(await request('POST', path + '/messages', author, command), 200)).toEqual(sent);
    expect(await privateJson(await request('GET', '/conversations', stranger), 200)).toMatchObject({ items: [] });
    expect(await privateJson(await request('GET', path + '/messages', stranger), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await privateJson(await request('GET', path + '/messages'), 401)).toMatchObject({ code: 'SESSION_REQUIRED' });
  });

  it('requires Origin and CSRF, validates request shape and accepts escaped Unicode text', async () => {
    const author = await actor();
    const reader = await actor();
    await friend(author.id, reader.id);
    const body = { peer_id: reader.id };
    expect(await privateJson(await request('POST', '/conversations/direct', author, body, { origin: 'https://other.example.test' }), 403))
      .toMatchObject({ code: 'CSRF_REJECTED' });
    expect(await privateJson(await request('POST', '/conversations/direct', author, body, { 'x-csrf-token': '' }), 403))
      .toMatchObject({ code: 'CSRF_REJECTED' });
    expect(await privateJson(await request('POST', '/conversations/direct', author, { ...body, user_id: reader.id }), 400))
      .toMatchObject({ code: 'INVALID_REQUEST' });
    const { id } = await privateJson<{ id: string }>(await request('POST', '/conversations/direct', author, body), 200);
    const path = '/conversations/' + id + '/messages';
    const escaped = '\\ud83e\\udd7e'.repeat(2000);
    const payload = '{"client_message_id":"' + randomUUID() + '","text":"' + escaped + '"}';
    expect(await privateJson(await request('POST', path, author, payload), 200)).toMatchObject({ text: '🥾'.repeat(2000) });
    expect(await privateJson(await request('GET', path + '?cursor=one&cursor=two', author), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('preserves personal history and reports a partial list when Travel is unavailable', async () => {
    const author = await actor();
    const reader = await actor();
    const friendship = await friend(author.id, reader.id);
    const { id } = await privateJson<{ id: string }>(await request('POST', '/conversations/direct', author, { peer_id: reader.id }), 200);
    const path = '/conversations/' + id;
    const command = { client_message_id: randomUUID(), text: 'История сохраняется' };
    const sent = await privateJson<Message>(await request('POST', path + '/messages', author, command), 200);
    const trip = await publishedTrip(reader.id, author.id);
    const group = await conversations.openTrip(reader.id, trip.id);
    const unavailable = new Error('Temporary Travel failure');
    const groups = vi.spyOn(tripAccess, 'groupAccess').mockRejectedValue(unavailable);
    const peers = vi.spyOn(tripAccess, 'activeTripPeers').mockRejectedValue(unavailable);
    try {
      expect(await privateJson(await request('GET', '/conversations', reader), 200)).toMatchObject({
        items: [{ id, can_send: true }],
        groups_unavailable: true,
        next_cursor: null,
      });
      await friendships.endFriendship(author.id, friendship);
      expect(await privateJson(await request('GET', path, reader), 200)).toMatchObject({ can_send: null, unread_count: 1 });
      expect(await privateJson(await request('GET', path + '/messages', reader), 200)).toMatchObject({ items: [visibleMessage(sent)] });
      expect(await privateJson(await request('POST', path + '/messages', author, command), 200)).toEqual(sent);
      expect(await privateJson(await request('POST', path + '/messages', author, { ...command, client_message_id: randomUUID() }), 503))
        .toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
      expect(await privateJson(await request('GET', '/conversations/' + group.id, reader), 503))
        .toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    }
    finally {
      groups.mockRestore();
      peers.mockRestore();
    }
    const recovered = await privateJson<{ items: { id: string }[] }>(await request('GET', '/conversations', reader), 200);
    expect(recovered).not.toHaveProperty('groups_unavailable');
    expect(recovered.items.map(item => item.id)).toEqual(expect.arrayContaining([id, group.id]));
  });
});

describe('Messaging storage', () => {
  it('creates one conversation per trip or canonical pair', async () => {
    const organizer = 'a1000000-0000-4000-8000-000000000001';
    const participant = 'b2000000-0000-4000-8000-000000000002';
    const trip = await publishedTrip(organizer, participant);
    const stranger = randomUUID();
    await expect(conversations.openDirect(organizer, stranger)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(conversations.openTrip(stranger, trip.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const [intake, opened, repeated] = await Promise.all([
      conversations.ensureTrip(trip.id.toUpperCase()),
      conversations.openTrip(organizer, trip.id),
      conversations.openTrip(participant.toUpperCase(), trip.id),
    ]);
    expect(opened).toMatchObject({
      id: intake,
      kind: 'trip',
      trip_id: trip.id,
      can_send: true,
    });
    expect(repeated.id).toBe(intake);

    const [fromOrganizer, fromParticipant] = await Promise.all([
      conversations.openDirect(organizer.toUpperCase(), participant),
      conversations.openDirect(participant.toUpperCase(), organizer),
    ]);
    expect(fromOrganizer).toMatchObject({ kind: 'direct', peer_id: participant, can_send: true });
    expect(fromParticipant).toMatchObject({ id: fromOrganizer.id, peer_id: organizer, can_send: true });
    expect(fromOrganizer.id).not.toBe(intake);
    expect((await conversations.list(stranger)).items).toEqual([]);
  });

  it('keeps at most one message after retry', async () => {
    const author = randomUUID();
    const reader = randomUUID();
    await friend(author, reader);
    const { id } = await conversations.openDirect(author, reader);
    const key = randomUUID();
    const [original, repeated] = await Promise.all([
      conversations.send(author, id, key, 'Один раз'),
      conversations.send(author.toUpperCase(), id.toUpperCase(), key.toUpperCase(), 'Один раз'),
    ]);
    expect(repeated).toEqual(original);
    expect(original).toMatchObject({
      id: expect.any(String),
      sender_id: author,
      text: 'Один раз',
      created_at: expect.any(String),
    });
    await expect(conversations.send(author, id, key, 'Другой текст')).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });

    const anotherAuthor = await conversations.send(reader, id, key, 'Ответ');
    expect((await conversations.history(author, id)).items).toEqual([visibleMessage(anotherAuthor), original]);
    expect(await conversations.get(reader, id)).toMatchObject({ last_message: visibleMessage(anotherAuthor), unread_count: 1 });
  });

  it('keeps the read position monotonic', async () => {
    const author = randomUUID();
    const reader = randomUUID();
    const peer = randomUUID();
    await Promise.all([friend(author, reader), friend(reader, peer)]);
    const { id } = await conversations.openDirect(author, reader);
    const { id: other } = await conversations.openDirect(reader, peer);
    const first = await conversations.send(author, id, randomUUID(), 'Первое');
    const second = await conversations.send(author, id, randomUUID(), 'Второе');
    await conversations.send(reader, id, randomUUID(), 'Моё');
    const foreign = await conversations.send(peer, other, randomUUID(), 'Другая беседа');

    expect(await conversations.get(reader, id)).toMatchObject({ unread_count: 2 });
    await expect(conversations.markRead(reader, id, foreign.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await Promise.all([
      conversations.markRead(reader, id, second.id),
      conversations.markRead(reader, id, first.id),
    ]);
    expect(await conversations.markRead(reader, id, first.id)).toEqual({ unread_count: 0, read_position: '2', latest_position: '3' });
    expect(await conversations.get(author, id)).toMatchObject({ unread_count: 1 });
    expect(await conversations.get(reader, other)).toMatchObject({ unread_count: 1 });
  });

  it('retains the direct chat after the last write grant disappears', async () => {
    const author = randomUUID();
    const reader = randomUUID();
    const stranger = randomUUID();
    const friendship = await friend(author, reader);
    const trip = await publishedTrip(author, reader);
    const { id } = await conversations.openDirect(author, reader);
    const key = randomUUID();
    const original = await conversations.send(author, id, key, 'Доступная история');

    await friendships.endFriendship(author, friendship);
    expect(await conversations.get(reader, id)).toMatchObject({ can_send: true });
    await revokeParticipation(trip.id, reader);
    expect(await conversations.openDirect(reader, author)).toMatchObject({ id, can_send: false });
    expect((await conversations.list(reader)).items).toMatchObject([{ id, can_send: false, unread_count: 1 }]);
    expect((await conversations.history(reader, id)).items).toEqual([visibleMessage(original)]);
    expect(await conversations.markRead(reader, id, original.id)).toEqual({ unread_count: 0, read_position: '1', latest_position: '1' });
    expect(await conversations.send(author, id, key, original.text)).toEqual(original);
    await expect(conversations.send(author, id, randomUUID(), 'Новая отправка')).rejects.toMatchObject({ code: 'CONVERSATION_READ_ONLY' });
    await expect(conversations.history(stranger, id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(conversations.send(stranger, id, key, original.text)).rejects.toMatchObject({ code: 'NOT_FOUND' });

    await friend(author, reader);
    expect(await conversations.openDirect(author, reader)).toMatchObject({ id, can_send: true });
    expect((await conversations.send(reader, id, randomUUID(), 'Снова пишу')).sender_id).toBe(reader);
  });

  it('hides revoked trip access and keeps completed trip history for its final roster', async () => {
    const organizer = randomUUID();
    const member = randomUUID();
    const removed = randomUUID();
    const trip = await publishedTrip(organizer, member);
    await travel.transaction(client => client.query(
      'INSERT INTO travel.trip_participants (trip_id, user_id) VALUES ($1, $2)', [trip.id, removed],
    ));
    const { id } = await conversations.openTrip(organizer, trip.id);
    const key = randomUUID();
    const original = await conversations.send(removed, id, key, 'Было разрешено');
    const answerKey = randomUUID();
    const answer = await conversations.send(organizer, id, answerKey, 'История сохраняется');
    await revokeParticipation(trip.id, removed);

    expect(await conversations.list(removed)).toEqual({ items: [], next_cursor: null });
    await expect(conversations.get(removed, id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(conversations.history(removed, id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(conversations.markRead(removed, id, answer.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(conversations.send(removed, id, key, original.text)).rejects.toMatchObject({ code: 'NOT_FOUND' });

    await recordLifecycle(travel, { userId: organizer, confirmSession: async () => {} }, trip.id, randomUUID(), trip.trip_revision_id, 'completed');
    expect(await conversations.openTrip(member, trip.id)).toMatchObject({ id, can_send: false, unread_count: 2 });
    expect((await conversations.history(member, id)).items).toEqual([visibleMessage(answer), visibleMessage(original)]);
    expect(await conversations.markRead(member, id, answer.id)).toEqual({ unread_count: 0, read_position: '2', latest_position: '2' });
    expect(await conversations.send(organizer, id, answerKey, answer.text)).toEqual(answer);
    await expect(conversations.send(member, id, randomUUID(), 'Выезд окончен')).rejects.toMatchObject({ code: 'CONVERSATION_READ_ONLY' });
    expect(await conversations.list(removed)).toEqual({ items: [], next_cursor: null });

    const old = await publishedTrip(organizer, member);
    await travel.transaction(client => client.query('UPDATE travel.trips SET lifecycle = \'completed\' WHERE id = $1', [old.id]));
    const oldChat = await conversations.ensureTrip(old.id);
    await expect(conversations.get(member, oldChat)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(conversations.get(organizer, oldChat)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('uses the available write grant and reports an unavailable required source', async () => {
    const author = randomUUID();
    const friendOnly = randomUUID();
    const participant = randomUUID();
    const friendId = await friend(author, friendOnly);
    const trip = await publishedTrip(author, participant);
    const { id: friendChat } = await conversations.openDirect(author, friendOnly);
    const { id: peerChat } = await conversations.openDirect(author, participant);
    const { id: group } = await conversations.openTrip(author, trip.id);

    const travelError = vi.spyOn(tripAccess, 'activeTripPeers').mockRejectedValue(new Error('Travel unavailable'));
    const key = randomUUID();
    try {
      const original = await conversations.send(author, friendChat, key, 'По дружбе');
      await friendships.endFriendship(author, friendId);
      await expect(conversations.send(author, friendChat, randomUUID(), 'Нужно подтверждение')).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
      await expect(conversations.openDirect(author, randomUUID())).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
      const state = {
        id: friendChat,
        can_send: null,
        last_message: visibleMessage(original),
        unread_count: 1,
      };
      expect(await conversations.get(friendOnly, friendChat)).toMatchObject(state);
      expect(await conversations.openDirect(friendOnly, author)).toMatchObject(state);
      expect((await conversations.list(friendOnly)).items).toMatchObject([state]);
      expect((await conversations.history(friendOnly, friendChat)).items).toEqual([visibleMessage(original)]);
      expect(await conversations.markRead(friendOnly, friendChat, original.id)).toEqual({ unread_count: 0, read_position: '1', latest_position: '1' });
      expect(await conversations.send(author, friendChat, key, original.text)).toEqual(original);
    }
    finally {
      travelError.mockRestore();
    }

    const socialError = vi.spyOn(friendships, 'activeFriendshipIds').mockRejectedValue(new Error('Social unavailable'));
    try {
      await expect(conversations.send(author, peerChat, randomUUID(), 'По поездке')).resolves.toMatchObject({ text: 'По поездке' });
      await expect(conversations.send(author, friendChat, randomUUID(), 'Нужно подтверждение')).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
      await expect(conversations.openDirect(author, randomUUID())).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
      const state = { id: friendChat, can_send: null, unread_count: 0 };
      expect(await conversations.get(friendOnly, friendChat)).toMatchObject(state);
      expect(await conversations.openDirect(friendOnly, author)).toMatchObject(state);
      expect((await conversations.list(friendOnly)).items).toMatchObject([state]);
    }
    finally {
      socialError.mockRestore();
    }

    const rosterError = vi.spyOn(tripAccess, 'groupAccess').mockRejectedValue(new Error('Travel unavailable'));
    try {
      await expect(conversations.history(author, group)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
      const degraded = await conversations.list(author);
      expect(degraded).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({ id: friendChat, can_send: false }),
          expect.objectContaining({ id: peerChat, can_send: true }),
        ]),
        groups_unavailable: true,
        next_cursor: null,
      });
      expect(degraded.items).toHaveLength(2);
    }
    finally {
      rosterError.mockRestore();
    }
    const restored = await conversations.list(author);
    expect(restored.items.map(chat => chat.id)).toContain(group);
    expect(restored).not.toHaveProperty('groups_unavailable');
  });

  it.each(['Travel', 'Social'] as const)('uses an available direct write grant while %s remains pending', async (owner) => {
    const author = randomUUID();
    const reader = randomUUID();
    if (owner === 'Travel') {
      await friend(author, reader);
    }
    else {
      await publishedTrip(author, reader);
    }
    const { id } = await conversations.openDirect(author, reader);
    let reject!: (error: Error) => void;
    const deferred = new Promise<never>((_, onReject) => {
      reject = onReject;
    });
    const stall = owner === 'Travel'
      ? vi.spyOn(tripAccess, 'activeTripPeers').mockReturnValue(deferred)
      : vi.spyOn(friendships, 'activeFriendshipIds').mockReturnValue(deferred);
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      reject(new Error('Delayed owner failure'));
    }, 1000);
    try {
      const sent = await conversations.send(author, id, randomUUID(), 'Подтверждённое право');
      expect(timedOut).toBe(false);
      expect((await conversations.history(reader, id)).items).toEqual([visibleMessage(sent)]);
    }
    finally {
      clearTimeout(deadline);
      reject(new Error('Delayed owner failure'));
      stall.mockRestore();
    }
  });

  it('lets an admitted send finish when a retry observes revocation', async () => {
    const organizer = randomUUID();
    const sender = randomUUID();
    const lateMember = randomUUID();
    const trip = await publishedTrip(organizer, sender);
    const { id } = await conversations.openTrip(organizer, trip.id);
    const key = randomUUID();
    let accepted!: () => void;
    let resume!: () => void;
    const checked = new Promise<void>((resolve) => {
      accepted = resolve;
    });
    const paused = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const groupSendSnapshot = tripAccess.groupSendSnapshot.bind(tripAccess);
    const delay = vi.spyOn(tripAccess, 'groupSendSnapshot').mockImplementationOnce(async (actor, tripId) => {
      const decision = await groupSendSnapshot(actor, tripId);
      accepted();
      await paused;
      return decision;
    });

    try {
      const send = conversations.send(sender, id, key, 'Успел до исключения');
      await checked;
      await revokeParticipation(trip.id, sender);
      await addParticipant(trip.id, lateMember);
      await expect(conversations.send(sender, id, key, 'Успел до исключения')).rejects.toMatchObject({ code: 'NOT_FOUND' });
      resume();
      const saved = await send;
      expect((await conversations.history(organizer, id)).items).toEqual([visibleMessage(saved)]);
      expect((await notificationFacts.pending()).filter(fact => fact.message_id === saved.id))
        .toMatchObject([{ conversation_id: id, recipient_user_id: organizer, participant_id: null }]);
    }
    finally {
      resume();
      delay.mockRestore();
    }
  });

  it('validates message input before storing it', async () => {
    const author = randomUUID();
    const reader = randomUUID();
    await friend(author, reader);
    const { id } = await conversations.openDirect(author, reader);
    const key = randomUUID();
    await expect(conversations.send(author, id, key + '\n', 'Текст')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(conversations.send(author, id, key, ' ')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(conversations.send(author, id, key, '\uD800')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    const text = '🥾'.repeat(2000);
    await expect(conversations.send(author, id, key, text + '🥾')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await conversations.send(author, id, key, ' ' + text + ' ')).toMatchObject({ text });
  });

  it('pages timestamp ties in message order and binds the cursor to its conversation', async () => {
    const author = randomUUID();
    const reader = randomUUID();
    const { id: tripId } = await publishedTrip(author, reader);
    const { id } = await conversations.openTrip(author, tripId);
    const ids = await messaging.transaction(async (client) => {
      await client.query('UPDATE messaging.conversations SET last_message_position = 51 WHERE id = $1', [id]);
      const { rows } = await client.query<{ id: string }>(
        `WITH inserted AS (
           INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text, created_at)
           SELECT $1, n, $2, gen_random_uuid(), n::text, '2030-01-01 10:00 UTC'
           FROM generate_series(1, 51) AS n RETURNING id, position
         )
         SELECT id FROM inserted ORDER BY position DESC`,
        [id, author],
      );
      return rows.map(row => row.id);
    });
    const first = await conversations.history(reader, id);
    expect(first.items.map(message => message.id)).toEqual(ids.slice(0, 50));
    expect(first.next_cursor).toEqual(expect.any(String));
    const second = await conversations.history(reader, id, first.next_cursor!);
    expect(second.items.map(message => message.id)).toEqual(ids.slice(50));
    expect(second.next_cursor).toBeNull();

    const { id: otherTrip } = await publishedTrip(author, reader);
    const { id: other } = await conversations.openTrip(author, otherTrip);
    await expect(conversations.history(reader, other, first.next_cursor!)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('fills a list page past hidden candidates without leaking them through pagination', async () => {
    const organizer = randomUUID();
    const otherOrganizer = randomUUID();
    const hiddenId = 'f0000000-0000-4000-8000-000000000052';
    const tripIds = await travel.transaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `WITH inserted AS (
           INSERT INTO travel.trips (owner_user_id, created_by_user_id, title, lifecycle)
           SELECT CASE WHEN n = 52 THEN $2::uuid ELSE $1::uuid END, $1, 'List fixture', 'completed'
           FROM generate_series(1, 52) AS n RETURNING id, owner_user_id
         ), audits AS (
           INSERT INTO travel.trip_audit_events (trip_id, action)
           SELECT id, 'trip.lifecycle.completed' FROM inserted RETURNING id, trip_id
         ), snapshot AS (
           INSERT INTO travel.trip_chat_roster_snapshots (trip_id, audit_event_id, organizer_user_id)
           SELECT t.id, audits.id, t.owner_user_id FROM inserted t JOIN audits ON audits.trip_id = t.id
           RETURNING trip_id, organizer_user_id
         )
         SELECT trip_id AS id FROM snapshot ORDER BY organizer_user_id = $2, trip_id`,
        [organizer, otherOrganizer],
      );
      return rows.map(row => row.id);
    });
    const ids = await messaging.transaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `WITH inserted AS (
           INSERT INTO messaging.conversations (id, kind, trip_id, created_at)
           SELECT ('f0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'trip', trip_id, '2030-01-01 11:00 UTC'
           FROM unnest($1::uuid[]) WITH ORDINALITY AS trip(trip_id, n)
           RETURNING id
         )
         SELECT id FROM inserted ORDER BY id DESC`,
        [tripIds],
      );
      return rows.map(row => row.id);
    });
    const hidden = (await conversations.list(otherOrganizer)).items.map(chat => chat.id);
    expect(hidden).toEqual([hiddenId]);
    const visible = ids.filter(id => id !== hiddenId);

    const first = await conversations.list(organizer);
    expect(first.items.map(chat => chat.id)).toEqual(visible.slice(0, 50));
    expect(first.items.every(chat => !chat.can_send && chat.unread_count === 0)).toBe(true);
    expect(first.next_cursor).toEqual(expect.any(String));
    const second = await conversations.list(organizer, first.next_cursor!);
    expect(second.items.map(chat => chat.id)).toEqual(visible.slice(50));
    expect(second.next_cursor).toBeNull();
    await expect(conversations.list(otherOrganizer, first.next_cursor!)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });

    const peer = randomUUID();
    await friend(organizer, peer);
    const direct = await conversations.openDirect(organizer, peer);
    const rosterError = vi.spyOn(tripAccess, 'groupAccess').mockRejectedValue(new Error('Travel unavailable'));
    try {
      expect(await conversations.list(organizer)).toEqual({
        items: [direct],
        groups_unavailable: true,
        next_cursor: null,
      });
    }
    finally {
      rosterError.mockRestore();
    }
  });
});

it('lists accessible conversations behind 1,500 unrelated trip conversations', async () => {
  const viewer = await actor();
  const peer = randomUUID();
  const organizer = randomUUID();
  await friend(viewer.id, peer);
  const direct = await conversations.openDirect(viewer.id, peer);
  const firstTrip = await publishedTrip(viewer.id);
  const active = await conversations.openTrip(viewer.id, firstTrip.id);
  const secondTrip = await publishedTrip(organizer, viewer.id);
  const completed = await conversations.openTrip(viewer.id, secondTrip.id);
  await recordLifecycle(travel, { userId: organizer, confirmSession: async () => {} }, secondTrip.id, randomUUID(), secondTrip.trip_revision_id, 'completed');
  const { rows } = await travel.transaction(client => client.query<{ trip_id: string }>(
    `WITH trips AS (
       INSERT INTO travel.trips (owner_user_id, created_by_user_id, title, lifecycle)
       SELECT $1, $1, 'Unrelated trip', 'completed' FROM generate_series(1, 1500)
       RETURNING id
     ), audits AS (
       INSERT INTO travel.trip_audit_events (trip_id, action)
       SELECT id, 'trip.lifecycle.completed' FROM trips RETURNING trip_id, id
     )
     INSERT INTO travel.trip_chat_roster_snapshots (trip_id, audit_event_id, organizer_user_id)
     SELECT trip_id, id, $1 FROM audits RETURNING trip_id`,
    [organizer],
  ));
  await messaging.transaction(client => client.query(
    `INSERT INTO messaging.conversations (kind, trip_id, created_at)
     SELECT 'trip', trip_id, '2040-01-01 11:00 UTC'
     FROM unnest($1::uuid[]) AS trip(trip_id)`,
    [rows.map(row => row.trip_id)],
  ));

  const page = await privateJson<{ items: unknown[]; next_cursor: string | null }>(await request('GET', '/conversations', viewer), 200);
  expect(page.items).toHaveLength(3);
  expect(page.items).toEqual(expect.arrayContaining([direct, active, { ...completed, can_send: false }]));
  expect(page.next_cursor).toBeNull();

  await conversations.send(peer, direct.id, randomUUID(), 'Новое личное');
  const groupAccess = vi.spyOn(tripAccess, 'groupAccess');
  try {
    expect(await privateJson(await request('GET', '/conversations/unread-count', viewer), 200)).toEqual({ unread_count: 1 });
    expect(groupAccess).not.toHaveBeenCalled();
  }
  finally {
    groupAccess.mockRestore();
  }
});
