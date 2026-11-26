import {
  expect,
  it,
  vi,
} from 'vitest';
import { CatalogService } from '../src/publication/catalog.service.js';
import { ProfileTrips } from '../src/travel/profile-trips.js';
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
  progress: { achievement: string | null; level: string | null; completed: number };
  metrics: { likes: number; liked: boolean };
};

async function createCompleted(owner: Actor) {
  const created = await trip(owner);
  const path = '/trips/' + created.trip_id;
  const draft = await json<Trip>(await send('PATCH', path, owner, {
    trip_revision_id: created.trip_revision_id,
    visibility: 'public',
    start_date: '2026-05-01',
    end_date: '2026-05-02',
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
  const current = await json<Trip>(await send('GET', path + '/draft', owner), 200);
  const completed = await json<Trip>(await send('POST', path + '/complete', owner, { trip_revision_id: current.trip_revision_id }), 200);
  return { ...completed, publication_id: terminal!.publication_id };
}

async function progress(viewer: Actor, organizer: Actor, query = 'audience=world&limit=50') {
  const data = await json<{ items: Progress[] }>(await send('GET', '/feed?' + query, viewer), 200);
  return data.items.filter(item => item.kind === 'progress' && item.organizer.id === organizer.id);
}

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

  const publicCards = await progress(outsider, owner);
  expect(publicCards).toMatchObject([
    { audience: 'world', progress: { achievement: null, level: 'seeker', completed: 3 } },
    { audience: 'world', progress: { achievement: 'first_trip', level: null, completed: 1 } },
  ]);
  const [seeker, earned] = publicCards;
  expect(seeker?.id).not.toBe(third.trip_id);
  expect(earned?.id).not.toBe(first.trip_id);
  expect((await progress(owner, owner, 'audience=friends&limit=50')).map(item => item.id)).toEqual(publicCards.map(item => item.id));
  const like = '/feed/entries/progress/' + seeker!.id + '/like';
  expect(await json(await send('PUT', like, outsider), 200)).toMatchObject({ likes: 1, liked: true });
  const earlierLike = '/feed/entries/progress/' + earned!.id + '/like';
  expect((await send('PUT', earlierLike, outsider)).status).toBe(200);
  expect((await send('PUT', earlierLike, friend)).status).toBe(200);
  expect((await progress(outsider, owner)).map(item => item.id)).toEqual([earned!.id, seeker!.id]);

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
  expect(await progress(friend, owner)).toEqual([]);
  expect(await progress(friend, owner, 'audience=friends&limit=50')).toMatchObject([
    { id: seeker!.id, audience: 'friends' }, { id: earned!.id, audience: 'friends' },
  ]);
  expect(await progress(outsider, owner, 'audience=world&author=' + owner.id)).toEqual([]);
  expect((await send('PUT', like, outsider)).status).toBe(404);
  expect((await send('GET', '/feed/entries/progress/' + seeker!.id + '/comments', friend)).status).toBe(200);

  await json(await send('POST', '/trips/' + second.trip_id + '/unpublish', owner, {
    trip_revision_id: second.trip_revision_id,
    publication_id: second.publication_id,
  }), 200);
  expect(await progress(friend, owner, 'audience=world&author=' + owner.id)).toMatchObject([{ id: earned!.id }]);
  expect(await progress(owner, owner, 'audience=friends&limit=50')).toMatchObject([
    { id: seeker!.id, audience: 'private' }, { id: earned!.id, audience: 'friends' },
  ]);
  expect((await send('PUT', like, friend)).status).toBe(404);
  expect((await send('PUT', like, owner)).status).toBe(200);
}, 30_000);
