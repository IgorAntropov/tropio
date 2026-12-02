import { randomUUID } from 'node:crypto';
import process from 'node:process';
import type { NestNodeApplication } from '@nestjs/platform-node';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createApplication } from '../src/create-application.js';
import { Conversations } from '../src/messaging/conversations.js';
import { MessagingDatabase } from '../src/messaging/messaging-database.js';
import { SocialFriendships } from '../src/social/friendships.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import { TripChatAccess } from '../src/travel/trip-chat-access.js';
import { recordLifecycle } from '../src/travel/trip-lifecycle.js';
import { TravelDatabase } from '../src/travel/travel-database.js';

let app: NestNodeApplication | undefined;
let conversations: Conversations;
let messaging: MessagingDatabase;
let travel: TravelDatabase;
let social: SocialDatabase;
let friendships: SocialFriendships;
let tripAccess: TripChatAccess;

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

function publishedTrip(organizer: string, participant?: string) {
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

beforeAll(async () => {
  app = await createApplication({ logger: false }, { databaseUrl: testDatabase('IDENTITY') }, {
    databaseUrl: testDatabase('TRAVEL'),
    publicationWorker: false,
    tripLifecycleWorker: false,
  }, { databaseUrl: testDatabase('GEO') }, testDatabase('SOCIAL'), { worker: false }, {
    databaseUrl: testDatabase('MESSAGING'),
  });
  await app.init();
  conversations = app.get(Conversations);
  messaging = app.get(MessagingDatabase);
  travel = app.get(TravelDatabase);
  social = app.get(SocialDatabase);
  friendships = app.get(SocialFriendships);
  tripAccess = app.get(TripChatAccess);
});

afterAll(async () => {
  await app?.close();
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
    expect((await conversations.history(author, id)).items).toEqual([anotherAuthor, original]);
    expect(await conversations.get(reader, id)).toMatchObject({ last_message: anotherAuthor, unread_count: 1 });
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
    expect(await conversations.markRead(reader, id, first.id)).toEqual({ unread_count: 0 });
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
    expect((await conversations.history(reader, id)).items).toEqual([original]);
    expect(await conversations.markRead(reader, id, original.id)).toEqual({ unread_count: 0 });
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
    expect((await conversations.history(member, id)).items).toEqual([answer, original]);
    expect(await conversations.markRead(member, id, answer.id)).toEqual({ unread_count: 0 });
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
        last_message: original,
        unread_count: 1,
      };
      expect(await conversations.get(friendOnly, friendChat)).toMatchObject(state);
      expect(await conversations.openDirect(friendOnly, author)).toMatchObject(state);
      expect((await conversations.list(friendOnly)).items).toMatchObject([state]);
      expect((await conversations.history(friendOnly, friendChat)).items).toEqual([original]);
      expect(await conversations.markRead(friendOnly, friendChat, original.id)).toEqual({ unread_count: 0 });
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
      expect((await conversations.history(reader, id)).items).toEqual([sent]);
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
    const groupAccess = tripAccess.groupAccess.bind(tripAccess);
    const delay = vi.spyOn(tripAccess, 'groupAccess').mockImplementationOnce(async (actor, trips) => {
      const decision = await groupAccess(actor, trips);
      accepted();
      await paused;
      return decision;
    });

    try {
      const send = conversations.send(sender, id, key, 'Успел до исключения');
      await checked;
      await revokeParticipation(trip.id, sender);
      await expect(conversations.send(sender, id, key, 'Успел до исключения')).rejects.toMatchObject({ code: 'NOT_FOUND' });
      resume();
      const saved = await send;
      expect((await conversations.history(organizer, id)).items).toEqual([saved]);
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
