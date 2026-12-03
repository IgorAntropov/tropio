import {
  beforeAll,
  expect,
  it,
  vi,
} from 'vitest';
import { GeoPublicationService } from '../src/geo/publication/geo-publication.service.js';
import { CatalogService } from '../src/publication/catalog.service.js';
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
  identityPool,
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
  text_hidden: boolean;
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
type Report = {
  id: string;
  review_id: string;
  trip_id: string;
  trip_title: string | null;
  author_name: string | null;
  review_state: 'visible' | 'edited' | 'unavailable' | 'hidden';
  reported_at: string;
  reason: string;
  snapshot_text: string;
  current_text: string | null;
  review_version: string | null;
  decision: { action: 'hide' | 'reject' | 'close'; basis: string; decided_by: string } | null;
};
type Queue = { items: Report[]; next_cursor: string | null; counts: { pending: number; resolved: number } };

const queue = '/admin/trip-review-reports';
let operator: Actor;

beforeAll(async () => {
  operator = await actor();
  await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1,$2)', [operator.id, 'super_admin']);
});

function saveReview(path: string, author: Actor, stars: number, text: string) {
  return send('PUT', path, author, { stars, text }).then(response => json<{ review: Review; rating: Rating }>(response, 200));
}

function reportPath(journey: string, reviewId: string) {
  return `${journey}/reviews/${reviewId}/reports`;
}

async function openReport(reviewId: string, operator: Actor) {
  const { items } = await json<Queue>(await send('GET', queue + '?limit=50', operator), 200);
  const matches = items.filter(item => item.review_id === reviewId);
  expect(matches).not.toHaveLength(0);
  expect(matches[0]).not.toHaveProperty('snapshot_text');
  const path = `${queue}/${matches[0]!.id}`;
  return { path, report: await json<Report>(await send('GET', path, operator), 200) };
}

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

it('keeps the first report snapshot and hides only the review text after a checked decision', async () => {
  const [owner, first, second, reporter] = await Promise.all([actor(), actor(), actor(), actor()]);
  const journey = await publishedTrip(owner, [first, second]);
  await complete(journey.path, owner);
  const original = 'Сбор после маршрута. <strong>Исходный текст.</strong>';
  const { review } = await saveReview(journey.write, first, 2, original);
  const { review: starsOnly } = await saveReview(journey.write, second, 4, '');
  const path = reportPath(journey.path, review.id);
  const reason = { reason: 'Личные данные' };
  expect((await send('POST', path, undefined, reason)).status).toBe(401);
  expect((await send('POST', path, first, reason)).status).toBe(404);
  expect((await send('POST', reportPath(journey.path, starsOnly.id), reporter, reason)).status).toBe(404);
  expect((await send('POST', path, reporter, { reason: '   ' })).status).toBe(400);
  expect((await send('POST', path, reporter, reason, { csrf: 'invalid' })).status).toBe(403);
  expect((await send('GET', queue)).status).toBe(401);
  expect((await send('GET', queue, reporter)).status).toBe(404);
  expect((await send('POST', path, reporter, reason)).status).toBe(204);
  const { path: moderation, report: initial } = await openReport(review.id, operator);
  expect(initial).toMatchObject({
    review_state: 'visible',
    reason: reason.reason,
    snapshot_text: original,
    current_text: original,
  });
  expect(initial.review_version).toMatch(/^[a-f0-9]{64}$/);
  expect((await send('GET', moderation, reporter)).status).toBe(404);
  expect((await send('POST', moderation + '/decision', reporter, { action: 'reject', basis: reason.reason })).status).toBe(404);

  const revised = 'Текущий текст отзыва, который требует повторной проверки.';
  await saveReview(journey.write, first, 2, revised);
  expect((await send('POST', path, reporter, { reason: 'Повтор с другой причиной' })).status).toBe(204);
  const pending = await json<Queue>(await send('GET', queue + '?q=томи', operator), 200);
  expect(pending.items.filter(item => item.review_id === review.id)).toHaveLength(1);
  const updated = await json<Report>(await send('GET', moderation, operator), 200);
  expect(updated).toMatchObject({
    reported_at: initial.reported_at,
    reason: reason.reason,
    snapshot_text: original,
    current_text: revised,
    review_state: 'edited',
  });
  expect(updated.review_version).not.toBe(initial.review_version);
  const decisionPath = moderation + '/decision';
  for (const body of [{ action: 'hide', basis: reason.reason }, { action: 'hide', basis: '', review_version: updated.review_version }]) {
    expect((await send('POST', decisionPath, operator, body)).status).toBe(400);
  }
  const stale = await json<{ code: string }>(await send('POST', decisionPath, operator, {
    action: 'hide',
    basis: reason.reason,
    review_version: initial.review_version,
  }), 409);
  expect(stale.code).toBe('TRIP_REVIEW_STATE_CHANGED');
  const before = await page(journey.list + '?limit=1');
  expect(before.items[0]?.id).toBe(starsOnly.id);
  const decide = (basis: string) => send('POST', decisionPath, operator, { action: 'hide', basis, review_version: updated.review_version })
    .then(response => json<Report>(response, 200));
  const [firstResult, secondResult] = await Promise.all([decide('Первое основание'), decide('Второе основание')]);
  expect(firstResult).toEqual(secondResult);
  expect(firstResult).toMatchObject({
    review_state: 'hidden',
    current_text: null,
    review_version: null,
    snapshot_text: original,
    decision: { action: 'hide', decided_by: operator.id },
  });
  expect(await json<Queue>(await send('GET', queue + '?status=resolved', operator), 200)).toMatchObject({
    items: [{ id: initial.id, decision: firstResult.decision }],
  });
  const hidden = {
    id: review.id,
    text: '',
    text_hidden: true,
    stars: 2,
  };
  const continuation = await page(journey.list + '?limit=1&cursor=' + before.next_cursor);
  expect(continuation).toMatchObject({ rating: before.rating, items: [hidden] });
  expect(await page(journey.list, first)).toMatchObject({ own: hidden, rating: before.rating });
  expect(await page(journey.list, owner)).toMatchObject({ items: [expect.objectContaining({ id: starsOnly.id }), hidden], rating: before.rating });
  expect(await saveReview(journey.write, first, 3, 'Попытка повторно опубликовать текст')).toMatchObject({
    review: { ...hidden, stars: 3 },
    rating: { average: 3.5, count: 2 },
  });
  expect((await send('POST', path, second, reason)).status).toBe(404);
}, 25_000);

it('rejects a complaint on a readable trip and limits the snapshot of an unpublished trip to the platform owner', async () => {
  const [owner, first, second, reporter] = await Promise.all([actor(), actor(), actor(), actor()]);
  const journey = await publishedTrip(owner, [first, second]);
  const other = await publishedTrip(owner, []);
  await complete(journey.path, owner);
  await complete(other.path, owner);
  const { review } = await saveReview(journey.write, first, 4, 'Первый видимый отзыв');
  const { review: secondReview } = await saveReview(journey.write, second, 5, 'Второй видимый отзыв');
  const reason = { reason: 'Жалоба на отзыв' };
  expect((await send('POST', reportPath(other.path, review.id), reporter, reason)).status).toBe(404);
  expect((await send('POST', reportPath(journey.path, review.id), reporter, reason)).status).toBe(204);
  expect((await send('POST', reportPath(journey.path, secondReview.id), reporter, reason)).status).toBe(204);
  const { path: firstReport } = await openReport(review.id, operator);
  const { path: secondReport, report: original } = await openReport(secondReview.id, operator);
  const correction = 'Уточнённый текст первого отзыва';
  await saveReview(journey.write, first, 4, correction);
  expect(await json<Report>(await send('POST', firstReport + '/decision', operator, {
    action: 'reject',
    basis: 'Автор уточнил формулировку',
  }), 200)).toMatchObject({
    review_state: 'edited',
    snapshot_text: review.text,
    current_text: correction,
    decision: { action: 'reject' },
  });
  expect(await page(journey.list)).toMatchObject({ items: [expect.objectContaining({ id: secondReview.id }), { id: review.id, text: correction, text_hidden: false }] });
  const draft = await json<Trip>(await send('GET', journey.path + '/draft', owner), 200);
  expect((await send('POST', journey.path + '/unpublish', owner, {
    trip_revision_id: draft.trip_revision_id,
    publication_id: journey.publicationId,
  })).status).toBe(200);
  expect((await send('POST', reportPath(journey.path, secondReview.id), owner, reason)).status).toBe(404);
  const unavailable = {
    trip_title: null,
    author_name: null,
    review_state: 'unavailable',
    current_text: null,
    review_version: null,
    snapshot_text: original.snapshot_text,
  };
  expect(await json<Report>(await send('GET', secondReport, operator), 200)).toMatchObject(unavailable);
  expect((await send('POST', secondReport + '/decision', operator, {
    action: 'hide',
    basis: 'Проверили права',
    review_version: original.review_version,
  })).status).toBe(409);
  expect(await json<Report>(await send('POST', secondReport + '/decision', operator, {
    action: 'close',
    basis: 'Поездка снята с публикации',
  }), 200)).toMatchObject({ ...unavailable, decision: { action: 'close', decided_by: operator.id } });
}, 25_000);

it('refreshes public and administrative review text after a moderator hides it during response construction', async () => {
  const [owner, first, second, third, reporter] = await Promise.all([actor(), actor(), actor(), actor(), actor()]);
  const journey = await publishedTrip(owner, [first, second, third]);
  await complete(journey.path, owner);
  const firstText = 'Текст, прочитанный перед скрытием.';
  const thirdText = 'Текст, прочитанный в карточке до скрытия.';
  const { review: firstReview } = await saveReview(journey.write, first, 3, firstText);
  const { review: secondReview } = await saveReview(journey.write, second, 4, 'Текст до изменения.');
  const { review: thirdReview } = await saveReview(journey.write, third, 5, thirdText);
  for (const review of [firstReview, secondReview, thirdReview]) {
    expect((await send('POST', reportPath(journey.path, review.id), reporter, { reason: 'Личные данные' })).status).toBe(204);
  }
  const firstReport = await openReport(firstReview.id, operator);
  const secondReport = await openReport(secondReview.id, operator);
  const thirdReport = await openReport(thirdReview.id, operator);
  async function hide(path: string, version: string | null) {
    expect(version).not.toBeNull();
    const response = await send('POST', path + '/decision', operator, {
      action: 'hide',
      basis: 'Проверили текст',
      review_version: version,
    });
    expect(await json<Report>(response, 200)).toMatchObject({ review_state: 'hidden', current_text: null });
  }

  const reviews = server.app.get(TripReviews);
  const read = reviews.list.bind(reviews);
  const hideAfterRead = vi.spyOn(reviews, 'list').mockImplementationOnce(async (...args) => {
    const data = await read(...args);
    expect(data.own?.text).toBe(firstText);
    await hide(firstReport.path, firstReport.report.review_version);
    return data;
  });
  try {
    const response = await page(journey.list, first);
    expect(response.own).toMatchObject({
      id: firstReview.id,
      text: '',
      text_hidden: true,
      stars: 3,
    });
    expect(response.items.find(review => review.id === firstReview.id)).toEqual(response.own);
    expect(response.rating).toEqual({ average: 4, count: 3 });
    expect(hideAfterRead).toHaveBeenCalledOnce();
  }
  finally {
    hideAfterRead.mockRestore();
  }

  const write = reviews.save.bind(reviews);
  const hideAfterSave = vi.spyOn(reviews, 'save').mockImplementationOnce(async (...args) => {
    const saved = await write(...args);
    expect(saved.review.text).toBe('Текст после изменения.');
    const current = await json<Report>(await send('GET', secondReport.path, operator), 200);
    await hide(secondReport.path, current.review_version);
    return saved;
  });
  try {
    expect(await saveReview(journey.write, second, 4, 'Текст после изменения.')).toMatchObject({
      review: {
        id: secondReview.id,
        text: '',
        text_hidden: true,
        stars: 4,
      },
      rating: { average: 4, count: 3 },
    });
    expect(hideAfterSave).toHaveBeenCalledOnce();
  }
  finally {
    hideAfterSave.mockRestore();
  }

  const catalog = server.app.get(CatalogService);
  const readTitle = catalog.tripReviewTitle.bind(catalog);
  const enrichAfterHide = vi.fn(async (tripId: string) => {
    const title = await readTitle(tripId);
    await hide(thirdReport.path, thirdReport.report.review_version);
    return title;
  });
  const hideDuringEnrichment = vi.spyOn(catalog, 'tripReviewTitle').mockImplementationOnce(enrichAfterHide);
  try {
    expect(await json<Report>(await send('GET', thirdReport.path, operator), 200)).toMatchObject({
      review_state: 'hidden',
      current_text: null,
      review_version: null,
      snapshot_text: thirdText,
      decision: { action: 'hide', decided_by: operator.id },
    });
    expect(enrichAfterHide).toHaveBeenCalledOnce();
  }
  finally {
    hideDuringEnrichment.mockRestore();
  }
}, 25_000);
