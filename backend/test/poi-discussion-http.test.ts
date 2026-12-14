import { randomUUID } from 'node:crypto';
import {
  beforeAll,
  expect,
  it,
  vi,
} from 'vitest';
import { PoiDiscussions } from '../src/social/poi-discussions.js';
import {
  actor,
  categoryId,
  geoPool,
  identityPool,
  json,
  moderator,
  owner,
  problem,
  send,
  server,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
  Position,
} from './geo-http-fixture.js';

type Publication = { poi_id: string; workflow_revision_id: string };
type Comment = {
  id: string;
  text: string;
  author: { id: string };
  edited_at: string | null;
  can_edit: boolean;
  can_report: boolean;
};
type Metrics = { likes: number; comments: number; liked: boolean };
type Discussion = { items: Comment[]; next_cursor: string | null; position_revision_id: string; metrics: Metrics };
type Report = {
  id: string;
  entry_kind: 'poi';
  entry_id: string;
  comment_id: string;
  comment_state: string;
  decision: { action: string; decided_by: string } | null;
};

const reportQueue = '/admin/poi-comment-reports';
const contract = {
  discussion: '/pois/{poiId}/discussion',
  comments: '/pois/{poiId}/comments',
  comment: '/pois/{poiId}/comments/{commentId}',
  like: '/pois/{poiId}/like',
  report: '/pois/{poiId}/comments/{commentId}/reports',
  adminReport: '/admin/poi-comment-reports/{reportId}',
  adminDecision: '/admin/poi-comment-reports/{reportId}/decision',
};
const zeroMetrics = { likes: 0, comments: 0, liked: false };
let operator: Actor;

beforeAll(async () => {
  operator = await actor();
  await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, $2)', [operator.id, 'super_admin']);
});

const placePath = (poiId: string) => `/pois/${poiId}`;
const publicationPath = (poiId: string) => `${placePath(poiId)}/publication`;
const discussionPath = (poiId: string) => `${placePath(poiId)}/discussion`;
const commentPath = (poiId: string, commentId: string) => `${placePath(poiId)}/comments/${commentId}`;
const revision = (path: string, positionRevision: string) => `${path}?${new URLSearchParams({ position_revision_id: positionRevision })}`;

function details(name: string, position: Position) {
  return {
    category_id: categoryId,
    name,
    description: null,
    position,
  };
}

async function newDraft(name: string, lon: number) {
  const position = { lon, lat: 54.2 };
  const body = details(name, position);
  const { poi_id: poiId } = await json<Poi>(await send('POST', '/pois', owner, { ...body, visibility: 'private' }), 201);
  const draft = await save(poiId, name, position, null);
  return { poiId, draft, position };
}

async function save(poiId: string, name: string, position: Position, workflowRevision: string | null) {
  return json<Publication>(await send('PUT', publicationPath(poiId), owner, {
    ...details(name, position),
    workflow_revision_id: workflowRevision,
  }), 200);
}

async function submit(draft: Publication) {
  return json<Publication>(await send('POST', `${publicationPath(draft.poi_id)}/submit`, owner, {
    workflow_revision_id: draft.workflow_revision_id,
  }), 200);
}

async function approve(submission: Publication) {
  return json<Publication>(await send('POST', `${publicationPath(submission.poi_id)}/decide`, moderator, {
    workflow_revision_id: submission.workflow_revision_id,
    decision: 'approved',
  }), 200);
}

async function discussion(poiId: string, reader?: Actor, query?: URLSearchParams) {
  const response = await send('GET', discussionPath(poiId) + (query ? `?${query}` : ''), reader);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toMatch(/\bCookie\b/i);
  return json<Discussion>(response, 200);
}

async function publishedPlace(name: string, lon: number) {
  const draft = await newDraft(name, lon);
  const published = await approve(await submit(draft.draft));
  const { position_revision_id: positionRevision } = await discussion(draft.poiId);
  return { ...draft, published, positionRevision };
}

function createComment(poiId: string, positionRevision: string, author: Actor, text: string, key = randomUUID()) {
  return send('POST', revision(`${placePath(poiId)}/comments`, positionRevision), author, { text }, { key })
    .then(response => json<Comment>(response, 201));
}

it('gates discussion on currently approved global visibility and requires a session and CSRF for mutations', async () => {
  const { poiId, draft } = await newDraft('Скамья у музейного двора', 70.1);
  expect((await send('GET', placePath(poiId), owner)).status).toBe(200);
  for (const reader of [undefined, owner, visitor]) {
    await problem(await send('GET', discussionPath(poiId), reader), 'GET', contract.discussion, 404, 'NOT_FOUND');
  }
  const pending = await submit(draft);
  await problem(await send('GET', discussionPath(poiId), owner), 'GET', contract.discussion, 404, 'NOT_FOUND');
  await approve(pending);
  const guest = await discussion(poiId);
  expect(guest).toMatchObject({ items: [], next_cursor: null, metrics: zeroMetrics });
  const url = revision(`${placePath(poiId)}/like`, guest.position_revision_id);
  await problem(await send('PUT', url), 'PUT', contract.like, 401, 'SESSION_REQUIRED');
  await problem(await send('PUT', url, visitor, undefined, { csrf: 'invalid' }), 'PUT', contract.like, 403, 'CSRF_REJECTED');
  await problem(await send('PUT', `${placePath(poiId)}/like`, visitor), 'PUT', contract.like, 400, 'INVALID_REQUEST');
  expect((await discussion(poiId)).metrics).toEqual(zeroMetrics);
});

it('deduplicates parallel likes and a repeated comment command while keeping the author and guest views distinct', async () => {
  const { poiId, positionRevision } = await publishedPlace('Переход у канала', 71.2);
  const like = revision(`${placePath(poiId)}/like`, positionRevision);
  const likes = await Promise.all(Array.from({ length: 5 }, () => send('PUT', like, visitor).then(response => json<Metrics>(response, 200))));
  expect(likes).toEqual(Array.from({ length: 5 }, () => ({ likes: 1, comments: 0, liked: true })));
  expect((await discussion(poiId, owner)).metrics).toEqual({ likes: 1, comments: 0, liked: false });

  const text = 'Подход открыт со стороны набережной';
  const key = randomUUID();
  const duplicates = await Promise.all(Array.from({ length: 5 }, () => createComment(poiId, positionRevision, visitor, text, key)));
  const [comment] = duplicates;
  expect(new Set(duplicates.map(item => item.id))).toEqual(new Set([comment!.id]));
  expect(comment).toMatchObject({
    text,
    author: { id: visitor.id },
    edited_at: null,
    can_edit: true,
    can_report: false,
  });
  const url = revision(`${placePath(poiId)}/comments`, positionRevision);
  await problem(await send('POST', url, visitor, { text: 'Другой комментарий' }, { key }), 'POST', contract.comments, 409, 'IDEMPOTENCY_KEY_REUSED');
  await problem(await send('POST', url, visitor, { text: 'Т'.repeat(501) }), 'POST', contract.comments, 400, 'INVALID_REQUEST');
  await problem(await send('POST', url, visitor, { text }, { key: false }), 'POST', contract.comments, 400, 'INVALID_REQUEST');

  const guest = await discussion(poiId);
  expect(guest.metrics).toEqual({ likes: 1, comments: 1, liked: false });
  expect(guest.items).toMatchObject([{
    id: comment!.id,
    text,
    can_edit: false,
    can_report: false,
  }]);
  expect((await discussion(poiId, owner)).items).toMatchObject([{ id: comment!.id, can_edit: false, can_report: true }]);
  const unlike = await Promise.all(Array.from({ length: 3 }, () => send('DELETE', like, visitor).then(response => json<Metrics>(response, 200))));
  expect(unlike).toEqual(Array.from({ length: 3 }, () => ({ likes: 0, comments: 1, liked: false })));
});

it('allows author edits and deletion and hides a reported comment through the protected moderation queue', async () => {
  const { poiId, positionRevision } = await publishedPlace('Каменная ступень над рекой', 72.3);
  const first = await createComment(poiId, positionRevision, visitor, 'У ступени скользко');
  const second = await createComment(poiId, positionRevision, owner, 'Проход через сквер');
  const rawComment = commentPath(poiId, first.id);
  const settings = revision(rawComment, positionRevision);
  await problem(await send('PATCH', settings, owner, { text: 'Чужая правка' }), 'PATCH', contract.comment, 404, 'NOT_FOUND');
  await problem(await send('DELETE', settings, owner), 'DELETE', contract.comment, 404, 'NOT_FOUND');
  const text = 'Камень скользкий после дождя';
  expect(await json<Comment>(await send('PATCH', settings, visitor, { text }), 200)).toMatchObject({
    id: first.id,
    text,
    edited_at: expect.any(String),
  });
  expect((await json<Comment>(await send('GET', rawComment), 200)).text).toBe(text);

  const report = revision(`${rawComment}/reports`, positionRevision);
  const reason = { reason: 'Несоответствие фактическому положению' };
  const key = randomUUID();
  const receipts = await Promise.all(Array.from({ length: 3 }, () => send('POST', report, owner, reason, { key })
    .then(response => json<{ report_id: string }>(response, 201))));
  expect(new Set(receipts.map(item => item.report_id)).size).toBe(1);
  const reportId = receipts[0]!.report_id;
  await problem(await send('POST', report, owner, { reason: 'Другая причина' }, { key }), 'POST', contract.report, 409, 'IDEMPOTENCY_KEY_REUSED');
  const queueItem = `${reportQueue}/${reportId}`;
  await problem(await send('GET', queueItem, moderator), 'GET', contract.adminReport, 404, 'NOT_FOUND');
  await problem(await send('POST', `${queueItem}/decision`, owner, { action: 'hide', basis: reason.reason }),
    'POST', contract.adminDecision, 404, 'NOT_FOUND');
  expect(await json<{ items: Report[] }>(await send('GET', `${reportQueue}?status=pending`, operator), 200)).toMatchObject({
    items: expect.arrayContaining([expect.objectContaining({
      id: reportId,
      entry_kind: 'poi',
      entry_id: poiId,
      comment_id: first.id,
    })]),
  });
  expect(await json<Report>(await send('POST', `${queueItem}/decision`, operator, { action: 'hide', basis: reason.reason }), 200)).toMatchObject({
    comment_state: 'hidden',
    decision: { action: 'hide', decided_by: operator.id },
  });
  await problem(await send('GET', rawComment), 'GET', contract.comment, 404, 'NOT_FOUND');
  const after = await discussion(poiId, visitor);
  expect(after.items.map(item => item.id)).toEqual([second.id]);
  expect(after.metrics.comments).toBe(1);
  const removed = await send('DELETE', revision(commentPath(poiId, second.id), positionRevision), owner);
  expect(removed.status).toBe(204);
  expect((await discussion(poiId)).metrics.comments).toBe(0);
});

it('scopes direct links and pagination to the exact place and preserves text for safe rendering', async () => {
  const first = await publishedPlace('Лестница на площади', 73.4);
  const second = await publishedPlace('Арка у тихого переулка', 73.5);
  const markup = 'На табличке написано <north> A & B';
  const created = await createComment(first.poiId, first.positionRevision, visitor, markup);
  await createComment(first.poiId, first.positionRevision, owner, 'Другой комментарий');
  const initial = await discussion(first.poiId, undefined, new URLSearchParams({ limit: '1' }));
  expect(initial.items).toMatchObject([{ text: 'Другой комментарий' }]);
  expect(initial.next_cursor).toEqual(expect.any(String));
  const query = new URLSearchParams({ limit: '1', cursor: initial.next_cursor! });
  expect((await discussion(first.poiId, undefined, query)).items).toMatchObject([{ id: created.id, text: markup }]);
  await problem(await send('GET', `${discussionPath(second.poiId)}?${query}`), 'GET', contract.discussion, 400, 'INVALID_REQUEST');
  await problem(await send('GET', commentPath(second.poiId, created.id)), 'GET', contract.comment, 404, 'NOT_FOUND');
  const wrongComment = revision(commentPath(second.poiId, created.id), second.positionRevision);
  await problem(await send('PATCH', wrongComment, visitor, { text: 'Попытка сменить место' }), 'PATCH', contract.comment, 404, 'NOT_FOUND');
  expect((await discussion(second.poiId)).metrics).toEqual(zeroMetrics);
});

it('uses the same visibility rule for inactive authors in the page, count, and direct link', async () => {
  const { poiId, positionRevision } = await publishedPlace('Каменная площадка у старой лестницы', 74.2);
  const available = await createComment(poiId, positionRevision, visitor, 'Вход открыт со стороны сквера');
  const author = await actor();
  const restricted = await createComment(poiId, positionRevision, author, 'Лестница ведёт к набережной');
  await identityPool.query('UPDATE identity.users SET status = $1 WHERE id = $2', ['blocked', author.id]);

  const visible = await discussion(poiId);
  expect(visible.items.map(item => item.id)).toEqual([available.id]);
  expect(visible.metrics.comments).toBe(1);
  await problem(await send('GET', commentPath(poiId, restricted.id)), 'GET', contract.comment, 404, 'NOT_FOUND');
});

it('hides discussion on withdrawal, restores active history at the same position, and starts fresh after a move', async () => {
  const name = 'Вид с восточной опоры моста';
  const { poiId, position, published, positionRevision } = await publishedPlace(name, 74.6);
  const active = await createComment(poiId, positionRevision, visitor, 'Проход вдоль воды');
  const deleted = await createComment(poiId, positionRevision, visitor, 'Старая подсказка');
  const activePath = commentPath(poiId, active.id);
  const deletedPath = commentPath(poiId, deleted.id);
  expect((await send('DELETE', revision(deletedPath, positionRevision), visitor)).status).toBe(204);
  const like = revision(`${placePath(poiId)}/like`, positionRevision);
  await json(await send('PUT', like, visitor), 200);

  const withdrawn = await json<Publication>(await send('POST', `${publicationPath(poiId)}/withdraw`, owner, {
    workflow_revision_id: published.workflow_revision_id,
  }), 200);
  for (const reader of [undefined, owner, visitor]) {
    await problem(await send('GET', discussionPath(poiId), reader), 'GET', contract.discussion, 404, 'NOT_FOUND');
    await problem(await send('GET', activePath, reader), 'GET', contract.comment, 404, 'NOT_FOUND');
  }
  await problem(await send('PUT', like, visitor), 'PUT', contract.like, 404, 'NOT_FOUND');
  const oldWrite = revision(`${placePath(poiId)}/comments`, positionRevision);
  await problem(await send('POST', oldWrite, visitor, { text: 'Место снято' }), 'POST', contract.comments, 404, 'NOT_FOUND');

  const restored = await approve(await submit(withdrawn));
  const restoredPage = await discussion(poiId, visitor);
  expect(restoredPage).toMatchObject({ position_revision_id: positionRevision, items: [{ id: active.id }], metrics: { likes: 1, comments: 1, liked: true } });
  await problem(await send('GET', deletedPath), 'GET', contract.comment, 404, 'NOT_FOUND');

  const moved = await save(poiId, name, { ...position, lon: position.lon + 0.06 }, restored.workflow_revision_id);
  const pendingMove = await submit(moved);
  await problem(await send('GET', discussionPath(poiId)), 'GET', contract.discussion, 404, 'NOT_FOUND');
  await approve(pendingMove);
  const now = await discussion(poiId, visitor);
  expect(now.position_revision_id).not.toBe(positionRevision);
  expect(now).toMatchObject({ items: [], metrics: zeroMetrics });
  await problem(await send('PUT', like, visitor), 'PUT', contract.like, 404, 'NOT_FOUND');
  await problem(await send('POST', oldWrite, visitor, { text: 'Устаревший черновик' }), 'POST', contract.comments, 404, 'NOT_FOUND');
  await problem(await send('GET', activePath), 'GET', contract.comment, 404, 'NOT_FOUND');
  const newComment = await createComment(poiId, now.position_revision_id, visitor, 'Новое положение');
  const newCommentPath = commentPath(poiId, newComment.id);
  await problem(await send('GET', revision(newCommentPath, positionRevision)), 'GET', contract.comment, 404, 'NOT_FOUND');
  await json(await send('GET', revision(newCommentPath, now.position_revision_id)), 200);
  expect((await discussion(poiId)).metrics).toEqual({ likes: 0, comments: 1, liked: false });
});

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
}

it('serializes an accepted comment with withdrawal and refuses a replay after withdrawal completes', async () => {
  const { poiId, published, positionRevision } = await publishedPlace('Ворота у старого сада', 74.8);
  const accepted = gate();
  const continueWrite = gate();
  const discussions = server.app.get(PoiDiscussions);
  const create = discussions.create.bind(discussions);
  const pause = vi.spyOn(discussions, 'create').mockImplementationOnce(async (...args) => {
    accepted.open();
    await continueWrite.wait;
    return create(...args);
  });
  const text = 'Вход со стороны сада';
  const key = randomUUID();
  const writing = createComment(poiId, positionRevision, visitor, text, key);
  let withdrawal: Promise<Response> | undefined;
  try {
    await Promise.race([accepted.wait, writing.then(() => {
      throw new Error('Expected the comment to await the controlled release');
    })]);
    withdrawal = send('POST', `${publicationPath(poiId)}/withdraw`, owner, { workflow_revision_id: published.workflow_revision_id });
    await expect.poll(async () => {
      const { rows: [lock] } = await geoPool.query<{ waiting: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM pg_locks WHERE relation = 'geo.pois'::regclass
                        AND locktype = 'relation' AND cardinality(pg_blocking_pids(pid)) > 0) AS waiting`,
      );
      return lock?.waiting;
    }, { timeout: 5_000 }).toBe(true);
    continueWrite.open();
    const comment = await writing;
    await json<Publication>(await withdrawal, 200);
    await problem(await send('GET', commentPath(poiId, comment.id)), 'GET', contract.comment, 404, 'NOT_FOUND');
    const url = revision(`${placePath(poiId)}/comments`, positionRevision);
    await problem(await send('POST', url, visitor, { text }, { key }), 'POST', contract.comments, 404, 'NOT_FOUND');
  }
  finally {
    continueWrite.open();
    await Promise.allSettled([writing, withdrawal]);
    pause.mockRestore();
  }
}, 15_000);
