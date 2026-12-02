import { randomUUID } from 'node:crypto';
import process from 'node:process';
import {
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createApplication } from '../src/create-application.js';
import { BffProblem } from '../src/http/bff-problem.js';
import { ConversationAccess } from '../src/messaging/conversation-access.js';
import { ConversationAttachments } from '../src/messaging/conversation-attachments.js';
import { ConversationMedia } from '../src/messaging/conversation-media.js';
import { Conversations } from '../src/messaging/conversations.js';
import { MessagingDatabase } from '../src/messaging/messaging-database.js';
import {
  TripConversationIntake,
  TripConversationIntakeWorker,
} from '../src/messaging/trip-conversation-intake.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import { TripChatPublicationFacts } from '../src/travel/trip-chat-publication-facts.js';
import {
  draftBody,
  json,
  owner,
  positions,
  routePath,
  send,
  server,
  trip,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Route,
  Trip,
} from './geo-http-fixture.js';

type Publication = { status: 'pending' | 'succeeded' | 'failed'; operation_id: string; publication_id?: string };
type Conversation = { id: string; kind: 'direct' | 'trip'; trip_id?: string; can_send: boolean | null };

async function prepareTrip() {
  const created = await trip(owner);
  const path = `/trips/${created.trip_id}`;
  const draft = await json<Trip>(await send('PATCH', path, owner, {
    trip_revision_id: created.trip_revision_id,
    visibility: 'public',
    start_date: '2200-01-01',
    end_date: '2200-01-02',
    difficulty: 'Легко',
    free_capacity: 4,
    admission_mode: 'open',
  }), 200);
  const route = await json<Route>(await send('PUT', routePath(draft), owner, draftBody([positions[0], positions[2]], ['foot'])), 200);
  return { path, draft, route };
}

function requestPublication(path: string, draft: Trip, route: Route, key: string) {
  const day = draft.days[0]!;
  return send('POST', `${path}/publish`, owner, {
    trip_revision_id: draft.trip_revision_id,
    poi_ids: [],
    routes: [{ day_id: day.day_id, route_id: day.route_id, route_revision_id: route.route_revision_id }],
  }, { key });
}

async function finishedPublication(path: string, operationId: string) {
  let state: Publication | undefined;
  await expect.poll(async () => {
    state = await json<Publication>(await send('GET', `${path}/publication-operations/${operationId}`, owner), 200);
    return state.status;
  }, { timeout: 5000 }).not.toBe('pending');
  expect(state).toMatchObject({ status: 'succeeded', publication_id: expect.any(String) });
  return state!;
}

async function publish(path: string, draft: Trip, route: Route, key = randomUUID()) {
  const pending = await json<Publication>(await requestPublication(path, draft, route, key), 202);
  return finishedPublication(path, pending.operation_id);
}

async function tripChats(actor: Actor, tripId: string) {
  const { items } = await json<{ items: Conversation[] }>(await send('GET', '/conversations', actor), 200);
  return items.filter(item => item.trip_id === tripId);
}

async function deliveryStatus(tripId: string) {
  const { rows } = await server.app.get(TravelDatabase).transaction(client => client.query<{
    publication_id: string; acknowledged: boolean; outbox_pending: boolean;
  }>(
    `SELECT f.publication_id, f.acknowledged_at IS NOT NULL AS acknowledged, e.published_at IS NULL AS outbox_pending
     FROM travel.trip_chat_publication_facts f
     JOIN travel.trip_versions v ON v.publication_id = f.publication_id
     JOIN travel.outbox_events e ON (e.aggregate_id, e.aggregate_version) = (v.trip_id, v.trip_version)
     WHERE f.trip_id = $1 ORDER BY v.trip_version`, [tripId],
  ));
  return rows;
}

async function storedChats(tripId: string) {
  const { rows } = await server.app.get(MessagingDatabase).transaction(client => client.query<{ id: string }>(
    'SELECT id FROM messaging.conversations WHERE trip_id = $1', [tripId],
  ));
  return rows;
}

async function expireClaim(publicationId: string) {
  await server.app.get(TravelDatabase).transaction(client => client.query(
    'UPDATE travel.trip_chat_publication_facts SET next_attempt_at = statement_timestamp() WHERE publication_id = $1',
    [publicationId],
  ));
}

it('creates the trip conversation automatically once', async () => {
  const { path, draft, route } = await prepareTrip();
  expect(await tripChats(owner, draft.trip_id)).toEqual([]);

  const key = randomUUID();
  const publication = await publish(path, draft, route, key);
  await expect.poll(() => tripChats(owner, draft.trip_id), { timeout: 5000 }).toEqual([
    expect.objectContaining({
      id: expect.any(String),
      kind: 'trip',
      trip_id: draft.trip_id,
      can_send: true,
    }),
  ]);
  const [chat] = await tripChats(owner, draft.trip_id);
  await expect.poll(() => deliveryStatus(draft.trip_id)).toEqual([
    { publication_id: publication.publication_id, acknowledged: true, outbox_pending: true },
  ]);

  expect(await json(await requestPublication(path, draft, route, key), 200)).toEqual(publication);
  expect(await tripChats(owner, draft.trip_id)).toEqual([chat]);
  expect(await storedChats(draft.trip_id)).toEqual([{ id: chat!.id }]);
  expect(await deliveryStatus(draft.trip_id)).toHaveLength(1);
}, 15_000);

describe('Deferred publication delivery', () => {
  beforeAll(async () => {
    await server.app.get(TripConversationIntakeWorker).onModuleDestroy();
  });

  it('drains persisted publications after startup without the Geo publication worker', async () => {
    const { path, draft, route } = await prepareTrip();
    const publication = await publish(path, draft, route);
    expect(await storedChats(draft.trip_id)).toEqual([]);
    expect(await deliveryStatus(draft.trip_id)).toEqual([
      { publication_id: publication.publication_id, acknowledged: false, outbox_pending: true },
    ]);

    const recovery = await createApplication({ logger: false }, {}, {
      databaseUrl: process.env.TROPIO_TRAVEL_TEST_DATABASE_URL,
      publicationWorker: false,
      tripLifecycleWorker: false,
    }, {}, undefined, { worker: false }, { databaseUrl: process.env.TROPIO_MESSAGING_TEST_DATABASE_URL });
    try {
      await recovery.init();
      await expect.poll(() => deliveryStatus(draft.trip_id)).toEqual([
        { publication_id: publication.publication_id, acknowledged: true, outbox_pending: true },
      ]);
      expect(await storedChats(draft.trip_id)).toHaveLength(1);
    }
    finally {
      await recovery.close();
    }
  }, 15_000);

  it('retries an unacknowledged publication across failures in both databases', async () => {
    const { path, draft, route } = await prepareTrip();
    const publication = await publish(path, draft, route);
    const publicationId = publication.publication_id!;
    const intake = server.app.get(TripConversationIntake);
    const facts = server.app.get(TripChatPublicationFacts);
    const unavailableStorage = new Conversations(
      new MessagingDatabase(), server.app.get(ConversationAccess), server.app.get(ConversationMedia), server.app.get(ConversationAttachments),
    );

    await expect(new TripConversationIntake(facts, unavailableStorage).run()).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(await tripChats(owner, draft.trip_id)).toEqual([]);
    expect(await deliveryStatus(draft.trip_id)).toEqual([
      { publication_id: publicationId, acknowledged: false, outbox_pending: true },
    ]);
    expect(await intake.run()).toBe(false);

    await expireClaim(publicationId);
    const acknowledge = vi.spyOn(facts, 'acknowledge').mockRejectedValueOnce(new BffProblem('DEPENDENCY_UNAVAILABLE'));
    try {
      await expect(intake.run()).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    }
    finally {
      acknowledge.mockRestore();
    }
    const [chat] = await tripChats(owner, draft.trip_id);
    expect(chat).toMatchObject({ id: expect.any(String), can_send: true });
    expect(await deliveryStatus(draft.trip_id)).toEqual([
      { publication_id: publicationId, acknowledged: false, outbox_pending: true },
    ]);

    await expireClaim(publicationId);
    const results = await Promise.all([intake.run(), intake.run()]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await storedChats(draft.trip_id)).toEqual([{ id: chat!.id }]);
    expect(await deliveryStatus(draft.trip_id)).toEqual([
      { publication_id: publicationId, acknowledged: true, outbox_pending: true },
    ]);
  }, 15_000);

  it('does not restore access when a publication arrives after roster removal or withdrawal', async () => {
    const { path, draft, route } = await prepareTrip();
    const firstPublication = await publish(path, draft, route);
    expect(await json(await send('POST', `${path}/applications`, visitor, { admission_mode: 'open' }), 200)).toEqual({ status: 'joined' });
    const roster = await json<{ items: { id: string }[] }>(await send('GET', `${path}/roster`, owner), 200);
    expect((await send('PUT', `${path}/roster/${roster.items[0]!.id}`, owner, { action: 'remove' })).status).toBe(204);
    const published = await json<Trip>(await send('GET', `${path}/draft`, owner), 200);
    await json(await send('POST', `${path}/unpublish`, owner, {
      trip_revision_id: published.trip_revision_id,
      publication_id: firstPublication.publication_id,
    }), 200);

    expect(await storedChats(draft.trip_id)).toEqual([]);
    const intake = server.app.get(TripConversationIntake);
    expect(await intake.run()).toBe(true);
    const [stored] = await storedChats(draft.trip_id);
    const chatPath = `/conversations/${stored!.id}`;
    expect(await tripChats(owner, draft.trip_id)).toEqual([]);
    expect(await tripChats(visitor, draft.trip_id)).toEqual([]);
    expect((await send('GET', chatPath, owner)).status).toBe(404);
    expect((await send('GET', chatPath, visitor)).status).toBe(404);

    const unpublished = await json<Trip>(await send('GET', `${path}/draft`, owner), 200);
    const republication = await publish(path, unpublished, route);
    const [worked, opened] = await Promise.all([
      intake.run(),
      send('POST', '/conversations/trip', owner, { trip_id: draft.trip_id }).then(response => json<Conversation>(response, 200)),
    ]);
    expect(worked).toBe(true);
    expect(opened).toMatchObject({ id: stored!.id, can_send: true });
    expect(await storedChats(draft.trip_id)).toEqual([stored]);
    expect(await tripChats(visitor, draft.trip_id)).toEqual([]);
    expect((await send('GET', chatPath, visitor)).status).toBe(404);
    expect(await deliveryStatus(draft.trip_id)).toEqual([
      { publication_id: firstPublication.publication_id, acknowledged: true, outbox_pending: true },
      { publication_id: republication.publication_id, acknowledged: true, outbox_pending: true },
    ]);
  }, 15_000);
});
