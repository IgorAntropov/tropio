import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import process from 'node:process';
import type { NestNodeApplication } from '@nestjs/platform-node';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import WebSocket from 'ws';
import { createApplication } from '../src/create-application.js';
import { IdentityDatabase } from '../src/identity/identity-database.js';
import type { IdentityMail } from '../src/identity/identity.config.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { MessagingDatabase } from '../src/messaging/messaging-database.js';
import { SocialFriendships } from '../src/social/friendships.js';
import { TripChatAccess } from '../src/travel/trip-chat-access.js';
import { TravelDatabase } from '../src/travel/travel-database.js';

let app: NestNodeApplication | undefined;
let identity: IdentityDatabase;
let travel: TravelDatabase;
let tripAccess: TripChatAccess;
let origin: string;

const browserOrigin = 'http://127.0.0.1:3000';
const password = 'Test-password-535!';
const mail: IdentityMail[] = [];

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

function publishedTrip(organizer: string, participant: string) {
  return travel.transaction(async (client) => {
    const { rows } = await client.query<{ id: string; trip_revision_id: string }>(
      `INSERT INTO travel.trips (owner_user_id, created_by_user_id, title, visibility)
       VALUES ($1, $1, 'Messaging fixture', 'public') RETURNING id, trip_revision_id`,
      [organizer],
    );
    const trip = rows[0]!;
    const operation = await client.query<{ id: string }>(
      `INSERT INTO travel.route_operations (trip_id, initiator_user_id, kind, status, expected_trip_revision_id,
         idempotency_key, request_fingerprint, created_at, manifest_sealed_at, finished_at, deadline_at, result_trip_revision_id)
       VALUES ($1, $2, 'publish', 'succeeded', $3, gen_random_uuid(), 'fixture', statement_timestamp(),
         statement_timestamp(), statement_timestamp(), statement_timestamp() + interval '1 minute', $3)
       RETURNING id`,
      [trip.id, organizer, trip.trip_revision_id],
    );
    const publication = await client.query<{ publication_id: string }>(
      `INSERT INTO travel.trip_versions (trip_id, trip_version, operation_id, snapshot)
       VALUES ($1, 1, $2, '{}') RETURNING publication_id`,
      [trip.id, operation.rows[0]!.id],
    );
    await client.query('UPDATE travel.trips SET publication_id = $2 WHERE id = $1', [trip.id, publication.rows[0]!.publication_id]);
    const roster = await client.query<{ participant_entry_id: string }>(
      'INSERT INTO travel.trip_participants (trip_id, user_id) VALUES ($1, $2) RETURNING id AS participant_entry_id',
      [trip.id, participant],
    );
    return { ...trip, participantEntryId: roster.rows[0]!.participant_entry_id };
  });
}

function revokeParticipation(tripId: string, participant: string) {
  return travel.transaction(client => client.query(
    'UPDATE travel.trip_participants SET status = \'removed\' WHERE trip_id = $1 AND user_id = $2',
    [tripId, participant],
  ));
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
  identity = app.get(IdentityDatabase);
  travel = app.get(TravelDatabase);
  tripAccess = app.get(TripChatAccess);
});

afterAll(async () => {
  await app?.close();
});

const sockets = new Set<WebSocket>();

function openSocket(headers: Record<string, string | undefined>) {
  const socket = new WebSocket(origin.replace(/^http/, 'ws') + '/api/v1/conversations/socket', { headers });
  sockets.add(socket);
  return socket;
}

async function connect(reader: Actor) {
  const socket = openSocket({ cookie: reader.cookie, origin: browserOrigin });
  const closed = new Promise<number>(resolve => socket.once('close', resolve));
  const events: unknown[] = [];
  let receive: ((event: unknown) => void) | undefined;
  socket.on('message', (data) => {
    const event: unknown = JSON.parse(String(data));
    if (receive) {
      const deliver = receive;
      receive = undefined;
      deliver(event);
    }
    else {
      events.push(event);
    }
  });
  await once(socket, 'open');

  return {
    socket,
    closed,
    async next() {
      if (events.length) {
        return events.shift();
      }
      return Promise.race([
        new Promise<unknown>((resolve) => {
          receive = resolve;
        }),
        closed.then((code) => {
          throw new Error('Socket closed before event: ' + code);
        }),
      ]);
    },
    command(type: 'subscribe' | 'unsubscribe', conversationId: string) {
      socket.send(JSON.stringify({ type, conversation_id: conversationId }));
    },
  };
}

afterEach(async () => {
  await Promise.all([...sockets].map(async (socket) => {
    if (socket.readyState !== WebSocket.CLOSED) {
      const close = new Promise(resolve => socket.once('close', resolve));
      socket.terminate();
      await close;
    }
  }));
  sockets.clear();
  vi.restoreAllMocks();
});

function access(id: string, canRead: boolean, canSend: boolean | null) {
  return {
    type: 'access.changed',
    conversation_id: id,
    can_read: canRead,
    can_send: canSend,
  };
}

async function fixture() {
  const organizer = await actor();
  const reader = await actor();
  const trip = await publishedTrip(organizer.id, reader.id);
  const { id } = await privateJson<{ id: string }>(await request('POST', '/conversations/trip', organizer, { trip_id: trip.id }), 200);
  return {
    organizer,
    reader,
    trip,
    id,
    path: '/conversations/' + id,
  };
}

async function subscribe(reader: Actor, id: string) {
  const client = await connect(reader);
  client.command('subscribe', id);
  expect(await client.next()).toEqual(access(id, true, true));
  return client;
}

function sendMessage(path: string, organizer: Actor, text = 'Сообщение') {
  return request('POST', path + '/messages', organizer, { client_message_id: randomUUID(), text });
}

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
}

async function reachBarrier(barrier: Promise<void>) {
  const timeout = new AbortController();
  try {
    await Promise.race([
      barrier,
      delay(2_000, undefined, { signal: timeout.signal }).then(() => {
        throw new Error('Recipient access check did not reach the barrier');
      }),
    ]);
  }
  finally {
    timeout.abort();
  }
}

describe('Messaging WebSocket', () => {
  it('sends receipt updates only to the subscribed author and suppresses repeated acknowledgements', async () => {
    const { organizer, reader, id, path } = await fixture();
    const [authorClient, readerClient] = await Promise.all([subscribe(organizer, id), subscribe(reader, id)]);
    const sent = await privateJson<Message>(await sendMessage(path, organizer), 200);
    expect(await authorClient.next()).toEqual({ type: 'message.created', conversation_id: id, message: sent });
    expect(await readerClient.next()).toEqual({ type: 'message.created', conversation_id: id, message: visibleMessage(sent) });
    const acknowledge = () => request('POST', path + '/delivered', reader, { message_ids: [sent.id] });
    const update = { type: 'conversation.receipts_changed', conversation_id: id };
    expect((await acknowledge()).status).toBe(204);
    expect(await authorClient.next()).toEqual(update);
    expect((await acknowledge()).status).toBe(204);
    expect((await request('PUT', path + '/read', reader, { through_message_id: sent.id })).status).toBe(200);
    expect(await authorClient.next()).toEqual(update);
    const next = await privateJson<Message>(await sendMessage(path, organizer), 200);
    expect(await authorClient.next()).toEqual({ type: 'message.created', conversation_id: id, message: next });
    expect(await readerClient.next()).toEqual({ type: 'message.created', conversation_id: id, message: visibleMessage(next) });
  });

  it('rechecks the author’s access before sending a receipt update', async () => {
    const { organizer, reader, id, path, trip } = await fixture();
    const client = await subscribe(reader, id);
    const sent = await privateJson<Message>(await sendMessage(path, reader), 200);
    expect(await client.next()).toEqual({ type: 'message.created', conversation_id: id, message: sent });
    await revokeParticipation(trip.id, reader.id);
    expect((await request('POST', path + '/delivered', organizer, { message_ids: [sent.id] })).status).toBe(204);
    expect(await client.next()).toEqual(access(id, false, false));
  });

  it('saves replies with a scoped quotation and delivers the same reply after retry', async () => {
    const { organizer, reader, id, path } = await fixture();
    const other = await fixture();
    const original = await privateJson<Message>(await sendMessage(path, organizer, '🗺'.repeat(162)), 200);
    const otherMessage = await privateJson<Message>(await sendMessage(other.path, other.organizer), 200);
    const client = await subscribe(organizer, id);
    const command = { client_message_id: randomUUID(), text: 'Увидимся', reply_to_message_id: original.id };
    const reply = await privateJson<Message>(await request('POST', path + '/messages', reader, command), 200);
    const reply_to = { message_id: original.id, sender_id: organizer.id, text: '🗺'.repeat(159) + '…' };
    expect(reply).toMatchObject({ reply_to });
    expect(await client.next()).toEqual({ type: 'message.created', conversation_id: id, message: { ...visibleMessage(reply), reply_to } });
    expect(await privateJson(await request('POST', path + '/messages', reader, command), 200)).toEqual(reply);
    expect(await privateJson(await request('POST', path + '/messages', reader, { ...command, reply_to_message_id: undefined }), 409))
      .toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(await privateJson(await request('POST', path + '/messages', reader, {
      ...command,
      client_message_id: randomUUID(),
      reply_to_message_id: otherMessage.id,
    }), 404)).toMatchObject({ code: 'NOT_FOUND' });
    for (const endpoint of ['/messages', '/messages/around/' + reply.id]) {
      expect(await privateJson(await request('GET', path + endpoint, organizer), 200))
        .toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: reply.id, reply_to })]) });
    }
    expect(await privateJson(await request('POST', path + '/messages/search', reader, { q: command.text }), 200))
      .toMatchObject({
        items: [expect.objectContaining({ id: reply.id, reply_to })],
        authors: { [organizer.id]: { id: organizer.id } },
      });
    const later = await privateJson<Message>(await sendMessage(path, reader), 200);
    expect(await client.next()).toEqual({ type: 'message.created', conversation_id: id, message: visibleMessage(later) });
  }, 30_000);

  it('sets, replaces and removes a reaction atomically without sending a message', async () => {
    const { organizer, reader, id, path, trip } = await fixture();
    const outsider = await actor();
    const message = await privateJson<Message>(await sendMessage(path, organizer), 200);
    const client = await subscribe(organizer, id);
    const item = path + '/messages/' + message.id;
    const endpoint = item + '/reaction';
    const batch = path + '/reactions?message_ids=' + [message.id, message.id].join(',');
    const totals = (own_emoji: string | null, items: { emoji: string; count: number }[]) => ({ message_id: message.id, own_emoji, items });
    const events = { type: 'message.reactions_changed', conversation_id: id, message_id: message.id };
    const before = await privateJson(await request('GET', path, reader), 200);
    expect(await privateJson(await request('PUT', endpoint, reader, { emoji: '👍🏽' }), 200))
      .toEqual(totals('👍🏽', [{ emoji: '👍🏽', count: 1 }]));
    expect(await client.next()).toEqual(events);
    expect(await privateJson(await request('PUT', endpoint, reader, { emoji: '👍🏽' }), 200))
      .toEqual(totals('👍🏽', [{ emoji: '👍🏽', count: 1 }]));
    expect(await privateJson(await request('GET', batch, organizer), 200)).toEqual({
      items: [totals(null, [{ emoji: '👍🏽', count: 1 }])],
    });
    expect(await privateJson(await request('GET', item + '/reactions', organizer), 200))
      .toMatchObject({ items: [{ user_id: reader.id, emoji: '👍🏽', identity: { id: reader.id } }], next_cursor: null });
    expect(await privateJson(await request('PUT', endpoint, reader, { emoji: '👍👍' }), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await privateJson(await request('GET', item + '/reactions', outsider), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await privateJson(await request('PUT', endpoint, reader, { emoji: '❤️' }), 200))
      .toEqual(totals('❤️', [{ emoji: '❤️', count: 1 }]));
    expect(await client.next()).toEqual(events);
    expect(await privateJson(await request('PUT', endpoint, reader, { emoji: null }), 200))
      .toEqual(totals(null, []));
    expect(await client.next()).toEqual(events);
    expect(await privateJson(await request('GET', path, reader), 200)).toEqual(before);
    expect((await app!.get(MessagingDatabase).transaction(db => db.query(
      'SELECT 1 FROM messaging.chat_notification_facts WHERE conversation_id = $1 AND message_id = $2',
      [id, message.id],
    ))).rowCount).toBe(1);
    const later = await privateJson<Message>(await sendMessage(path, reader), 200);
    expect(await client.next()).toEqual({ type: 'message.created', conversation_id: id, message: visibleMessage(later) });
    await revokeParticipation(trip.id, reader.id);
    expect(await privateJson(await request('GET', batch, reader), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await privateJson(await request('PUT', endpoint, reader, { emoji: '👍' }), 404)).toMatchObject({ code: 'NOT_FOUND' });
  }, 30_000);

  it('keeps reaction details readable after friendship ends and rejects changes', async () => {
    const [author, reader] = await Promise.all([actor(), actor()]);
    const friendships = app!.get(SocialFriendships);
    const friendshipId = randomUUID();
    await friendships.seedFriendshipPeriod(author.id, reader.id, { friendshipId, requestId: randomUUID() });
    const { id } = await privateJson<{ id: string }>(await request('POST', '/conversations/direct', author, { peer_id: reader.id }), 200);
    const path = '/conversations/' + id;
    const message = await privateJson<Message>(await sendMessage(path, author), 200);
    const target = path + '/messages/' + message.id;
    await privateJson(await request('PUT', target + '/reaction', reader, { emoji: '🥾' }), 200);
    await friendships.endFriendship(author.id, friendshipId);
    expect(await privateJson(await request('GET', path + '/reactions?message_ids=' + message.id, reader), 200))
      .toMatchObject({ items: [{ own_emoji: '🥾', items: [{ emoji: '🥾', count: 1 }] }] });
    expect(await privateJson(await request('GET', target + '/reactions', reader), 200))
      .toMatchObject({ items: [{ user_id: reader.id, emoji: '🥾' }] });
    expect(await privateJson(await request('PUT', target + '/reaction', reader, { emoji: null }), 403))
      .toMatchObject({ code: 'CONVERSATION_READ_ONLY' });
    expect(await privateJson(await request('PUT', path + '/messages/' + randomUUID() + '/reaction', reader, { emoji: '🥾' }), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
  }, 30_000);

  it('keeps one reaction during concurrent replacements and scopes actor pagination', async () => {
    const { organizer, reader, id, path } = await fixture();
    const message = await privateJson<Message>(await sendMessage(path, organizer), 200);
    const target = path + '/messages/' + message.id;
    const choices = ['🥾', '🧭'];
    await Promise.all(choices.map(async (emoji) => {
      expect(await privateJson(await request('PUT', target + '/reaction', reader, { emoji }), 200))
        .toMatchObject({ message_id: message.id, own_emoji: emoji, items: [{ emoji, count: 1 }] });
    }));
    const { items: [persisted] } = await privateJson<{ items: { own_emoji: string; items: { emoji: string; count: number }[] }[] }>(
      await request('GET', path + '/reactions?message_ids=' + message.id, reader), 200,
    );
    expect(choices).toContain(persisted!.own_emoji);
    expect(persisted!.items).toEqual([{ emoji: persisted!.own_emoji, count: 1 }]);

    await app!.get(MessagingDatabase).transaction(db => db.query(
      `INSERT INTO messaging.message_reactions (conversation_id, message_id, user_id, emoji)
       SELECT $1, $2, gen_random_uuid(), '❤️' FROM generate_series(1, 51)`,
      [id, message.id],
    ));
    const encoded = encodeURIComponent('❤️');
    type Page = { items: { user_id: string; emoji: string }[]; next_cursor: string | null };
    const first = await privateJson<Page>(await request('GET', target + '/reactions?emoji=' + encoded, reader), 200);
    expect(first.items).toHaveLength(50);
    expect(first.next_cursor).toBeTypeOf('string');
    const cursor = '&cursor=' + first.next_cursor;
    const second = await privateJson<Page>(await request('GET', target + '/reactions?emoji=' + encoded + cursor, reader), 200);
    expect(second).toMatchObject({ items: [{ emoji: '❤️' }], next_cursor: null });
    expect(first.items.some(item => item.user_id === second.items[0]?.user_id)).toBe(false);
    expect(await privateJson(await request('GET', target + '/reactions?emoji=' + encoded + cursor, organizer), 400))
      .toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await privateJson(await request('GET', target + '/reactions?emoji=' + encodeURIComponent('🧭') + cursor, reader), 400))
      .toMatchObject({ code: 'INVALID_REQUEST' });
  }, 30_000);

  it('sends the client message ID exclusively to its author over REST and WebSocket', async () => {
    const { organizer, reader, id, path } = await fixture();
    const [authorSocket, readerSocket] = await Promise.all([subscribe(organizer, id), subscribe(reader, id)]);
    const command = { client_message_id: randomUUID(), text: 'Повторяемая отправка' };
    const saved = await privateJson<Message>(await request('POST', path + '/messages', organizer, command), 200);
    expect(saved).toMatchObject({ client_message_id: command.client_message_id });
    expect(await authorSocket.next()).toMatchObject({ message: { client_message_id: command.client_message_id } });
    expect(await readerSocket.next()).not.toHaveProperty('message.client_message_id');

    const authorHistory = await privateJson<{ items: Message[] }>(await request('GET', path + '/messages', organizer), 200);
    const readerHistory = await privateJson<{ items: Message[] }>(await request('GET', path + '/messages', reader), 200);
    expect(authorHistory.items[0]).toHaveProperty('client_message_id', command.client_message_id);
    expect(readerHistory.items[0]).not.toHaveProperty('client_message_id');
  });

  it('delivers the persisted REST representation once when a send is retried', async () => {
    const { organizer, reader, id, path } = await fixture();
    const client = await connect(reader);
    client.command('subscribe', id);
    expect(await client.next()).toEqual(access(id, true, true));

    const command = { client_message_id: randomUUID(), text: 'Сообщение' };
    const sent = await privateJson<Message>(await request('POST', path + '/messages', organizer, command), 200);
    expect(sent.created_at).toMatch(/\.\d{6}Z$/u);
    expect(await client.next()).toEqual({ type: 'message.created', conversation_id: id, message: visibleMessage(sent) });
    expect(await privateJson(await request('POST', path + '/messages', organizer, command), 200)).toEqual(sent);

    const next = await privateJson<Message>(await request('POST', path + '/messages', organizer, {
      client_message_id: randomUUID(),
      text: 'Новое сообщение',
    }), 200);
    expect(await client.next()).toEqual({ type: 'message.created', conversation_id: id, message: visibleMessage(next) });
  });

  it.each(['before', 'after'] as const)('rechecks active recipients immediately before queued delivery when revocation commits %s authorization', async (order) => {
    const { organizer, reader, trip, id, path } = await fixture();
    const client = await subscribe(reader, id);
    const entered = gate();
    const released = gate();
    const original = tripAccess.groupAccess.bind(tripAccess);
    let held = false;
    const spy = vi.spyOn(tripAccess, 'groupAccess').mockImplementation(async (userId, tripIds) => {
      if (held || userId !== reader.id || !tripIds.includes(trip.id)) {
        return original(userId, tripIds);
      }
      held = true;
      if (order === 'before') {
        entered.open();
        await released.wait;
        return original(userId, tripIds);
      }
      const result = await original(userId, tripIds);
      entered.open();
      await released.wait;
      return result;
    });

    const delivery = sendMessage(path, organizer);
    try {
      await reachBarrier(entered.wait);
      await revokeParticipation(trip.id, reader.id);
    }
    finally {
      released.open();
      await delivery;
      spy.mockRestore();
    }

    const sent = await privateJson<Message>(await delivery, 200);
    if (order === 'after') {
      expect(await client.next()).toEqual({ type: 'message.created', conversation_id: id, message: visibleMessage(sent) });
      await privateJson(await sendMessage(path, organizer, 'После отзыва'), 200);
    }
    expect(await client.next()).toEqual(access(id, false, false));
  });

  it('updates the live subscription after the organizer removes a roster member', async () => {
    const { organizer, reader, trip, id } = await fixture();
    const client = await subscribe(reader, id);
    const removed = await request('PUT', '/trips/' + trip.id + '/roster/' + trip.participantEntryId, organizer, {
      action: 'remove',
    });
    expect(removed.status, await removed.text()).toBe(204);
    expect(await client.next()).toEqual(access(id, false, false));
  });

  it('rechecks when a roster change commits during the initial subscription', async () => {
    const { organizer, reader, trip, id } = await fixture();
    const client = await connect(reader);
    const checked = gate();
    const released = gate();
    const original = tripAccess.groupAccess.bind(tripAccess);
    const spy = vi.spyOn(tripAccess, 'groupAccess').mockImplementation(async (userId, tripIds) => {
      const rights = await original(userId, tripIds);
      if (userId === reader.id && tripIds.includes(trip.id)) {
        checked.open();
        await released.wait;
      }
      return rights;
    });

    client.command('subscribe', id);
    try {
      await reachBarrier(checked.wait);
      const removed = await request('PUT', '/trips/' + trip.id + '/roster/' + trip.participantEntryId, organizer, {
        action: 'remove',
      });
      expect(removed.status, await removed.text()).toBe(204);
    }
    finally {
      released.open();
      spy.mockRestore();
    }
    expect(await client.next()).toEqual(access(id, true, true));
    expect(await client.next()).toEqual(access(id, false, false));
  });

  it('keeps the subscription readable when the trip ends', async () => {
    const { organizer, reader, trip, id, path } = await fixture();
    const client = await subscribe(reader, id);
    const sent = await privateJson<Message>(await sendMessage(path, organizer), 200);
    expect(await client.next()).toEqual({ type: 'message.created', conversation_id: id, message: visibleMessage(sent) });

    const completed = await request('POST', '/trips/' + trip.id + '/complete', organizer, {
      trip_revision_id: trip.trip_revision_id,
    }, { 'idempotency-key': randomUUID() });
    expect(completed.status, await completed.text()).toBe(200);
    expect(await client.next()).toEqual(access(id, true, false));
    expect(await privateJson(await request('GET', path + '/messages', reader), 200)).toMatchObject({ items: [visibleMessage(sent)] });
  });

  it('updates both direct subscriptions when friendship access changes', async () => {
    const author = await actor();
    const reader = await actor();
    const friendships = app!.get(SocialFriendships);
    const friendshipId = randomUUID();
    await friendships.seedFriendshipPeriod(author.id, reader.id, { friendshipId, requestId: randomUUID() });
    const { id } = await privateJson<{ id: string }>(
      await request('POST', '/conversations/direct', author, { peer_id: reader.id }), 200,
    );
    const path = '/conversations/' + id;
    const authorClient = await subscribe(author, id);
    const readerClient = await subscribe(reader, id);
    const sent = await privateJson<Message>(await sendMessage(path, author), 200);
    expect(await authorClient.next()).toEqual({ type: 'message.created', conversation_id: id, message: sent });
    expect(await readerClient.next()).toEqual({ type: 'message.created', conversation_id: id, message: visibleMessage(sent) });

    await friendships.endFriendship(author.id, friendshipId);
    for (const client of [authorClient, readerClient]) {
      expect(await client.next()).toEqual(access(id, true, false));
    }
    expect(await privateJson(await request('GET', path + '/messages', reader), 200)).toMatchObject({ items: [visibleMessage(sent)] });
  });

  it('stops delivery to a revoked session', async () => {
    const { organizer, reader, id, path } = await fixture();
    const client = await subscribe(reader, id);

    expect((await request('POST', '/auth/logout', reader)).status).toBe(204);
    expect(await client.closed).toBe(1008);

    await privateJson(await sendMessage(path, organizer), 200);
    await expect(client.next()).rejects.toThrow('Socket closed before event: 1008');
  });

  it('closes an idle connection if logout commits during upgrade', async () => {
    const reader = await actor();
    const checked = gate();
    const released = gate();
    const sessions = app!.get(IdentityService);
    const original = sessions.authenticate.bind(sessions);
    const spy = vi.spyOn(sessions, 'authenticate').mockImplementationOnce(async (token) => {
      const actorId = await original(token);
      checked.open();
      await released.wait;
      return actorId;
    });
    const socket = openSocket({ cookie: reader.cookie, origin: browserOrigin });
    const closed = new Promise<number>(resolve => socket.once('close', resolve));

    try {
      await reachBarrier(checked.wait);
      expect((await request('POST', '/auth/logout', reader)).status).toBe(204);
    }
    finally {
      released.open();
      spy.mockRestore();
    }
    expect(await closed).toBe(1008);
  });

  it('does not deliver to a session that expired after subscription', async () => {
    const { organizer, reader, id, path } = await fixture();
    const client = await subscribe(reader, id);
    await identity.transaction(db => db.query(
      `UPDATE identity.sessions
       SET created_at = statement_timestamp() - interval '1 minute', expires_at = statement_timestamp()
       WHERE user_id = $1`,
      [reader.id],
    ));
    await privateJson(await sendMessage(path, organizer), 200);

    expect(await client.closed).toBe(1008);
    await expect(client.next()).rejects.toThrow('Socket closed before event: 1008');
  });

  it('does not deliver when the session is revoked during the recipient access check', async () => {
    const { organizer, reader, trip, id, path } = await fixture();
    const client = await subscribe(reader, id);
    const checked = gate();
    const released = gate();
    const original = tripAccess.groupAccess.bind(tripAccess);
    const spy = vi.spyOn(tripAccess, 'groupAccess').mockImplementation(async (userId, tripIds) => {
      const rights = await original(userId, tripIds);
      if (userId === reader.id && tripIds.includes(trip.id)) {
        checked.open();
        await released.wait;
      }
      return rights;
    });

    try {
      await privateJson(await sendMessage(path, organizer), 200);
      await reachBarrier(checked.wait);
      expect((await request('POST', '/auth/logout', reader)).status).toBe(204);
    }
    finally {
      released.open();
      spy.mockRestore();
    }
    expect(await client.closed).toBe(1008);
    await expect(client.next()).rejects.toThrow('Socket closed before event: 1008');
  });

  it.each([
    { name: 'foreign Origin', headers: { origin: 'https://unrelated.example.test' }, status: 403 },
    { name: 'missing Origin', headers: {}, status: 403 },
  ])('refuses a connection with $name even when the session is valid', async ({ headers, status }) => {
    const reader = await actor();
    const client = openSocket({ cookie: reader.cookie, ...headers });
    await expect(once(client, 'open')).rejects.toThrow('Unexpected server response: ' + status);
  });

  it('refuses a connection without a session', async () => {
    await expect(once(openSocket({ origin: browserOrigin }), 'open')).rejects.toThrow('Unexpected server response: 401');
  });

  it('uses REST for missed history after reconnecting and resumes live delivery', async () => {
    const { organizer, reader, id, path } = await fixture();
    const client = await subscribe(reader, id);
    client.socket.close(1000);
    expect(await client.closed).toBe(1000);
    const command = { client_message_id: randomUUID(), text: 'Пропущенное сообщение' };
    const missed = await privateJson<Message>(await request('POST', path + '/messages', organizer, command), 200);

    const reconnected = await subscribe(reader, id);
    expect(await privateJson(await request('GET', path + '/messages', reader), 200)).toMatchObject({ items: [visibleMessage(missed)] });
    expect(await privateJson(await request('POST', path + '/messages', organizer, command), 200)).toEqual(missed);
    const live = await privateJson<Message>(await sendMessage(path, organizer, 'Новое сообщение'), 200);
    expect(await reconnected.next()).toEqual({ type: 'message.created', conversation_id: id, message: visibleMessage(live) });
  });

  it('drops the subscription on unsubscribe', async () => {
    const { organizer, reader, id, path } = await fixture();
    const client = await subscribe(reader, id);
    const unknownId = randomUUID();
    client.command('unsubscribe', id);
    client.command('subscribe', unknownId);
    expect(await client.next()).toEqual(access(unknownId, false, false));

    await privateJson(await sendMessage(path, organizer), 200);
    client.command('subscribe', id);
    expect(await client.next()).toEqual(access(id, true, true));
  });

  it('checks access to an existing subscription on unsubscribe', async () => {
    const { reader, id } = await fixture();
    const client = await subscribe(reader, id);
    const unavailable = vi.spyOn(tripAccess, 'groupAccess').mockRejectedValue(new Error('Travel temporarily unavailable'));
    try {
      client.command('unsubscribe', id);
      expect(await client.closed).toBe(1013);
    }
    finally {
      unavailable.mockRestore();
    }
  });

  it('closes on a Travel access outage and rechecks access after reconnecting', async () => {
    const { organizer, reader, trip, id, path } = await fixture();
    const client = await subscribe(reader, id);
    const original = tripAccess.groupAccess.bind(tripAccess);
    const unavailable = vi.spyOn(tripAccess, 'groupAccess').mockImplementation((userId, tripIds) => {
      if (userId === reader.id && tripIds.includes(trip.id)) {
        return Promise.reject(new Error('Travel temporarily unavailable'));
      }
      return original(userId, tripIds);
    });

    try {
      await privateJson(await sendMessage(path, organizer), 200);
      expect(await client.closed).toBe(1013);
      await expect(client.next()).rejects.toThrow('Socket closed before event: 1013');
    }
    finally {
      unavailable.mockRestore();
    }
    await revokeParticipation(trip.id, reader.id);
    const reconnected = await connect(reader);
    reconnected.command('subscribe', id);
    expect(await reconnected.next()).toEqual(access(id, false, false));
  });
});
