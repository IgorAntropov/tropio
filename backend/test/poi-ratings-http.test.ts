import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { PoiRatings } from '../src/social/poi-ratings.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import {
  actor,
  categoryId,
  geoPool,
  json,
  moderator,
  owner,
  ownerTrip,
  problem,
  send,
  server,
  trip,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
  Position,
} from './geo-http-fixture.js';

type Publication = { poi_id: string; workflow_revision_id: string };
type PersonalRating = { score: number; visibility: 'public' | 'private'; revision_id: string };
type Rating = {
  position_revision_id: string;
  public_epoch: string | null;
  summary: { average: number | null; count: number } | null;
  my_rating: PersonalRating | null;
  can_rate: boolean;
};

const publicContract = '/pois/{poiId}/rating';
const tripContract = '/trips/{tripId}/pois/{poiId}/rating';
const emptySummary = { average: null, count: 0 };
const placePath = (poiId: string) => `/pois/${poiId}`;
const publicationPath = (poiId: string) => `${placePath(poiId)}/publication`;
const ratingPath = (poiId: string) => `${placePath(poiId)}/rating`;
const tripPoiPath = (tripId: string, poiId: string) => `/trips/${tripId}/pois/${poiId}`;
const tripRatingPath = (tripId: string, poiId: string) => `${tripPoiPath(tripId, poiId)}/rating`;

function details(name: string, position: Position) {
  return {
    category_id: categoryId,
    name,
    position,
    description: null,
  };
}

async function saveDraft(poiId: string, name: string, position: Position, workflowRevision: string | null) {
  return json<Publication>(await send('PUT', publicationPath(poiId), owner, {
    ...details(name, position),
    workflow_revision_id: workflowRevision,
  }), 200);
}

async function publish(draft: Publication) {
  const path = publicationPath(draft.poi_id);
  const submitted = await json<Publication>(await send('POST', `${path}/submit`, owner, {
    workflow_revision_id: draft.workflow_revision_id,
  }), 200);
  return json<Publication>(await send('POST', `${path}/decide`, moderator, {
    workflow_revision_id: submitted.workflow_revision_id,
    decision: 'approved',
  }), 200);
}

async function publishedPlace(name: string, lon: number) {
  const position = { lon, lat: 54.2 };
  const { poi_id: poiId } = await json<Poi>(await send('POST', '/pois', owner, {
    ...details(name, position),
    visibility: 'private',
  }), 201);
  const published = await publish(await saveDraft(poiId, name, position, null));
  return { poiId, published, position };
}

function ratingHeaders(response: Response) {
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toMatch(/\bCookie\b/i);
  expect(response.headers.get('x-request-id')).toBeTruthy();
}

async function ratingResult(response: Response) {
  ratingHeaders(response);
  const result = await json<Rating>(response, 200);
  expect(Object.keys(result).sort()).toEqual(['can_rate', 'my_rating', 'position_revision_id', 'public_epoch', 'summary']);
  if (result.my_rating) {
    expect(Object.keys(result.my_rating).sort()).toEqual(['revision_id', 'score', 'visibility']);
  }
  return result;
}

function readRating(path: string, viewer?: Actor) {
  return send('GET', path, viewer).then(ratingResult);
}

function scoreBody(view: Rating, score: number) {
  return {
    score,
    position_revision_id: view.position_revision_id,
    expected_rating_revision_id: view.my_rating?.revision_id ?? null,
    ...(view.public_epoch && { public_epoch: view.public_epoch }),
  };
}

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, wait };
}

it('keeps one vote per account and shows the same first and updated aggregates to guests', async () => {
  const { poiId } = await publishedPlace('Остановка у каменного берега', 69.12);
  const path = ratingPath(poiId);
  const guest = await readRating(path);
  expect(guest).toMatchObject({ can_rate: false, my_rating: null, summary: emptySummary });
  expect(guest.public_epoch).toBeTruthy();
  const start = await readRating(path, visitor);
  expect(start).toEqual({ ...guest, can_rate: true });

  const first = await ratingResult(await send('PUT', path, visitor, scoreBody(start, 5)));
  expect(first).toMatchObject({ summary: { average: 5, count: 1 }, my_rating: { score: 5, visibility: 'public' } });
  expect(await readRating(path)).toEqual({ ...first, my_rating: null, can_rate: false });
  const changed = await ratingResult(await send('PUT', path, visitor, scoreBody(first, 1)));
  expect(changed).toMatchObject({ summary: { average: 1, count: 1 }, my_rating: { score: 1, visibility: 'public' } });
  expect(changed.my_rating?.revision_id).not.toBe(first.my_rating?.revision_id);

  const secondVoter = await actor();
  const second = await ratingResult(await send('PUT', path, secondVoter, scoreBody(await readRating(path, secondVoter), 4)));
  expect(second).toMatchObject({ summary: { average: 2.5, count: 2 }, my_rating: { score: 4, visibility: 'public' } });
  expect(await readRating(path, visitor)).toMatchObject({ summary: second.summary, my_rating: changed.my_rating });
  expect(await readRating(path, owner)).toMatchObject({ summary: second.summary, can_rate: false, my_rating: null });
});

it('rejects unauthorized writes and invalid score, precondition and context inputs', async () => {
  const { poiId } = await publishedPlace('Тропа вдоль долины', 70.24);
  const path = ratingPath(poiId);
  const original = await readRating(path);
  const body = scoreBody(original, 5);
  const guestWrite = await send('PUT', path, undefined, body);
  ratingHeaders(guestWrite);
  await problem(guestWrite, 'PUT', publicContract, 401, 'SESSION_REQUIRED');
  await problem(await send('PUT', path, visitor, body, { csrf: 'invalid' }), 'PUT', publicContract, 403, 'CSRF_REJECTED');
  await problem(await send('PUT', path, owner, body), 'PUT', publicContract, 403, 'POI_RATING_OWN');
  await problem(await send('PUT', path, visitor, body, { key: false }), 'PUT', publicContract, 400, 'INVALID_REQUEST');
  for (const invalid of [
    { ...body, score: 0 },
    { ...body, score: 6 },
    { ...body, score: 1.5 },
    { ...body, score: '5' },
    { ...body, visibility: 'private' },
    { ...body, position_revision_id: 'invalid' },
    { ...body, public_epoch: 'invalid' },
    { ...body, expected_rating_revision_id: 'invalid' },
  ]) {
    await problem(await send('PUT', path, visitor, invalid), 'PUT', publicContract, 400, 'INVALID_REQUEST');
  }
  await problem(await send('GET', ratingPath('invalid')), 'GET', publicContract, 400, 'INVALID_REQUEST');
  await problem(await send('GET', `${path}?score=5`), 'GET', publicContract, 400, 'INVALID_REQUEST');
  await problem(await send('GET', ratingPath(randomUUID())), 'GET', publicContract, 404, 'NOT_FOUND');
  expect(await readRating(path)).toEqual(original);
});

it('removes a public vote when saved privately and restores one vote only after explicit public confirmation', async () => {
  const { poiId } = await publishedPlace('Камни у лесного озера', 71.36);
  const path = ratingPath(poiId);
  const [firstTrip, secondTrip, unlinkedTrip] = await Promise.all([trip(visitor), trip(visitor), trip(visitor)]);
  const firstTripRating = tripRatingPath(firstTrip.trip_id, poiId);
  const secondTripRating = tripRatingPath(secondTrip.trip_id, poiId);
  const vote = await ratingResult(await send('PUT', path, visitor, scoreBody(await readRating(path, visitor), 5)));
  for (const available of [firstTrip, secondTrip]) {
    expect((await send('PUT', tripPoiPath(available.trip_id, poiId), visitor)).status).toBe(204);
  }
  await problem(await send('GET', firstTripRating), 'GET', tripContract, 401, 'SESSION_REQUIRED');
  const unauthorized = await send('GET', firstTripRating, owner);
  ratingHeaders(unauthorized);
  await problem(unauthorized, 'GET', tripContract, 404, 'NOT_FOUND');
  await problem(await send('GET', tripRatingPath(unlinkedTrip.trip_id, poiId), visitor), 'GET', tripContract, 404, 'NOT_FOUND');
  await problem(await send('GET', tripRatingPath(ownerTrip.trip_id, poiId), owner), 'GET', tripContract, 404, 'NOT_FOUND');
  const before = await readRating(firstTripRating, visitor);
  expect(before).toMatchObject({
    summary: null,
    public_epoch: null,
    my_rating: vote.my_rating,
    can_rate: true,
  });
  await problem(await send('PUT', firstTripRating, visitor, scoreBody(vote, 4)), 'PUT', tripContract, 400, 'INVALID_REQUEST');
  const privateBody = scoreBody(before, 5);
  await problem(await send('PUT', firstTripRating, owner, privateBody), 'PUT', tripContract, 404, 'NOT_FOUND');

  const personal = await ratingResult(await send('PUT', firstTripRating, visitor, privateBody));
  expect(personal).toMatchObject({ summary: null, public_epoch: null, my_rating: { score: 5, visibility: 'private' } });
  expect(personal.my_rating?.revision_id).not.toBe(vote.my_rating?.revision_id);
  expect(await readRating(secondTripRating, visitor)).toEqual(personal);
  const beforeConfirmation = await readRating(path, visitor);
  expect(beforeConfirmation).toMatchObject({ summary: emptySummary, my_rating: personal.my_rating });
  expect(await readRating(path)).toMatchObject({ summary: emptySummary, my_rating: null });
  expect(await readRating(path, owner)).toMatchObject({ summary: emptySummary, my_rating: null });

  const confirmed = await ratingResult(await send('PUT', path, visitor, scoreBody(beforeConfirmation, 5)));
  expect(confirmed).toMatchObject({ summary: { average: 5, count: 1 }, my_rating: { score: 5, visibility: 'public' } });
  expect(await readRating(firstTripRating, visitor)).toMatchObject({ summary: null, my_rating: confirmed.my_rating });
  const { rows } = await server.app.get(SocialDatabase).transaction(client => client.query(
    'SELECT score, visibility FROM social.poi_ratings WHERE poi_id = $1 AND actor_user_id = $2',
    [poiId, visitor.id],
  ));
  expect(rows).toEqual([{ score: 5, visibility: 'public' }]);
});

it('serializes competing writes and returns current data on the replay of an accepted request', async () => {
  const { poiId } = await publishedPlace('Обрыв над рекой', 72.48);
  const path = ratingPath(poiId);
  const before = await readRating(path, visitor);
  const body = scoreBody(before, 2);
  const key = randomUUID();
  const results = await Promise.all([
    send('PUT', path, visitor, body, { key }).then(ratingResult),
    send('PUT', path, visitor, body, { key }).then(ratingResult),
  ]);
  expect(results[0]).toEqual(results[1]);
  expect(results[0]?.summary).toEqual({ average: 2, count: 1 });
  const original = results[0]!;
  await problem(await send('PUT', path, visitor, { ...body, score: 3 }, { key }), 'PUT', publicContract, 409, 'IDEMPOTENCY_KEY_REUSED');

  const competing = await Promise.all([
    send('PUT', path, visitor, scoreBody(original, 4)),
    send('PUT', path, visitor, scoreBody(original, 5)),
  ]);
  expect(competing.map(response => response.status).sort()).toEqual([200, 409]);
  const changed = await ratingResult(competing.find(response => response.status === 200)!);
  await problem(competing.find(response => response.status === 409)!, 'PUT', publicContract, 409, 'POI_RATING_STATE_CHANGED');
  expect(await ratingResult(await send('PUT', path, visitor, body, { key }))).toEqual(changed);
  expect(await readRating(path, visitor)).toEqual(changed);
  expect(changed.summary?.count).toBe(1);
});

it('closes the aggregate on withdrawal, restores it at the same position, and starts fresh after a move', async () => {
  const name = 'Старый мост у протоки';
  const { poiId, published, position } = await publishedPlace(name, 73.6);
  const path = ratingPath(poiId);
  const before = await readRating(path, visitor);
  const body = scoreBody(before, 4);
  const key = randomUUID();
  const protectedWrite = gate();
  const allowCommit = gate();
  const ratings = server.app.get(PoiRatings);
  const write = ratings.write.bind(ratings);
  const pause = vi.spyOn(ratings, 'write').mockImplementationOnce((context, actorId, command, confirmActor) =>
    write(context, actorId, command, async () => {
      await confirmActor?.();
      protectedWrite.release();
      await allowCommit.wait;
    }));
  const writing = send('PUT', path, visitor, body, { key }).then(ratingResult);
  let withdrawal: Promise<Publication> | undefined;
  let first: Rating;
  let withdrawn: Publication;
  try {
    await Promise.race([protectedWrite.wait, writing.then(() => {
      throw new Error('Expected the rating transaction to await controlled release');
    })]);
    await expect(geoPool.query('SELECT id FROM geo.pois WHERE id = $1 FOR UPDATE NOWAIT', [poiId]))
      .rejects.toMatchObject({ code: '55P03' });
    withdrawal = send('POST', `${publicationPath(poiId)}/withdraw`, owner, {
      workflow_revision_id: published.workflow_revision_id,
    }).then(response => json<Publication>(response, 200));
    allowCommit.release();
    [first, withdrawn] = await Promise.all([writing, withdrawal]);
  }
  finally {
    allowCommit.release();
    await Promise.allSettled([writing, withdrawal]);
    pause.mockRestore();
  }
  for (const viewer of [undefined, visitor, owner]) {
    await problem(await send('GET', path, viewer), 'GET', publicContract, 404, 'NOT_FOUND');
  }
  await problem(await send('PUT', path, visitor, body, { key }), 'PUT', publicContract, 404, 'NOT_FOUND');
  const restored = await publish(withdrawn);
  const current = await readRating(path, visitor);
  expect(current).toMatchObject({ position_revision_id: first.position_revision_id, summary: first.summary, my_rating: first.my_rating });
  expect(current.public_epoch).not.toBe(first.public_epoch);
  await problem(await send('PUT', path, visitor, body, { key }), 'PUT', publicContract, 409, 'POI_RATING_CONTEXT_CHANGED');

  const moved = await saveDraft(poiId, name, { ...position, lon: position.lon + 0.06 }, restored.workflow_revision_id);
  await publish(moved);
  const newPosition = await readRating(path, visitor);
  expect(newPosition.position_revision_id).not.toBe(first.position_revision_id);
  expect(newPosition).toMatchObject({ summary: emptySummary, my_rating: null });
  await problem(await send('PUT', path, visitor, scoreBody(current, 3)), 'PUT', publicContract, 409, 'POI_RATING_CONTEXT_CHANGED');
  expect(await readRating(path, visitor)).toEqual(newPosition);
});

it('allows Social to execute the scope check without read access to Geo or Travel owner tables', async () => {
  const { rows } = await server.app.get(SocialDatabase).transaction(client => client.query(
    `SELECT n.nspname AS owner, has_table_privilege(c.oid, 'SELECT') AS can_read,
            has_function_privilege('geo.lock_poi_rating_context(uuid,uuid,uuid)', 'EXECUTE') AS can_check_scope
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE (n.nspname, c.relname) IN (('geo', 'pois'), ('travel', 'trips'))
     ORDER BY n.nspname`,
  ));
  expect(rows).toEqual([
    { owner: 'geo', can_read: false, can_check_scope: true },
    { owner: 'travel', can_read: false, can_check_scope: true },
  ]);
});
