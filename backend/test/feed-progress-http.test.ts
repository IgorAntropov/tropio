import {
  expect,
  it,
  vi,
} from 'vitest';
import { backfillCompletionFeed } from '../src/profile/completion-feed-backfill.js';
import { CatalogService } from '../src/publication/catalog.service.js';
import { feedInput } from '../src/publication/feed-input.js';
import { FeedProgress } from '../src/publication/feed-progress.js';
import { AchievementFeedIndex } from '../src/social/achievement-feed-index.js';
import { FeedRankSnapshots } from '../src/social/feed-rank-snapshots.js';
import { travelMilestoneCounts } from '../src/social/profile-rules.js';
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

async function revokeFixture(owner: Actor, tripId: string, participant = owner) {
  const { rowCount } = await server.app.get(TravelDatabase).transaction(client => client.query(
    `WITH audit AS (
       INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
       SELECT trip_id, $1, 'trip.participant.completion.revoke', id FROM travel.trip_completions
       WHERE trip_id = $2 AND participant_id = $3 RETURNING id, object_id
     )
     INSERT INTO travel.trip_completion_revocations (completion_id, actor_user_id, reason_code, audit_event_id)
     SELECT object_id, $1, 'incorrect_confirmation', id FROM audit`,
    [owner.id, tripId, participant.id],
  ));
  expect(rowCount).toBe(1);
}

async function historicalCompletion(journey: Trip, organizer: Actor, member: Actor) {
  const { rows: [fact] } = await server.app.get(TravelDatabase).transaction(client => client.query<{
    id: string;
    source_scope: string;
    source_publication_id: string | null;
  }>(
    `INSERT INTO travel.trip_completions (trip_id, participant_id, participant_entry_id, organizer_id)
     SELECT trip_id, user_id, id, $3 FROM travel.trip_participants WHERE trip_id = $1 AND user_id = $2
     RETURNING id, source_scope, source_publication_id`, [journey.trip_id, member.id, organizer.id],
  ));
  expect(fact).toMatchObject({ source_scope: 'unknown', source_publication_id: null });
  return fact!;
}

it('keeps the original completion card and discussion identities when an earlier fact is revoked', async () => {
  const owner = await actor();
  const reader = await actor();
  const trips = server.app.get(ProfileTrips);
  const index = server.app.get(AchievementFeedIndex);
  const journeys = [];
  for (let i = 0; i < 3; i++) {
    const journey = await createCompleted(owner);
    journeys.push(journey);
    expect((await send('PUT', '/trips/' + journey.trip_id + '/completion', owner)).status).toBe(200);
  }
  const [first, second, third] = journeys;
  const firstFact = (await trips.completionFactState(owner.id, first!.trip_id))!;
  const thirdFact = (await trips.completionFactState(owner.id, third!.trip_id))!;
  expect(await index.completionEntries([firstFact.completion_id, thirdFact.completion_id])).toEqual([]);
  const lateOwner = await actor();
  const lateJourney = await createCompleted(lateOwner);
  const listOwners = trips.completionMilestoneOwners.bind(trips);
  const confirmDuringScan = vi.spyOn(trips, 'completionMilestoneOwners').mockImplementationOnce(async (...params) => {
    expect((await send('PUT', '/trips/' + lateJourney.trip_id + '/completion', lateOwner)).status).toBe(200);
    return listOwners(...params);
  });
  try {
    await backfillCompletionFeed(trips, index, 1);
  }
  finally {
    confirmDuringScan.mockRestore();
  }
  const lateFact = (await trips.completionFactState(lateOwner.id, lateJourney.trip_id))!;
  expect(await index.completionEntries([lateFact.completion_id])).toEqual([]);
  expect(await travelProgress(reader, lateOwner, 'audience=world&author=' + lateOwner.id)).toMatchObject([
    { id: lateFact.completion_id, progress: { completed: 1 } },
  ]);
  expect(await index.completionEntries([lateFact.completion_id])).toHaveLength(1);
  const anchors = await index.completionEntries([firstFact.completion_id, thirdFact.completion_id]);
  expect(anchors).toHaveLength(2);
  await backfillCompletionFeed(trips, index, 1);
  expect(await index.completionEntries([firstFact.completion_id, thirdFact.completion_id])).toEqual(anchors);
  const query = 'audience=world&limit=50&author=' + owner.id;
  const [seeker, earned] = await travelProgress(reader, owner, query);
  expect(seeker).toMatchObject({ id: thirdFact.completion_id, progress: { completed: 3 } });
  expect(earned).toMatchObject({ id: firstFact.completion_id, progress: { completed: 1 } });
  const discussion = '/feed/entries/progress/' + seeker!.id;
  await json(await send('POST', discussion + '/comments', reader, { text: 'Сохраняем исходную связь' }), 201);
  await json(await send('PUT', discussion + '/like', reader), 200);
  const asOf = seeker!.published_at;
  const snapshot = await server.app.get(FeedRankSnapshots).freeze(reader.id, asOf, [{ ...earned!, kind: 'progress' }, { ...seeker!, kind: 'progress' }]);
  const cursor = feedInput({ audience: 'world' }, reader.id).encode(earned!, snapshot, asOf);
  const pagePath = '/feed?audience=world&cursor=' + cursor;
  const before = await json<{ items: { id: string }[] }>(await send('GET', pagePath, reader), 200);
  expect(before.items.some(item => item.id === seeker!.id)).toBe(true);

  await revokeFixture(owner, first!.trip_id);
  expect(await trips.completionFactState(owner.id, first!.trip_id)).toEqual({ ...firstFact, fact_version: 2, status: 'revoked' });
  const completionPath = '/trips/' + first!.trip_id + '/completion';
  expect(await json(await send('GET', completionPath, owner), 200)).toEqual({ viewer_id: owner.id, state: 'unavailable' });
  expect((await send('PUT', completionPath, owner)).status).toBe(404);
  expect(await json(await send('GET', '/me/overview', owner), 200)).toMatchObject({ level: { code: 'novice', completed: 2 } });
  expect(await travelProgress(reader, owner, query)).toEqual([]);
  expect(await travelProgress(owner, owner, query)).toEqual([]);
  const after = await json<{ items: { id: string }[] }>(await send('GET', pagePath, reader), 200);
  expect(after.items.map(item => item.id)).not.toContain(seeker!.id);
  expect(await trips.completionMilestonesForBackfill(travelMilestoneCounts, [owner.id], asOf)).toEqual([
    expect.objectContaining({ id: seeker!.id, completed: 3 }),
    expect.objectContaining({ id: earned!.id, completed: 1 }),
  ]);
  expect((await send('GET', discussion + '/comments', reader)).status).toBe(404);
  expect((await send('PUT', discussion + '/like', reader)).status).toBe(404);
  expect((await send('GET', '/feed/entries/progress/' + (await trips.completionFactState(owner.id, second!.trip_id))!.completion_id
  + '/comments', reader)).status).toBe(404);

  const fourth = await createCompleted(owner);
  expect((await send('PUT', '/trips/' + fourth.trip_id + '/completion', owner)).status).toBe(200);
  expect(await json(await send('GET', '/me/overview', owner), 200)).toMatchObject({ level: { code: 'seeker', completed: 3 } });
  expect(await travelProgress(reader, owner, query)).toEqual([]);
  expect(await index.completionEntries([firstFact.completion_id, thirdFact.completion_id])).toEqual(anchors);
  await expect(backfillCompletionFeed(trips, index)).rejects.toThrow();
}, 30_000);

it('keeps a guide card until the last other participant completion for its trip is revoked', async () => {
  const owner = await actor();
  const first = await actor();
  const second = await actor();
  const reader = await actor();
  const trip = await createCompleted(owner, [first, second]);
  for (const person of [owner, first, second]) {
    expect((await send('PUT', '/trips/' + trip.trip_id + '/completion', person)).status).toBe(200);
  }
  const query = 'audience=world&limit=50&author=' + owner.id;
  const guideCards = async () => (await progress(reader, owner, query)).filter(item => item.progress.group === 'organizing');
  const [guide] = await guideCards();
  expect(guide?.progress.achievement).toBe('guide_1');
  const comments = '/feed/entries/progress/' + guide!.id + '/comments';
  await revokeFixture(owner, trip.trip_id, first);
  expect((await guideCards()).map(item => item.id)).toEqual([guide!.id]);
  expect((await send('GET', comments, reader)).status).toBe(200);
  expect(await ownGrade(owner, 'organizing')).toMatchObject({ progress: 1, earned: [{ code: 'guide_1' }] });
  await revokeFixture(owner, trip.trip_id, second);
  expect(await guideCards()).toEqual([]);
  expect((await send('GET', comments, reader)).status).toBe(404);
  expect(await ownGrade(owner, 'organizing')).toMatchObject({ progress: 0, earned: [] });
  expect(await ownGrade(owner, 'travel')).toMatchObject({ progress: 1, earned: [{ code: 'first_trip' }] });
}, 30_000);

it('recalculates the expert threshold and retains one grade history record when it is reached again', async () => {
  const owner = await actor();
  const travel = server.app.get(TravelDatabase);
  const social = server.app.get(SocialDatabase);
  const trips = await travel.transaction(async (client) => {
    const { rows } = await client.query<{ trip_id: string }>(
      `WITH journeys AS (
         INSERT INTO travel.trips (owner_user_id, created_by_user_id, title, lifecycle)
         SELECT $1, $1, 'Тестовое путешествие', 'completed' FROM generate_series(1, 100) RETURNING id
       ), participants AS (
         INSERT INTO travel.trip_participants (trip_id, user_id)
         SELECT id, $1 FROM journeys RETURNING id, trip_id, user_id
       )
       INSERT INTO travel.trip_completions (trip_id, participant_id, participant_entry_id, organizer_id)
       SELECT trip_id, user_id, id, user_id FROM participants RETURNING trip_id`,
      [owner.id],
    );
    return rows;
  });
  const overview = async () => json<{ level: { code: string; completed: number }; achievements: { group: string; earned: { code: string }[] }[] }>(
    await send('GET', '/me/overview', owner), 200,
  );
  const history = () => social.transaction(async (client) => {
    const { rows } = await client.query<{ awarded_at: string }>(
      'SELECT awarded_at::text FROM social.earned_grades WHERE user_id = $1 AND code = \'on_the_road_4\'',
      [owner.id],
    );
    return rows;
  });
  const former = await overview();
  expect(former.level).toMatchObject({ code: 'expert', completed: 100 });
  const original = await history();
  expect(original).toHaveLength(1);
  await revokeFixture(owner, trips[0]!.trip_id);
  const corrected = await overview();
  expect(corrected.level).toMatchObject({ code: 'pro', completed: 99 });
  expect(corrected.achievements.find(grade => grade.group === 'travel')?.earned.map(grade => grade.code)).not.toContain('on_the_road_4');
  expect(await history()).toEqual(original);
  const journey = await createCompleted(owner);
  expect((await send('PUT', '/trips/' + journey.trip_id + '/completion', owner)).status).toBe(200);
  const reachedAgain = await overview();
  expect(reachedAgain.level).toMatchObject({ code: 'expert', completed: 100 });
  expect(reachedAgain.achievements.find(grade => grade.group === 'travel')?.earned.map(grade => grade.code)).toContain('on_the_road_4');
  expect(await history()).toEqual(original);
}, 30_000);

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

it('keeps historical completions and mixed milestones private in every feed and profile path', async () => {
  const owner = await actor();
  const friend = await actor();
  const stranger = await actor();
  const organizer = await actor();
  expect((await send('POST', await requestFriendship(owner, friend), friend)).status).toBe(204);
  const historical = await historicalCompletion(await createCompleted(organizer, [owner]), organizer, owner);
  const oldCardPath = '/feed/entries/progress/' + historical.id;
  const comment = await json<{ id: string }>(await send('POST', oldCardPath + '/comments', owner, {
    text: 'Обсуждение моей первой поездки',
  }), 201);
  expect(await json(await send('PUT', oldCardPath + '/like', owner), 200)).toMatchObject({ likes: 1, liked: true });
  const [firstCard] = await travelProgress(owner, owner, friendsFeed);
  expect(firstCard?.id).toBe(historical.id);

  const second = await createCompleted(owner);
  const third = await createCompleted(owner);
  for (const journey of [second, third]) {
    expect((await send('PUT', '/trips/' + journey.trip_id + '/completion', owner)).status).toBe(200);
  }
  const thirdFact = (await server.app.get(ProfileTrips).completionFactState(owner.id, third.trip_id))!;
  const thirdCardPath = '/feed/entries/progress/' + thirdFact.completion_id;

  expect(await travelProgress(stranger, owner)).toEqual([]);
  expect(await travelProgress(friend, owner, friendsFeed)).toEqual([]);
  expect(await travelProgress(stranger, owner, 'audience=world&author=' + owner.id)).toEqual([]);
  expect(await json(await send('GET', '/users/' + owner.id + '/overview'), 200)).toMatchObject({ level: { completed: 2 } });
  const visiting = '/me/visiting/' + owner.id;
  expect(await json(await send('GET', visiting, friend), 200)).toMatchObject({ overview: { level: { completed: 2 } } });
  expect(await json(await send('GET', '/me/overview', owner), 200)).toMatchObject({ level: { code: 'seeker', completed: 3 } });

  const ownCards = await travelProgress(owner, owner, friendsFeed);
  expect(ownCards).toMatchObject([
    { id: thirdFact.completion_id, audience: 'private', progress: { completed: 3 } },
    {
      id: historical.id,
      audience: 'private',
      published_at: firstCard!.published_at,
      progress: { completed: 1 },
      metrics: { likes: 1, liked: true },
    },
  ]);
  for (const path of [oldCardPath, thirdCardPath]) {
    for (const other of [friend, stranger]) {
      expect((await send('GET', path + '/comments', other)).status).toBe(404);
      expect((await send('PUT', path + '/like', other)).status).toBe(404);
    }
  }
  expect(await json(await send('GET', oldCardPath + '/comments', owner), 200)).toMatchObject({ items: [{ id: comment.id }] });
  expect((await send('GET', thirdCardPath + '/comments', owner)).status).toBe(200);

  const rankAnchor = (await progress(stranger, owner, 'audience=world&author=' + owner.id))
    .find(card => card.progress.achievement === 'first_friend');
  expect(rankAnchor).toBeDefined();
  const asOf = ownCards[0]!.published_at;
  const snapshot = await server.app.get(FeedRankSnapshots).freeze(stranger.id, asOf, [rankAnchor!, ...ownCards]);
  const cursor = feedInput({ audience: 'world' }, stranger.id).encode(rankAnchor!, snapshot, asOf);
  const page = await json<{ items: { id: string }[]; next_cursor: string | null }>(await send('GET', '/feed?audience=world&cursor=' + cursor, stranger), 200);
  const hidden = ownCards.map(card => card.id);
  expect(page.items.some(item => hidden.includes(item.id))).toBe(false);
  if (page.next_cursor) {
    expect(hidden).not.toContain(Buffer.from(page.next_cursor, 'base64url').toString().split('|')[1]);
  }

  await identityPool.query(
    `INSERT INTO identity.user_preferences (user_id, privacy_settings) VALUES ($1, '{"achievements":"friends"}')
     ON CONFLICT (user_id) DO UPDATE SET privacy_settings = EXCLUDED.privacy_settings`, [owner.id],
  );
  expect(await json(await send('GET', '/users/' + owner.id + '/overview'), 200)).toMatchObject({ level: null });
  expect(await json(await send('GET', visiting, friend), 200)).toMatchObject({ overview: { level: { completed: 2 } } });
  expect(await travelProgress(friend, owner, friendsFeed)).toEqual([]);
}, 30_000);

it('uses a published participant completion for a public guide card but retains the historical personal credit', async () => {
  const organizer = await actor();
  const original = await actor();
  const published = await actor();
  const viewer = await actor();
  const journey = await createCompleted(organizer, [original, published]);
  await historicalCompletion(journey, organizer, original);
  const query = 'audience=world&author=' + organizer.id;
  const guideCards = async (target: Actor) => (await progress(target, organizer, query)).filter(item => item.progress.group === 'organizing');
  expect(await guideCards(viewer)).toEqual([]);
  const [guide] = await guideCards(organizer);
  expect(guide).toMatchObject({ audience: 'private', progress: { achievement: 'guide_1', threshold: 1 } });

  expect((await send('PUT', '/trips/' + journey.trip_id + '/completion', published)).status).toBe(200);
  expect(await guideCards(viewer)).toMatchObject([{ id: guide!.id, audience: 'world' }]);
  const publicGuide = async () => (await json<{ achievements: { group: string; progress: number }[] }>(
    await send('GET', '/users/' + organizer.id + '/overview', viewer), 200,
  )).achievements.find(achievement => achievement.group === 'organizing');
  expect(await publicGuide()).toMatchObject({ progress: 1 });

  const discussion = '/feed/entries/progress/' + guide!.id + '/comments';
  const comment = await json<{ id: string }>(await send('POST', discussion, viewer, { text: 'Спасибо за организацию' }), 201);
  await revokeFixture(organizer, journey.trip_id, published);
  expect(await guideCards(viewer)).toEqual([]);
  expect(await guideCards(organizer)).toMatchObject([{ id: guide!.id, audience: 'private' }]);
  expect(await publicGuide()).toMatchObject({ progress: 0 });
  expect(await ownGrade(organizer, 'organizing')).toMatchObject({ progress: 1, earned: [{ code: 'guide_1' }] });
  expect((await send('GET', discussion, viewer)).status).toBe(404);
  expect(await json(await send('GET', discussion, organizer), 200)).toMatchObject({ items: [{ id: comment.id }] });
}, 30_000);
