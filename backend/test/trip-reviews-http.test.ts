import {
  expect,
  it,
  vi,
} from 'vitest';
import { GeoPublicationService } from '../src/geo/publication/geo-publication.service.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import { TripReviews } from '../src/social/trip-reviews.js';
import type {
  Actor,
  Route,
  Trip,
} from './geo-http-fixture.js';
import {
  actor,
  draftBody,
  json,
  positions,
  routePath,
  send,
  server,
  trip,
} from './geo-http-fixture.js';

type Publication = { operation_id: string; publication_id: string; status: string };
type Rating = { average: number | null; count: number };
type Review = {
  id: string;
  stars: number;
  text: string;
  author: { id: string };
  created_at: string;
  updated_at: string;
};
type Page = {
  viewer_id: string | null;
  can_review: boolean;
  rating: Rating;
  own: Review | null;
  items: Review[];
  next_cursor: string | null;
};

async function publishedTrip(owner: Actor, participants: Actor[]) {
  const created = await trip(owner);
  const path = '/trips/' + created.trip_id;
  const draft = await json<Trip>(await send('PATCH', path, owner, {
    trip_revision_id: created.trip_revision_id,
    visibility: 'public',
    admission_mode: 'open',
  }), 200);
  const route = await json<Route>(await send('PUT', routePath(draft), owner, draftBody([positions[0], positions[1]], ['foot'])), 200);
  const operation = await json<Publication>(await send('POST', path + '/publish', owner, {
    trip_revision_id: draft.trip_revision_id,
    routes: [{ day_id: draft.days[0]!.day_id, route_id: route.route_id, route_revision_id: route.route_revision_id }],
    poi_ids: [],
  }), 202);
  let published: Publication | undefined;
  await expect.poll(async () => {
    published = await json<Publication>(await send('GET', path + '/publication-operations/' + operation.operation_id, owner), 200);
    return published.status;
  }, { timeout: 10_000, interval: 40 }).toBe('succeeded');
  for (const participant of participants) {
    expect(await json(await send('POST', path + '/applications', participant, { admission_mode: 'open' }), 200)).toMatchObject({ status: 'joined' });
  }
  return {
    path,
    list: '/catalog' + path + '/reviews',
    write: path + '/review',
    publicationId: published!.publication_id,
  };
}

async function complete(path: string, owner: Actor) {
  const draft = await json<Trip>(await send('GET', path + '/draft', owner), 200);
  return json<Trip>(await send('POST', path + '/complete', owner, { trip_revision_id: draft.trip_revision_id }), 200);
}

async function page(path: string, participant?: Actor) {
  const response = await send('GET', path, participant);
  const list = await json<Page>(response, 200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toContain('Cookie');
  return list;
}

it('AT-13 rejects a direct review before completion and accepts the same participant after completion', async () => {
  const [owner, participant, outsider] = await Promise.all([actor(), actor(), actor()]);
  const journey = await publishedTrip(owner, [participant]);
  const before = await page(journey.list, participant);
  expect(before).toEqual({
    viewer_id: participant.id,
    can_review: false,
    rating: { average: null, count: 0 },
    own: null,
    items: [],
    next_cursor: null,
  });
  expect((await send('PUT', journey.write, participant, { stars: 4, text: 'Хороший маршрут' })).status).toBe(404);
  expect(await page(journey.list, participant)).toEqual(before);
  await complete(journey.path, owner);
  expect(await page(journey.list, participant)).toMatchObject({ can_review: true });
  expect(await page(journey.list, outsider)).toMatchObject({ can_review: false });
  for (const unauthorized of [owner, outsider]) {
    expect((await send('PUT', journey.write, unauthorized, { stars: 4, text: '' })).status).toBe(404);
  }
  expect((await send('PUT', journey.write, undefined, { stars: 4, text: '' })).status).toBe(401);
  const created = await json<{ review: Review; rating: Rating }>(
    await send('PUT', journey.write, participant, { stars: 4, text: 'Хороший маршрут' }), 200,
  );
  expect(created).toMatchObject({ review: { author: { id: participant.id }, stars: 4 }, rating: { average: 4, count: 1 } });
  expect(await page(journey.list)).toMatchObject({
    viewer_id: null,
    can_review: false,
    rating: { average: 4, count: 1 },
    own: null,
    items: [created.review],
  });
}, 25_000);

it('does not save a review if required geography becomes unavailable before the Social write', async () => {
  const [owner, participant] = await Promise.all([actor(), actor()]);
  const journey = await publishedTrip(owner, [participant]);
  await complete(journey.path, owner);
  const geo = server.app.get(GeoPublicationService);
  const reviews = server.app.get(TripReviews);
  const readSummaries = geo.readSummaries.bind(geo);
  const save = reviews.save.bind(reviews);
  let unavailable = false;
  const geoCheck = vi.spyOn(geo, 'readSummaries').mockImplementation(manifests =>
    unavailable ? Promise.resolve(manifests.map(() => null)) : readSummaries(manifests));
  const boundary = vi.spyOn(reviews, 'save').mockImplementationOnce((...args) => {
    unavailable = true;
    return save(...args);
  });
  try {
    expect((await send('PUT', journey.write, participant, { stars: 4, text: '' })).status).toBe(404);
    expect(boundary).toHaveBeenCalledOnce();
  }
  finally {
    geoCheck.mockRestore();
    boundary.mockRestore();
  }
  expect(await page(journey.list, participant)).toMatchObject({
    own: null,
    rating: { average: null, count: 0 },
    items: [],
  });
}, 25_000);

it('updates the same review, supports empty text, protects the write and withdraws public access with the trip', async () => {
  const [owner, first, second] = await Promise.all([actor(), actor(), actor()]);
  const journey = await publishedTrip(owner, [first, second]);
  await complete(journey.path, owner);
  expect((await send('PUT', journey.write, first, { stars: 5, text: '' }, { csrf: 'invalid' })).status).toBe(403);
  for (const body of [{ stars: 0, text: '' }, { stars: 3.5, text: '' }, { stars: 5, text: '🌲'.repeat(2001) }, { stars: 5, text: '', author_id: second.id }]) {
    expect((await send('PUT', journey.write, first, body)).status).toBe(400);
  }
  const save = (who: Actor, stars: number, text: string) => send('PUT', journey.write, who, { stars, text })
    .then(response => json<{ review: Review; rating: Rating }>(response, 200));
  const initial = await save(first, 4, '');
  expect(initial).toMatchObject({ review: { stars: 4, text: '' }, rating: { average: 4, count: 1 } });
  await save(second, 2, 'Понадобилась тёплая куртка');
  const updated = await save(first, 5, 'Текст <strong>остаётся текстом</strong>.');
  expect(updated).toMatchObject({
    review: {
      id: initial.review.id,
      created_at: initial.review.created_at,
      stars: 5,
      text: 'Текст <strong>остаётся текстом</strong>.',
    },
    rating: { average: 3.5, count: 2 },
  });
  expect(await save(first, 5, updated.review.text)).toEqual(updated);
  const history = await server.app.get(SocialDatabase).transaction(client => client.query(
    'SELECT previous_stars, stars FROM social.trip_review_rating_changes WHERE review_id = $1', [initial.review.id],
  ));
  expect(history.rows).toEqual([{ previous_stars: 4, stars: 5 }]);
  expect(await json(await send('GET', '/users/' + owner.id + '/overview'), 200)).toMatchObject({
    rating: { average: null, count: 0 },
  });
  expect(await page(journey.list, first)).toMatchObject({ own: updated.review, rating: updated.rating });
  expect(await page(journey.list)).toMatchObject({ own: null, rating: updated.rating });
  const list = await page(journey.list + '?limit=1');
  expect(list.items).toHaveLength(1);
  expect(list.next_cursor).toBeTruthy();
  const continuation = await page(journey.list + '?limit=1&cursor=' + list.next_cursor);
  expect(continuation.items).toHaveLength(1);
  expect(new Set([...list.items, ...continuation.items].map(review => review.id)).size).toBe(2);
  const draft = await json<Trip>(await send('GET', journey.path + '/draft', owner), 200);
  expect((await send('POST', journey.path + '/unpublish', owner, {
    trip_revision_id: draft.trip_revision_id,
    publication_id: journey.publicationId,
  })).status).toBe(200);
  expect((await send('GET', journey.list + '?cursor=' + list.next_cursor, first)).status).toBe(404);
  expect((await send('GET', journey.list)).status).toBe(404);
  expect((await send('PUT', journey.write, first, { stars: 1, text: '' })).status).toBe(404);
}, 25_000);
