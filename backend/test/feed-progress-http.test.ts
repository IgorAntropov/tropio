import {
  expect,
  it,
  vi,
} from 'vitest';
import { CatalogService } from '../src/publication/catalog.service.js';
import { FeedProgress } from '../src/publication/feed-progress.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import { ProfileTrips } from '../src/travel/profile-trips.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import type {
  Actor,
  Route,
  Trip,
} from './geo-http-fixture.js';
import {
  actor,
  draftBody,
  identityPool,
  json,
  positions,
  routePath,
  send,
  server,
  trip,
} from './geo-http-fixture.js';

type Operation = { operation_id: string; publication_id: string; status: string };
type Progress = {
  id: string;
  kind: 'progress';
  audience: 'world' | 'friends' | 'private';
  published_at: string;
  organizer: { id: string };
  progress: { achievement: string | null; level?: string | null; completed?: number; group?: string; threshold?: number };
  metrics: { likes: number; liked: boolean };
};

async function createCompleted(owner: Actor, participants: Actor[] = []) {
  const created = await trip(owner);
  const path = '/trips/' + created.trip_id;
  const draft = await json<Trip>(await send('PATCH', path, owner, {
    trip_revision_id: created.trip_revision_id,
    visibility: 'public',
    admission_mode: 'open',
  }), 200);
  const route = await json<Route>(await send('PUT', routePath(draft), owner, draftBody([positions[0], positions[1]], ['foot'])), 200);
  const operation = await json<Operation>(await send('POST', path + '/publish', owner, {
    trip_revision_id: draft.trip_revision_id,
    routes: [{ day_id: draft.days[0]!.day_id, route_id: route.route_id, route_revision_id: route.route_revision_id }],
    poi_ids: [],
  }), 202);
  let terminal: Operation | undefined;
  await expect.poll(async () => {
    terminal = await json<Operation>(await send('GET', path + '/publication-operations/' + operation.operation_id, owner), 200);
    return terminal.status;
  }, { timeout: 10_000, interval: 40 }).toBe('succeeded');
  for (const participant of participants) {
    expect(await json(await send('POST', path + '/applications', participant, { admission_mode: 'open' }), 200)).toMatchObject({ status: 'joined' });
  }
  const current = await json<Trip>(await send('GET', path + '/draft', owner), 200);
  const completed = await json<Trip>(await send('POST', path + '/complete', owner, { trip_revision_id: current.trip_revision_id }), 200);
  return { ...completed, publication_id: terminal!.publication_id };
}

async function progress(viewer: Actor, organizer: Actor, query = 'audience=world&limit=50') {
  const data = await json<{ items: Progress[] }>(await send('GET', '/feed?' + query, viewer), 200);
  return data.items.filter(item => item.kind === 'progress' && item.organizer.id === organizer.id);
}

async function travelProgress(viewer: Actor, organizer: Actor, query?: string) {
  return (await progress(viewer, organizer, query)).filter(item => item.progress.completed !== undefined);
}

async function requestFriendship(owner: Actor, friend: Actor) {
  await json(await send('PUT', '/me/friend-requests/with/' + friend.id, owner), 200);
  const incoming = await json<{ items: { request_id: string }[] }>(await send('GET', '/me/friends?kind=incoming', friend), 200);
  return '/me/friend-requests/' + incoming.items[0]!.request_id + '/accept';
}

const friendsFeed = 'audience=friends&limit=50';

async function ownGrade(owner: Actor, group: string) {
  const overview = await json<{ achievements: { group: string; progress: number; earned: { code: string }[] }[] }>(
    await send('GET', '/me/overview', owner), 200,
  );
  return overview.achievements.find(item => item.group === group);
}

it('AT-23 awards the twentieth mutual friend once and keeps that grade after a friendship ends', async () => {
  const owner = await actor();
  const outsider = await actor();
  const first = await actor();
  const nineteenth = await actor();
  const twentieth = await actor();
  const database = server.app.get(SocialDatabase);
  expect((await send('POST', await requestFriendship(owner, first), first)).status).toBe(204);
  await database.transaction(client => client.query(
    `INSERT INTO social.friendships (first_user_id, second_user_id)
     SELECT least($1::uuid, id), greatest($1::uuid, id) FROM (SELECT gen_random_uuid() AS id FROM generate_series(1, 17)) peers`,
    [owner.id],
  ));
  const accept = await requestFriendship(owner, twentieth);
  const acceptOther = await requestFriendship(owner, nineteenth);
  expect(await ownGrade(owner, 'friends')).toMatchObject({ progress: 18, earned: [{ code: 'first_friend' }] });
  expect((await progress(outsider, owner)).map(item => item.progress.achievement)).toEqual(['first_friend']);
  const responses = await Promise.all([send('POST', accept, twentieth), send('POST', acceptOther, nineteenth), send('POST', accept, twentieth)]);
  expect(responses.map(response => response.status)).toEqual([204, 204, 204]);

  const cards = await progress(outsider, owner);
  expect(cards).toMatchObject([
    { progress: { group: 'friends', achievement: 'sociable', threshold: 20 } },
    { progress: { group: 'friends', achievement: 'first_friend', threshold: 1 } },
  ]);
  expect((await progress(outsider, twentieth))[0]?.id).not.toBe(cards[0]?.id);
  expect(JSON.stringify(cards)).not.toContain(twentieth.id);
  const summaries = await Promise.all([ownGrade(owner, 'friends'), ownGrade(owner, 'friends')]);
  expect(summaries).toMatchObject(Array.from({ length: 2 }, () => ({ progress: 20, earned: [{ code: 'first_friend' }, { code: 'sociable' }] })));
  await database.transaction(client => client.query(
    `UPDATE social.friendships SET ended_at = clock_timestamp()
     WHERE (first_user_id, second_user_id) = (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid)) AND ended_at IS NULL`,
    [owner.id, twentieth.id],
  ));
  expect(await ownGrade(owner, 'friends')).toMatchObject({ progress: 19, earned: [{ code: 'first_friend' }, { code: 'sociable' }] });
  expect((await send('POST', await requestFriendship(owner, twentieth), twentieth)).status).toBe(204);
  await database.transaction(client => client.query(
    `INSERT INTO social.friendships (first_user_id, second_user_id, confirmed_at, ended_at)
     SELECT least($1::uuid, id), greatest($1::uuid, id), '2025-01-01', '2025-01-02' FROM (SELECT gen_random_uuid() AS id) peer`,
    [owner.id],
  ));
  expect(await progress(outsider, owner)).toEqual(cards);
  await database.transaction(async (client) => {
    const { rows } = await client.query<{ code: string }>(
      'SELECT code FROM social.achievement_feed_entries WHERE participant_id = $1 ORDER BY code', [owner.id],
    );
    expect(rows).toEqual([{ code: 'first_friend' }, { code: 'sociable' }]);
  });

  await identityPool.query(
    `INSERT INTO identity.user_preferences (user_id, privacy_settings) VALUES ($1, '{"achievements":"friends"}')
     ON CONFLICT (user_id) DO UPDATE SET privacy_settings = EXCLUDED.privacy_settings`, [owner.id],
  );
  expect(await progress(outsider, owner)).toEqual([]);
  expect((await progress(first, owner, friendsFeed)).map(item => item.id)).toEqual(cards.map(item => item.id));
  expect((await send('GET', '/feed/entries/progress/' + cards[0]!.id + '/comments', outsider)).status).toBe(404);
}, 30_000);

it('AT-22 counts trips once and keeps a milestone based on private trips out of every visitor feed', async () => {
  const owner = await actor();
  const friend = await actor();
  const outsider = await actor();
  expect((await send('POST', await requestFriendship(owner, friend), friend)).status).toBe(204);
  const publicTrip = await createCompleted(owner);
  const drafts = await Promise.all(Array.from({ length: 9 }, () => trip(owner)));
  await trip(owner);
  const map = async (draft: Trip) => json<Route>(await send('PUT', routePath(draft), owner, draftBody([positions[0], positions[1]], ['foot'])), 200);
  await Promise.all(drafts.slice(0, 8).map(map));
  const tenth = drafts[8]!;
  const last = await map(tenth);
  const cards = (await progress(owner, owner, friendsFeed)).filter(item => item.progress.group === 'cartography');
  expect(cards).toMatchObject([
    {
      audience: 'private',
      progress: { group: 'cartography', achievement: 'cartographer_2', threshold: 10 },
      photos: [],
      text: '',
    },
    { audience: 'world', progress: { group: 'cartography', achievement: 'cartographer_1', threshold: 1 } },
  ]);
  expect(JSON.stringify(cards)).not.toContain(tenth.trip_id);
  expect(JSON.stringify(cards)).not.toContain(last.route_id);
  const latest = draftBody([positions[0], positions[2]], ['foot'], last.route_revision_id);
  await json(await send('PUT', routePath(tenth), owner, latest), 200);
  const summaries = await Promise.all([ownGrade(owner, 'cartography'), ownGrade(owner, 'cartography')]);
  expect(summaries).toMatchObject(Array.from({ length: 2 }, () => ({ progress: 10, earned: [{ code: 'cartographer_1' }, { code: 'cartographer_2' }] })));
  expect((await progress(owner, owner, friendsFeed)).filter(item => item.progress.group === 'cartography')).toEqual(cards);
  const authorFeed = 'audience=world&author=' + owner.id;
  for (const [viewer, query] of [[owner, 'audience=world'], [outsider, 'audience=world'], [friend, friendsFeed], [friend, authorFeed]] as const) {
    expect((await progress(viewer, owner, query)).filter(item => item.progress.group === 'cartography').map(item => item.id)).toEqual([cards[1]!.id]);
  }
  const privateEntry = '/feed/entries/progress/' + cards[0]!.id;
  expect((await send('GET', privateEntry + '/comments', owner)).status).toBe(200);
  expect((await send('GET', privateEntry + '/comments', friend)).status).toBe(404);
  expect((await send('PUT', privateEntry + '/like', outsider)).status).toBe(404);

  await json(await send('POST', '/trips/' + publicTrip.trip_id + '/unpublish', owner, {
    trip_revision_id: publicTrip.trip_revision_id,
    publication_id: publicTrip.publication_id,
  }), 200);
  expect((await progress(outsider, owner, authorFeed)).filter(item => item.progress.group === 'cartography')).toEqual([]);
  expect((await progress(owner, owner, friendsFeed)).filter(item => item.progress.group === 'cartography')).toMatchObject([
    { id: cards[0]!.id, audience: 'private' }, { id: cards[1]!.id, audience: 'private' },
  ]);
}, 30_000);

it('awards organizers once per journey after another member confirms completion and respects withdrawn sources', async () => {
  const owner = await actor();
  const friend = await actor();
  const traveler = await actor();
  const outsider = await actor();
  expect((await send('POST', await requestFriendship(owner, friend), friend)).status).toBe(204);
  const query = 'audience=world&limit=50&author=' + owner.id;
  const cards = async (viewer: Actor) => (await progress(viewer, owner, query)).filter(item => item.progress.group === 'organizing');
  const confirm = (journey: Trip, member: Actor) => send('PUT', '/trips/' + journey.trip_id + '/completion', member);

  const first = await createCompleted(owner, [friend, traveler]);
  expect((await confirm(first, owner)).status).toBe(200);
  expect((await confirm(first, outsider)).status).toBe(404);
  expect(await ownGrade(owner, 'organizing')).toMatchObject({ progress: 0, earned: [] });
  expect(await cards(outsider)).toEqual([]);

  const replies = await Promise.all([confirm(first, friend), confirm(first, traveler), confirm(first, friend)]);
  expect(replies.map(reply => reply.status)).toEqual([200, 200, 200]);
  const [firstCard] = await cards(outsider);
  expect(firstCard).toMatchObject({
    audience: 'world',
    progress: { achievement: 'guide_1', threshold: 1 },
    photos: [],
    text: '',
  });
  expect(await ownGrade(owner, 'organizing')).toMatchObject({ progress: 1, earned: [{ code: 'guide_1' }] });

  const other = await Promise.all(Array.from({ length: 4 }, () => createCompleted(owner, [friend])));
  const remaining = await Promise.all([...other.map(item => confirm(item, friend)), confirm(other[3]!, friend)]);
  expect(remaining.map(reply => reply.status)).toEqual([200, 200, 200, 200, 200]);
  const earned = await cards(outsider);
  expect(earned).toMatchObject([
    { audience: 'world', progress: { achievement: 'guide_2', threshold: 5 } },
    { id: firstCard!.id, audience: 'world', progress: { achievement: 'guide_1', threshold: 1 } },
  ]);
  expect(JSON.stringify(earned)).not.toContain(friend.id);
  expect(JSON.stringify(earned)).not.toContain(other[0]!.trip_id);
  expect(await ownGrade(owner, 'organizing')).toMatchObject({ progress: 5, earned: [{ code: 'guide_1' }, { code: 'guide_2' }] });

  const withdrawn = other[0]!;
  await json(await send('POST', '/trips/' + withdrawn.trip_id + '/unpublish', owner, {
    trip_revision_id: withdrawn.trip_revision_id,
    publication_id: withdrawn.publication_id,
  }), 200);
  expect(await cards(outsider)).toMatchObject([{ id: firstCard!.id }]);
  expect(await cards(friend)).toMatchObject([{ id: firstCard!.id }]);
  expect(await cards(owner)).toMatchObject([{ id: earned[0]!.id, audience: 'private' }, { id: firstCard!.id, audience: 'world' }]);
  const endpoint = '/feed/entries/progress/' + earned[0]!.id;
  expect((await send('PUT', endpoint + '/like', outsider)).status).toBe(404);
  expect((await send('GET', endpoint + '/comments', friend)).status).toBe(404);
  expect((await send('GET', endpoint + '/comments', owner)).status).toBe(200);
  expect(await ownGrade(owner, 'organizing')).toMatchObject({ progress: 5, earned: [{ code: 'guide_1' }, { code: 'guide_2' }] });

  const database = server.app.get(TravelDatabase);
  await database.transaction(client => client.query(
    `WITH journeys AS (
       INSERT INTO travel.trips (owner_user_id, created_by_user_id, title, lifecycle)
       SELECT $1, $1, 'Завершённая поездка', 'completed' FROM generate_series(1, 46) RETURNING id
     ), members AS (
       INSERT INTO travel.trip_participants (trip_id, user_id)
       SELECT id, $2 FROM journeys RETURNING id, trip_id, user_id
     ) INSERT INTO travel.trip_completions (trip_id, participant_id, participant_entry_id, organizer_id, confirmed_at)
       SELECT trip_id, user_id, id, $1, statement_timestamp() - row_number() OVER (ORDER BY trip_id) * interval '1 microsecond'
       FROM members`,
    [owner.id, traveler.id],
  ));
  expect(await cards(owner)).toMatchObject([
    { audience: 'private', progress: { achievement: 'guide_4', threshold: 50 } },
    { audience: 'private', progress: { achievement: 'guide_3', threshold: 20 } },
    { id: earned[0]!.id, audience: 'private' },
    { id: firstCard!.id, audience: 'world' },
  ]);
  expect(await cards(outsider)).toMatchObject([{ id: firstCard!.id }]);
  expect(await ownGrade(owner, 'organizing')).toMatchObject({
    progress: 51,
    earned: ['guide_1', 'guide_2', 'guide_3', 'guide_4'].map(code => ({ code })),
  });
}, 30_000);

it('continues pagination without revealing the cursor of a milestone hidden during the request', async () => {
  const owner = await actor();
  const friend = await actor();
  const outsider = await actor();
  await createCompleted(owner);
  expect((await send('POST', await requestFriendship(owner, friend), friend)).status).toBe(204);
  const query = 'audience=world&author=' + owner.id;
  const [hidden] = await progress(outsider, owner, query);
  expect(hidden?.progress.achievement).toBe('first_friend');
  const service = server.app.get(FeedProgress);
  const original = service.list.bind(service);
  const privacy = vi.spyOn(service, 'list').mockImplementation(async (viewer, input) => {
    if (input.includeIds?.includes(hidden!.id)) {
      await identityPool.query(
        `INSERT INTO identity.user_preferences (user_id, privacy_settings) VALUES ($1, '{"achievements":"private"}')
         ON CONFLICT (user_id) DO UPDATE SET privacy_settings = EXCLUDED.privacy_settings`, [owner.id],
      );
    }
    return original(viewer, input);
  });
  try {
    const page = await json<{ items: { kind: string; id: string }[]; next_cursor: string }>(
      await send('GET', '/feed?' + query + '&limit=1', outsider), 200,
    );
    expect(page.items).toMatchObject([{ kind: 'trip' }]);
    const [, cursorId] = Buffer.from(page.next_cursor, 'base64url').toString().split('|');
    expect(cursorId).toBe(page.items[0]?.id);
    const next = await json<{ items: { kind: string; id: string }[]; next_cursor: string | null }>(
      await send('GET', '/feed?' + query + '&limit=1&cursor=' + page.next_cursor, outsider), 200,
    );
    expect(next.items).toHaveLength(1);
    expect(next.items[0]?.kind).toBe('trip');
    expect(next.items[0]?.id).not.toBe(page.items[0]?.id);
    expect(next.next_cursor).toBeNull();
  }
  finally {
    privacy.mockRestore();
  }
}, 30_000);

it('projects the first and third real completions and hides their dependent events when a source is withdrawn', async () => {
  const owner = await actor();
  const friend = await actor();
  const outsider = await actor();
  const service = server.app.get(ProfileTrips);
  const editor = { userId: owner.id, confirmSession: async () => Promise.resolve() };
  const first = await createCompleted(owner);
  await service.confirmCompletion(editor, first.trip_id);
  expect(await json(await send('GET', '/trips/' + first.trip_id + '/roster', owner), 200)).toMatchObject({
    occupied_slots: 0,
    items: [],
  });
  const second = await createCompleted(owner);
  await service.confirmCompletion(editor, second.trip_id);
  const third = await createCompleted(owner);
  await service.confirmCompletion(editor, third.trip_id);
  await service.confirmCompletion(editor, third.trip_id);

  const publicCards = await travelProgress(outsider, owner);
  expect(publicCards).toMatchObject([
    { audience: 'world', progress: { achievement: null, level: 'seeker', completed: 3 } },
    { audience: 'world', progress: { achievement: 'first_trip', level: null, completed: 1 } },
  ]);
  const [seeker, earned] = publicCards;
  expect(seeker?.id).not.toBe(third.trip_id);
  expect(earned?.id).not.toBe(first.trip_id);
  expect((await travelProgress(owner, owner, 'audience=friends&limit=50')).map(item => item.id)).toEqual(publicCards.map(item => item.id));
  const like = '/feed/entries/progress/' + seeker!.id + '/like';
  expect(await json(await send('PUT', like, outsider), 200)).toMatchObject({ likes: 1, liked: true });
  const earlierLike = '/feed/entries/progress/' + earned!.id + '/like';
  expect((await send('PUT', earlierLike, outsider)).status).toBe(200);
  expect((await send('PUT', earlierLike, friend)).status).toBe(200);
  expect((await travelProgress(outsider, owner)).map(item => item.id)).toEqual([earned!.id, seeker!.id]);

  const catalog = server.app.get(CatalogService);
  const listSources = catalog.listFeedTrips.bind(catalog);
  let beginReading!: () => void;
  const reading = new Promise<void>((resolve) => {
    beginReading = resolve;
  });
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const delay = vi.spyOn(catalog, 'listFeedTrips').mockImplementationOnce(async (query) => {
    beginReading();
    await released;
    return listSources(query);
  });
  const discussion = send('GET', '/feed/entries/progress/' + seeker!.id + '/comments', outsider);
  try {
    await reading;
    await identityPool.query(
      `INSERT INTO identity.user_preferences (user_id, privacy_settings) VALUES ($1, '{"achievements":"private"}')
         ON CONFLICT (user_id) DO UPDATE SET privacy_settings = EXCLUDED.privacy_settings`, [owner.id],
    );
    release();
    expect((await discussion).status).toBe(404);
  }
  finally {
    release();
    delay.mockRestore();
  }

  await json(await send('PUT', '/me/friend-requests/with/' + friend.id, owner), 200);
  const incoming = await json<{ items: { request_id: string }[] }>(await send('GET', '/me/friends?kind=incoming', friend), 200);
  expect((await send('POST', '/me/friend-requests/' + incoming.items[0]!.request_id + '/accept', friend)).status).toBe(204);
  await identityPool.query(
    `INSERT INTO identity.user_preferences (user_id, privacy_settings) VALUES ($1, '{"achievements":"friends"}')
       ON CONFLICT (user_id) DO UPDATE SET privacy_settings = EXCLUDED.privacy_settings`, [owner.id],
  );
  expect(await travelProgress(friend, owner)).toEqual([]);
  expect(await travelProgress(friend, owner, 'audience=friends&limit=50')).toMatchObject([
    { id: seeker!.id, audience: 'friends' }, { id: earned!.id, audience: 'friends' },
  ]);
  expect(await travelProgress(outsider, owner, 'audience=world&author=' + owner.id)).toEqual([]);
  expect((await send('PUT', like, outsider)).status).toBe(404);
  expect((await send('GET', '/feed/entries/progress/' + seeker!.id + '/comments', friend)).status).toBe(200);

  await json(await send('POST', '/trips/' + second.trip_id + '/unpublish', owner, {
    trip_revision_id: second.trip_revision_id,
    publication_id: second.publication_id,
  }), 200);
  expect(await travelProgress(friend, owner, 'audience=world&author=' + owner.id)).toMatchObject([{ id: earned!.id }]);
  expect(await travelProgress(owner, owner, 'audience=friends&limit=50')).toMatchObject([
    { id: seeker!.id, audience: 'private' }, { id: earned!.id, audience: 'friends' },
  ]);
  expect((await send('PUT', like, friend)).status).toBe(404);
  expect((await send('PUT', like, owner)).status).toBe(200);
}, 30_000);
