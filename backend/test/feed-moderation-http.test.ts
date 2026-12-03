import { randomUUID } from 'node:crypto';
import {
  beforeAll,
  expect,
  it,
  vi,
} from 'vitest';
import { IdentityService } from '../src/identity/identity.service.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import type {
  Actor,
  Route,
  Trip,
} from './geo-http-fixture.js';
import { tripCover } from './trip-cover-fixture.js';
import {
  actor,
  draftBody,
  identityPool,
  json,
  moderator,
  positions,
  routePath,
  send,
  server,
  trip,
} from './geo-http-fixture.js';

type Comment = { id: string; text: string; parent_id: string | null; reply_to_id: string | null; reply_to_author?: { id: string } };
type Entry = {
  id: string;
  kind: 'post' | 'trip' | 'progress';
  trip?: { trip_id: string; cover_id: string | null; completed: boolean };
  metrics: { comments: number; likes: number; views: number };
};
type Decision = { action: 'hide' | 'reject' | 'close'; basis: string; decided_at: string; decided_by: string };
type Summary = { id: string; comment_id: string; entry_id: string; comment_state: string; decision: Decision | null };
type Detail = Summary & { reason: string; comment_text: string; entry_title: string | null; entry_context: string | null };
type Page<T> = { items: T[]; next_cursor: string | null };
type ReportPage = Page<Summary> & { counts: { pending: number; resolved: number } };
type Operation = { operation_id: string; status: string; publication_id: string };

const reportsPath = '/admin/feed-comment-reports';
const entryReportsPath = '/admin/feed-entry-reports';
let operator: Actor;

beforeAll(async () => {
  operator = await actor();
  await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, $2)', [operator.id, 'super_admin']);
});

async function post(publisher: Actor, text: string, audience: 'world' | 'friends' = 'world') {
  const { id } = await json<Entry>(await send('POST', '/feed/posts', publisher, { audience, text, photos: [] }), 201);
  return { id, path: '/feed/entries/post/' + id };
}

function comment(path: string, person: Actor, text: string, parent_id?: string) {
  return send('POST', path + '/comments', person, { text, parent_id }).then(response => json<Comment>(response, 201));
}

function reportPath(path: string, id: string) {
  return path + '/comments/' + id + '/reports';
}

async function report(path: string, id: string, person: Actor, reason: string) {
  const response = await send('POST', reportPath(path, id), person, { reason });
  expect(response.status, await response.text()).toBe(204);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
}

async function readReports(status: 'pending' | 'resolved', options: Record<string, string> = {}) {
  const query = new URLSearchParams({ status, limit: '50', ...options });
  const response = await send('GET', reportsPath + '?' + query, operator);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toContain('Cookie');
  return json<ReportPage>(response, 200);
}

async function pendingReport(id: string) {
  const { items } = await readReports('pending');
  const hits = items.filter(item => item.comment_id === id);
  expect(hits).toHaveLength(1);
  expect(hits[0]).not.toHaveProperty('comment_text');
  return `${reportsPath}/${hits[0]!.id}`;
}

function decision(path: string, action: Decision['action'], basis: string) {
  return send('POST', path + '/decision', operator, { action, basis }).then(response => json<Detail>(response, 200));
}

function feed(query: string, viewer: Actor) {
  return send('GET', '/feed?' + query, viewer).then(response => json<Page<Entry>>(response, 200));
}

function discussion(path: string, viewer: Actor) {
  return send('GET', path + '/comments', viewer).then(response => json<Page<Comment>>(response, 200));
}

it('AT-28 hides one reported comment, discounts it in both feed tabs and keeps its reply visible', async () => {
  const [publisher, reviewer] = await Promise.all([actor(), actor()]);
  await json(await send('PUT', '/me/friend-requests/with/' + reviewer.id, publisher), 200);
  const requests = await json<{ items: { request_id: string }[] }>(await send('GET', '/me/friends?kind=incoming', reviewer), 200);
  expect((await send('POST', '/me/friend-requests/' + requests.items[0]!.request_id + '/accept', reviewer)).status).toBe(204);
  const { id, path } = await post(publisher, 'Маршрут вдоль берега для проверки модерации');
  const original = 'Комментарий на момент жалобы';
  const first = await comment(path, publisher, original);
  const reply = await comment(path, reviewer, 'Ответ остаётся видимым', first.id);
  const audiences = ['world', 'friends'];
  for (const audience of audiences) {
    const { items } = await feed(`audience=${audience}&limit=50`, reviewer);
    expect(items.find(item => item.id === id)?.metrics.comments).toBe(2);
  }
  expect((await discussion(path, reviewer)).items).toMatchObject([{ id: first.id }, { id: reply.id, parent_id: first.id, reply_to_id: first.id }]);

  await report(path, first.id, reviewer, 'Первая причина');
  await json(await send('PATCH', path + '/comments/' + first.id, publisher, { text: 'Изменённый текст' }), 200);
  await report(path, first.id, reviewer, 'Повтор с другой причиной');
  const resource = await pendingReport(first.id);
  const detail = await json<Detail>(await send('GET', resource, operator), 200);
  expect(detail).toMatchObject({
    entry_id: id,
    comment_id: first.id,
    comment_state: 'edited',
    comment_text: original,
    reason: 'Первая причина',
    decision: null,
  });

  const before = (await readReports('pending')).counts;
  const firstDecision = await decision(resource, 'hide', 'Содержимое нарушает правила обсуждения.');
  expect(firstDecision).toMatchObject({
    comment_state: 'hidden',
    decision: {
      action: 'hide',
      basis: 'Содержимое нарушает правила обсуждения.',
      decided_by: operator.id,
      decided_at: expect.any(String),
    },
  });
  expect(await decision(resource, 'hide', 'Повтор команды')).toEqual(firstDecision);
  expect((await readReports('pending')).items.some(item => item.id === detail.id)).toBe(false);
  const resolved = await readReports('resolved');
  expect(resolved.items.find(item => item.id === detail.id)?.decision).toEqual(firstDecision.decision);
  expect(resolved.counts).toEqual({ pending: before.pending - 1, resolved: before.resolved + 1 });

  for (const audience of audiences) {
    const { items } = await feed(`audience=${audience}&limit=50`, reviewer);
    expect(items.find(item => item.id === id)?.metrics.comments).toBe(1);
  }
  const { items } = await discussion(path, reviewer);
  expect(items).toMatchObject([{
    id: reply.id,
    text: 'Ответ остаётся видимым',
    parent_id: null,
    reply_to_id: null,
  }]);
  expect(items[0]).not.toHaveProperty('reply_to_author');
  expect((await send('POST', path + '/comments', reviewer, { text: 'Ответ на скрытый', parent_id: first.id })).status).toBe(404);
  expect((await send('PUT', path + '/comments/' + first.id + '/like', reviewer)).status).toBe(404);
}, 15_000);

it('keeps moderation data private and preserves one audit decision per report after concurrent actions', async () => {
  const [publisher, reader] = await Promise.all([actor(), actor()]);
  await json(await send('PATCH', '/me', publisher, { display_name: 'Наблюдатель с берега' }), 200);
  const { path } = await post(publisher, 'Запись с автором для фильтра жалоб');
  const another = await post(publisher, 'Другая запись того же автора');
  const privateEntry = await post(publisher, 'Закрытая запись', 'friends');
  const visible = await comment(path, publisher, '<em>Обычная строка в обсуждении</em>');
  const removed = await comment(path, publisher, 'Текст до удаления');
  const privateComment = await comment(privateEntry.path, publisher, 'Комментарий в закрытой записи');
  const endpoint = reportPath(path, visible.id);
  const valid = { reason: 'Проверить обсуждение' };
  expect((await send('POST', endpoint, publisher, valid)).status).toBe(404);
  expect((await send('POST', reportPath(another.path, visible.id), reader, valid)).status).toBe(404);
  expect((await send('POST', reportPath(privateEntry.path, privateComment.id), reader, valid)).status).toBe(404);
  for (const reason of [null, 8, ' ', 'а'.repeat(501)]) {
    expect((await send('POST', endpoint, reader, { reason })).status).toBe(400);
  }
  await report(path, visible.id, reader, valid.reason);
  await report(path, removed.id, reader, 'Комментарий позже удалён');
  const [visiblePath, removedPath] = await Promise.all([pendingReport(visible.id), pendingReport(removed.id)]);
  for (const outsider of [reader, moderator]) {
    expect((await send('GET', reportsPath + '?status=pending', outsider)).status).toBe(404);
    expect((await send('GET', visiblePath, outsider)).status).toBe(404);
    expect((await send('POST', visiblePath + '/decision', outsider, { action: 'hide', basis: 'Нет права' })).status).toBe(404);
  }
  expect((await send('GET', visiblePath)).status).toBe(401);
  expect((await send('GET', reportsPath + '/' + randomUUID(), operator)).status).toBe(404);
  expect((await send('POST', visiblePath + '/decision', operator, { action: 'hide', basis: 'Запрос без подтверждения' }, { csrf: 'invalid' })).status).toBe(403);
  for (const body of [
    { action: 'unknown', basis: 'Проверить' },
    { action: 'reject', basis: '  ' },
    { action: 'reject', basis: 42 },
    { action: 'reject', basis: 'а'.repeat(501) },
  ]) {
    expect((await send('POST', visiblePath + '/decision', operator, body)).status).toBe(400);
  }

  const name = 'Наблюдатель с берега';
  const first = await readReports('pending', { q: name, limit: '1' });
  expect(first).toMatchObject({ items: [expect.objectContaining({ comment_id: removed.id })], next_cursor: expect.any(String) });
  expect(first.counts).toEqual((await readReports('pending')).counts);
  const next = await readReports('pending', { q: name, limit: '1', cursor: first.next_cursor! });
  expect(next).toMatchObject({ items: [expect.objectContaining({ comment_id: visible.id })], next_cursor: null });
  expect((await readReports('pending', { q: 'Нет таких жалоб %_' })).items).toEqual([]);

  const exact = await json<Detail>(await send('GET', visiblePath, operator), 200);
  expect(exact.comment_text).toBe(visible.text);
  expect(exact.decision).toBeNull();
  const rejected = await decision(visiblePath, 'reject', 'Основание для скрытия отсутствует.');
  expect(rejected).toMatchObject({ comment_state: 'visible', decision: { action: 'reject', decided_by: operator.id } });
  expect((await discussion(path, reader)).items.map(item => item.id)).toEqual([visible.id, removed.id]);
  expect(await json(await send('POST', path + '/views', reader), 200)).toMatchObject({ comments: 2 });

  expect((await send('DELETE', path + '/comments/' + removed.id, publisher)).status).toBe(204);
  expect(await json(await send('GET', removedPath, operator), 200)).toMatchObject({ comment_state: 'unavailable', comment_text: removed.text });
  expect((await send('POST', removedPath + '/decision', operator, { action: 'hide', basis: 'Опоздавшая команда' })).status).toBe(409);
  const outcomes = await Promise.all([
    decision(removedPath, 'close', 'Комментарий удалён автором.'),
    decision(removedPath, 'close', 'Объект больше недоступен.'),
  ]);
  expect(outcomes[0]?.decision).toEqual(outcomes[1]?.decision);
  expect(outcomes[0]?.decision).toMatchObject({ action: 'close', decided_by: operator.id });
  const { rows } = await server.app.get(SocialDatabase).transaction(client => client.query<Decision>(
    'SELECT action, basis, decided_by FROM social.feed_comment_report_decisions WHERE report_id = $1', [outcomes[0]!.id],
  ));
  expect(rows).toEqual([{ action: 'close', basis: outcomes[0]!.decision!.basis, decided_by: operator.id }]);
}, 15_000);

it('returns the saved decision to both requests when hiding and rejecting race', async () => {
  const [publisher, reader] = await Promise.all([actor(), actor()]);
  const { path } = await post(publisher, 'Запись с одновременными решениями по жалобе');
  const item = await comment(path, publisher, 'Текст для проверки одновременных решений');
  await report(path, item.id, reader, 'Подлежит проверке');
  const resource = await pendingReport(item.id);
  const [hide, reject] = await Promise.all([
    decision(resource, 'hide', 'Скрыть после проверки.'),
    decision(resource, 'reject', 'Оставить в обсуждении.'),
  ]);
  expect(hide.decision).not.toBeNull();
  expect(hide.decision).toEqual(reject.decision);
  expect(await json(await send('GET', resource, operator), 200)).toEqual(hide);

  const remainsVisible = hide.decision?.action === 'reject';
  const { items } = await discussion(path, reader);
  expect(items.map(comment => comment.id)).toEqual(remainsVisible ? [item.id] : []);
  expect(await json(await send('POST', path + '/views', reader), 200)).toMatchObject({ comments: remainsVisible ? 1 : 0 });
  const { rows } = await server.app.get(SocialDatabase).transaction(client => client.query<Decision>(
    'SELECT action, basis, decided_by FROM social.feed_comment_report_decisions WHERE report_id = $1', [hide.id],
  ));
  expect(rows).toEqual([{ action: hide.decision!.action, basis: hide.decision!.basis, decided_by: operator.id }]);
}, 15_000);

it('AT-28 removes a withdrawn trip and its activity from the feed, author filter and a previously issued cursor', async () => {
  const [publisher, reader] = await Promise.all([actor(), actor()]);
  const created = await trip(publisher);
  const path = '/trips/' + created.trip_id;
  const title = 'Открытый маршрут для проверки отзыва';
  const context = 'Контекст поездки после снятия с публикации остаётся закрытым';
  const draft = await json<Trip>(await send('PATCH', path, publisher, {
    trip_revision_id: created.trip_revision_id,
    title,
    description: context,
    visibility: 'public',
  }), 200);
  const route = await json<Route>(await send('PUT', routePath(draft), publisher, draftBody([positions[0], positions[1]], ['foot'])), 200);
  const operation = await json<Operation>(await send('POST', path + '/publish', publisher, {
    trip_revision_id: draft.trip_revision_id,
    routes: [{ day_id: draft.days[0]!.day_id, route_id: route.route_id, route_revision_id: route.route_revision_id }],
    poi_ids: [],
  }), 202);
  let published: Operation | undefined;
  await expect.poll(async () => {
    published = await json<Operation>(await send('GET', path + '/publication-operations/' + operation.operation_id, publisher), 200);
    return published.status;
  }, { timeout: 10_000, interval: 40 }).toBe('succeeded');

  const authorFeed = 'audience=world&author=' + publisher.id;
  const tripEntry = (await feed(authorFeed, reader)).items.find(item => item.kind === 'trip' && item.trip?.trip_id === created.trip_id);
  expect(tripEntry).toBeDefined();
  const tripPath = '/feed/entries/trip/' + tripEntry!.id;
  const remark = await comment(tripPath, reader, 'Открытое обсуждение поездки');
  expect(await json(await send('POST', tripPath + '/views', reader), 200)).toMatchObject({ comments: 1, views: 1 });
  expect(await json(await send('PUT', tripPath + '/like', reader), 200)).toMatchObject({ comments: 1, likes: 1, views: 1 });
  await report(tripPath, remark.id, publisher, 'Жалоба до снятия поездки с публикации');
  const review = await pendingReport(remark.id);
  expect(await json(await send('GET', review, operator), 200)).toMatchObject({ entry_title: title, entry_context: context });
  await reportEntry(tripPath, reader, 'Жалоба на поездку до снятия с публикации');
  const entryReview = await entryReportFor(tripEntry!.id);
  const original = await readEntryReport(entryReview);
  expect(original.snapshot).toMatchObject({ text: context });

  const marker = await post(publisher, 'Другая запись организатора остаётся доступной');
  await comment(marker.path, publisher, 'Обсуждение доступной записи');
  await comment(marker.path, reader, 'Второй комментарий у доступной записи');
  const limited = authorFeed + '&limit=1';
  const first = await feed(limited, reader);
  expect(first.items.map(item => item.id)).toEqual([marker.id]);
  expect(first.next_cursor).toBeTruthy();
  const continuation = limited + '&cursor=' + first.next_cursor;
  const before = await feed(continuation, reader);
  expect(before.items).toMatchObject([{ id: tripEntry!.id, metrics: { comments: 1, likes: 1, views: 1 } }]);
  const current = await json<Trip>(await send('GET', path + '/draft', publisher), 200);
  const identity = server.app.get(IdentityService);
  const publicOrganizers = identity.publicOrganizers.bind(identity);
  let withdrawnDuringProfiles = false;
  const delay = vi.spyOn(identity, 'publicOrganizers').mockImplementation(async (ids) => {
    const profiles = await publicOrganizers(ids);
    if (ids.includes(reader.id) && !withdrawnDuringProfiles) {
      withdrawnDuringProfiles = true;
      await json(await send('POST', path + '/unpublish', publisher, {
        trip_revision_id: current.trip_revision_id,
        publication_id: published!.publication_id,
      }), 200);
    }
    return profiles;
  });
  try {
    const during = await json<Detail>(await send('GET', review, operator), 200);
    expect(withdrawnDuringProfiles).toBe(true);
    expect(during).toMatchObject({ entry_title: null, entry_context: null, comment_text: remark.text });
  }
  finally {
    delay.mockRestore();
  }

  expect((await feed('audience=world&limit=50', reader)).items.some(item => item.id === tripEntry!.id)).toBe(false);
  expect((await feed(authorFeed, reader)).items.map(item => item.id)).toEqual([marker.id]);
  expect(await feed(continuation, reader)).toMatchObject({ items: [], next_cursor: null });
  expect((await send('GET', tripPath + '/comments', reader)).status).toBe(404);
  expect((await send('POST', tripPath + '/views', reader)).status).toBe(404);
  expect((await send('PUT', tripPath + '/like', reader)).status).toBe(404);
  expect((await send('POST', reportPath(tripPath, remark.id), operator, { reason: 'Поездка больше недоступна' })).status).toBe(404);
  expect((await discussion(marker.path, reader)).items).toHaveLength(2);
  expect(await json(await send('GET', path + '/draft', publisher), 200)).toMatchObject({ trip_id: created.trip_id });
  const moderation = await json<Detail>(await send('GET', review, operator), 200);
  expect(moderation).toMatchObject({ entry_title: null, entry_context: null, comment_text: remark.text });
  expect(JSON.stringify(moderation)).not.toContain(context);
  expect(await readEntryReport(entryReview)).toMatchObject({
    entry_state: 'unavailable',
    snapshot: original.snapshot,
    current_text: null,
    photos: [],
  });
  expect(await resolveEntryReport(entryReview, 'close', 'Поездка снята с публикации')).toMatchObject({ decision: { action: 'close' } });
}, 25_000);

type EntryReport = {
  id: string;
  entry_id: string;
  entry_state: 'visible' | 'edited' | 'unavailable' | 'hidden';
  reason: string;
  snapshot: { text: string | null; caption: string | null } | null;
  current_text: string | null;
  photos: { id: string; url: string }[];
  decision: Decision | null;
};

async function reportEntry(path: string, reporter: Actor, reason: string) {
  const response = await send('POST', path + '/reports', reporter, { reason });
  expect(response.status, await response.text()).toBe(204);
}

async function entryQueue() {
  const response = await send('GET', entryReportsPath + '?limit=50', operator);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  return json<Page<EntryReport> & { counts: { pending: number; resolved: number } }>(response, 200);
}

async function entryReportFor(entryId: string) {
  const { items } = await entryQueue();
  const report = items.find(item => item.entry_id === entryId)!;
  expect(report).toBeDefined();
  expect(report).not.toHaveProperty('snapshot');
  return `${entryReportsPath}/${report.id}`;
}

const readEntryReport = async (path: string) => json<EntryReport>(await send('GET', path, operator), 200);
const resolveEntryReport = (path: string, action: Decision['action'], basis: string) =>
  send('POST', path + '/decision', operator, { action, basis }).then(response => json<EntryReport>(response, 200));

it('keeps the first caption, uses current photos, and hides one entry from every feed and its direct activity', async () => {
  const [publisher, reader] = await Promise.all([actor(), actor()]);
  await json(await send('PUT', '/me/friend-requests/with/' + reader.id, publisher), 200);
  const friends = await json<{ items: { request_id: string }[] }>(await send('GET', '/me/friends?kind=incoming', reader), 200);
  expect((await send('POST', '/me/friend-requests/' + friends.items[0]!.request_id + '/accept', reader)).status).toBe(204);
  const first = await json<{ id: string; url: string }>(await send('POST', '/feed/media', publisher, await tripCover('png')), 201);
  const replacement = await json<{ id: string; url: string }>(await send('POST', '/feed/media', publisher, await tripCover('webp')), 201);
  const caption = 'Подпись и <em>текст</em> на момент жалобы';
  const saved = await json<Entry>(await send('POST', '/feed/posts', publisher, {
    audience: 'world',
    text: caption,
    photos: [{ media_id: first.id }],
  }), 201);
  const path = `/feed/entries/post/${saved.id}`;
  await reportEntry(path, reader, 'Первая причина');
  await json(await send('PATCH', '/feed/posts/' + saved.id, publisher, {
    audience: 'world',
    text: 'Новая подпись',
    photos: [{ media_id: replacement.id }],
  }), 200);
  await reportEntry(path, reader, 'Причина при повторе');
  const resource = await entryReportFor(saved.id);
  const detail = await readEntryReport(resource);
  expect(detail).toMatchObject({
    entry_state: 'edited',
    reason: 'Первая причина',
    current_text: 'Новая подпись',
    photos: [{ id: replacement.id }],
  });
  expect(detail.snapshot?.caption).toBe(caption);
  await json(await send('PATCH', '/feed/posts/' + saved.id, publisher, {
    audience: 'friends',
    text: 'Новая подпись',
    photos: [{ media_id: replacement.id }],
  }), 200);
  expect(await readEntryReport(resource)).toMatchObject({
    entry_state: 'unavailable',
    snapshot: detail.snapshot,
    current_text: null,
    photos: [],
  });
  expect((await send('GET', replacement.url.replace('/api/v1', ''), operator)).status).toBe(404);
  await json(await send('PATCH', '/feed/posts/' + saved.id, publisher, {
    audience: 'world',
    text: 'Новая подпись',
    photos: [{ media_id: replacement.id }],
  }), 200);
  expect((await send('GET', resource, reader)).status).toBe(404);
  expect((await send('GET', entryReportsPath)).status).toBe(401);
  expect((await send('GET', entryReportsPath + '/not-a-uuid', operator)).status).toBe(400);
  expect((await send('GET', entryReportsPath + '?limit=51', operator)).status).toBe(400);
  expect((await send('GET', entryReportsPath + '?cursor=invalid', operator)).status).toBe(400);
  const found = await json<Page<EntryReport>>(await send('GET', entryReportsPath + '?q=' + encodeURIComponent('Новая подпись'), operator), 200);
  expect(found.items).toContainEqual(expect.objectContaining({ entry_id: saved.id }));
  expect((await send('POST', resource + '/decision', reader, { action: 'hide', basis: 'Нет права' })).status).toBe(404);
  expect((await send('POST', resource + '/decision', operator, { action: 'hide', basis: '  ' })).status).toBe(400);
  const commentRow = await comment(path, reader, 'Обсуждение скрываемой записи');
  await json(await send('PUT', path + '/like', reader), 200);
  const marker = await post(publisher, 'Другая запись останется видимой');
  await comment(marker.path, reader, 'Первый комментарий для ранжирования');
  await comment(marker.path, publisher, 'Второй комментарий для ранжирования');
  const query = `audience=world&author=${publisher.id}&limit=1`;
  const firstPage = await feed(query, reader);
  expect(firstPage.items.map(item => item.id)).toEqual([marker.id]);
  expect(firstPage.next_cursor).toBeTruthy();
  const continuation = query + '&cursor=' + firstPage.next_cursor;
  expect((await feed(continuation, reader)).items.map(item => item.id)).toEqual([saved.id]);
  const rankedQuery = 'audience=world&limit=1';
  let worldPage = await feed(rankedQuery, reader);
  let rankedContinuation: string | undefined;
  for (let page = 0; page < 50 && worldPage.next_cursor; page++) {
    const resume = rankedQuery + '&cursor=' + worldPage.next_cursor;
    worldPage = await feed(resume, reader);
    if (worldPage.items[0]?.id === saved.id) {
      rankedContinuation = resume;
      break;
    }
  }
  expect(rankedContinuation).toBeTruthy();
  expect((await send('GET', replacement.url.replace('/api/v1', ''), reader)).status).toBe(200);
  const results = await Promise.all([
    resolveEntryReport(resource, 'hide', 'Скрыть публикацию по первому снимку'),
    resolveEntryReport(resource, 'hide', 'Конкурентное основание'),
  ]);
  expect(results[0]!.decision).toMatchObject({ action: 'hide', decided_by: operator.id });
  expect(results[1]!.decision).toEqual(results[0]!.decision);
  expect(results[0]!.snapshot).toEqual(detail.snapshot);
  expect(results[0]!.photos).toEqual([]);
  for (const query of ['audience=friends', 'audience=world', 'audience=world&author=' + publisher.id]) {
    const ids = (await feed(query + '&limit=50', reader)).items.map(item => item.id);
    expect(ids).toContain(marker.id);
    expect(ids).not.toContain(saved.id);
  }
  expect((await feed(continuation, reader)).items.map(item => item.id)).not.toContain(saved.id);
  expect((await feed(rankedContinuation!, reader)).items.map(item => item.id)).not.toContain(saved.id);
  expect((await send('GET', path + '/comments', reader)).status).toBe(404);
  expect((await send('POST', path + '/views', reader)).status).toBe(404);
  expect((await send('PUT', path + '/like', reader)).status).toBe(404);
  expect((await send('POST', reportPath(path, commentRow.id), reader, { reason: 'Запись скрыта' })).status).toBe(404);
  expect((await send('GET', replacement.url.replace('/api/v1', ''), reader)).status).toBe(404);
  expect((await send('PATCH', '/feed/posts/' + saved.id, publisher, { audience: 'world', text: 'Попытка правки', photos: [] })).status).toBe(404);
}, 35_000);

it('keeps a legacy report, rejects it without hiding the entry, and closes an unavailable entry separately', async () => {
  const [publisher, reader] = await Promise.all([actor(), actor()]);
  const legacy = await post(publisher, 'Текущая версия записи по старой жалобе');
  await server.app.get(SocialDatabase).transaction(client => client.query(
    `INSERT INTO social.feed_reports (entry_kind, entry_id, reporter_id, reason) VALUES ('post',$1,$2,'')`, [legacy.id, reader.id],
  ));
  const old = await entryReportFor(legacy.id);
  const commentRow = await comment(legacy.path, reader, 'Комментарий к видимой записи');
  expect(await readEntryReport(old)).toMatchObject({ reason: '', snapshot: null, current_text: 'Текущая версия записи по старой жалобе' });
  expect(await resolveEntryReport(old, 'reject', 'Доступный материал проверен')).toMatchObject({ entry_state: 'visible', decision: { action: 'reject' } });
  expect((await discussion(legacy.path, reader)).items).toMatchObject([{ id: commentRow.id }]);
  const deleted = await post(publisher, 'Будет удалена после подачи жалобы');
  await reportEntry(deleted.path, reader, 'Недоступная запись');
  const review = await entryReportFor(deleted.id);
  expect((await send('DELETE', '/feed/posts/' + deleted.id, publisher)).status).toBe(204);
  expect(await readEntryReport(review)).toMatchObject({
    entry_state: 'unavailable',
    current_text: null,
    photos: [],
    snapshot: { text: 'Будет удалена после подачи жалобы' },
  });
  expect((await send('POST', review + '/decision', operator, { action: 'hide', basis: 'Скрыть' })).status).toBe(409);
  expect(await resolveEntryReport(review, 'close', 'Автор удалил запись')).toMatchObject({ decision: { action: 'close' } });
}, 20_000);

it('hides the reported trip card and achievement without touching their authoritative sources', async () => {
  const [publisher, viewer] = await Promise.all([actor(), actor()]);
  await json(await send('PUT', '/me/friend-requests/with/' + viewer.id, publisher), 200);
  const friends = await json<{ items: { request_id: string }[] }>(await send('GET', '/me/friends?kind=incoming', viewer), 200);
  expect((await send('POST', '/me/friend-requests/' + friends.items[0]!.request_id + '/accept', viewer)).status).toBe(204);
  const created = await trip(publisher);
  const path = '/trips/' + created.trip_id;
  const draft = await json<Trip>(await send('PATCH', path, publisher, {
    trip_revision_id: created.trip_revision_id,
    title: 'Открытый маршрут с фотографией',
    description: 'Описание на момент жалобы',
    visibility: 'public',
    cover: await tripCover('png'),
  }), 200);
  const route = await json<Route>(await send('PUT', routePath(draft), publisher, draftBody([positions[0], positions[1]], ['foot'])), 200);
  const publication = await json<Operation>(await send('POST', path + '/publish', publisher, {
    trip_revision_id: draft.trip_revision_id,
    routes: [{ day_id: draft.days[0]!.day_id, route_id: route.route_id, route_revision_id: route.route_revision_id }],
    poi_ids: [],
  }), 202);
  await expect.poll(async () => (await json<Operation>(await send('GET', path + '/publication-operations/' + publication.operation_id, publisher), 200)).status, {
    timeout: 10_000,
    interval: 40,
  }).toBe('succeeded');
  const authorFeed = 'audience=friends&limit=50&author=' + publisher.id;
  const first = (await feed(authorFeed, viewer)).items.find(item => item.trip?.trip_id === draft.trip_id)!;
  expect(first).toBeDefined();
  const { cover_id: coverId } = first.trip!;
  expect(coverId).toBeTruthy();
  const feedMedia = `/feed/travel-media/${first.id}/${coverId}`;
  const catalogMedia = `/catalog/trips/${draft.trip_id}/covers/${coverId}`;
  const publicationEntry = `/feed/entries/trip/${first.id}`;
  const remark = await comment(publicationEntry, viewer, 'Комментарий к карточке публикации');
  await report(publicationEntry, remark.id, publisher, 'Жалоба на комментарий к карточке');
  const commentReview = await pendingReport(remark.id);
  await reportEntry(publicationEntry, viewer, 'Жалоба на публикацию поездки');
  const review = await entryReportFor(first.id);
  const original = await readEntryReport(review);
  expect(original.photos.map(photo => photo.id)).toContain(coverId);
  expect(Object.values(original.snapshot ?? {})).toContain('Описание на момент жалобы');
  const current = await json<Trip>(await send('GET', path + '/draft', publisher), 200);
  await json(await send('POST', path + '/complete', publisher, { trip_revision_id: current.trip_revision_id }), 200);
  expect(await json(await send('PUT', path + '/completion', publisher), 200)).toMatchObject({ state: 'confirmed' });
  const derived = (await feed(authorFeed, viewer)).items;
  const completion = derived.find(item => item.trip?.trip_id === draft.trip_id && item.trip.completed)!;
  const achievement = derived.find(item => item.kind === 'progress')!;
  expect(completion?.id).toBeTruthy();
  expect(achievement?.id).toBeTruthy();
  expect(await resolveEntryReport(review, 'hide', 'Скрыть только карточку публикации')).toMatchObject({ entry_state: 'hidden', photos: [], snapshot: original.snapshot });
  const afterTrip = (await feed(authorFeed, viewer)).items.map(item => item.id);
  expect(afterTrip).not.toContain(first.id);
  expect(afterTrip).toContain(completion.id);
  expect((await send('GET', feedMedia, viewer)).status).toBe(404);
  expect((await send('GET', catalogMedia)).status).toBe(200);
  expect((await send('GET', '/catalog/trips/' + draft.trip_id)).status).toBe(200);
  expect(await json(await send('GET', commentReview, operator), 200)).toMatchObject({
    comment_state: 'unavailable',
    comment_text: remark.text,
    entry_title: null,
    entry_context: null,
  });
  expect((await send('POST', commentReview + '/decision', operator, { action: 'hide', basis: 'Действие устарело' })).status).toBe(409);
  expect(await decision(commentReview, 'close', 'Карточка публикации уже скрыта')).toMatchObject({ decision: { action: 'close' } });
  const overview = await json(await send('GET', '/me/overview', publisher), 200);
  const progressPath = `/feed/entries/progress/${achievement.id}`;
  await reportEntry(progressPath, viewer, 'Жалоба на карточку достижения');
  const achievementReport = await entryReportFor(achievement.id);
  expect((await readEntryReport(achievementReport)).snapshot).not.toBeNull();
  await resolveEntryReport(achievementReport, 'hide', 'Скрыть публикацию достижения');
  expect((await feed(authorFeed, viewer)).items.map(item => item.id)).not.toContain(achievement.id);
  expect((await send('GET', progressPath + '/comments', publisher)).status).toBe(404);
  const updatedOverview = await json<{ achievements: unknown; level: unknown }>(await send('GET', '/me/overview', publisher), 200);
  expect(updatedOverview).toMatchObject({ achievements: (overview as typeof updatedOverview).achievements, level: (overview as typeof updatedOverview).level });
}, 30_000);
