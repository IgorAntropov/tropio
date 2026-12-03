import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import { feedApi } from '../../../shared/api/feed';
import {
  entryModerationApi,
  moderationApi,
  reviewModerationApi,
} from '../../../shared/api/moderation';

const reportId = '227c3468-c503-4eb8-93d2-136a9576f95a';
const entryId = '549502be-2927-4a52-a1f8-272836a0413a';
const commentId = 'dfa44e21-dd34-4c96-89f4-2b3c50bdd428';
const csrf = 'csrf-token';

afterEach(() => vi.unstubAllGlobals());

it('loads a private moderation queue page with server search and an encoded cursor', async () => {
  const page = { items: [], next_cursor: null, counts: { pending: 0, resolved: 0 } };
  const request = vi.fn().mockResolvedValue(Response.json(page));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  await expect(moderationApi.list({ status: 'pending', q: 'a & b', cursor: 'opaque+=' }, signal)).resolves.toEqual(page);
  expect(request).toHaveBeenCalledWith('/api/v1/admin/feed-comment-reports?status=pending&q=a+%26+b&cursor=opaque%2B%3D', expect.objectContaining({
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  }));
});

it('submits a decision with CSRF and returns an existing server outcome', async () => {
  const saved = { id: reportId, decision: { action: 'reject', basis: 'Решение принято ранее' } };
  const request = vi.fn().mockResolvedValueOnce(Response.json({ csrf_token: csrf })).mockResolvedValueOnce(Response.json(saved));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  await expect(moderationApi.decide(reportId, { action: 'hide', basis: 'Причина скрытия' }, signal)).resolves.toEqual(saved);
  expect(request).toHaveBeenLastCalledWith(`/api/v1/admin/feed-comment-reports/${reportId}/decision`, expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ action: 'hide', basis: 'Причина скрытия' }),
  }));
  expect(request.mock.lastCall?.[1].headers.get('x-csrf-token')).toBe(csrf);
});

it('uses the entry report queue and preserves separate snapshot fields and the server decision', async () => {
  const page = { items: [], next_cursor: null, counts: { pending: 1, resolved: 0 } };
  const detail = {
    id: reportId,
    snapshot: { text: 'Текст на момент жалобы', caption: 'Подпись на момент жалобы' },
    current_text: 'Новый текст',
    photos: [{ id: 'photo', url: '/photo' }],
  };
  const saved = { ...detail, decision: { action: 'reject', basis: 'Решение принято ранее' } };
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json(page))
    .mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(Response.json({ csrf_token: csrf }))
    .mockResolvedValueOnce(Response.json(saved));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;

  await expect(entryModerationApi.list({
    status: 'pending',
    q: 'a & b',
    limit: 10,
    cursor: 'opaque+=',
  }, signal)).resolves.toEqual(page);
  expect(request).toHaveBeenLastCalledWith('/api/v1/admin/feed-entry-reports?status=pending&q=a+%26+b&limit=10&cursor=opaque%2B%3D', expect.objectContaining({ method: 'GET', signal }));
  await expect(entryModerationApi.detail(reportId, signal)).resolves.toEqual(detail);
  expect(request).toHaveBeenLastCalledWith(`/api/v1/admin/feed-entry-reports/${reportId}`, expect.objectContaining({ method: 'GET', signal }));
  await expect(entryModerationApi.decide(reportId, { action: 'hide', basis: 'Причина скрытия' }, signal)).resolves.toEqual(saved);
  expect(request).toHaveBeenLastCalledWith(`/api/v1/admin/feed-entry-reports/${reportId}/decision`, expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ action: 'hide', basis: 'Причина скрытия' }),
  }));
  expect(request.mock.lastCall?.[1].headers.get('x-csrf-token')).toBe(csrf);
});

it('submits a report on a concrete comment with the normal feed session', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ csrf_token: csrf })).mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', request);
  await expect(feedApi.reportComment('trip', entryId, commentId, { reason: 'Личные оскорбления' })).resolves.toBeUndefined();
  expect(request).toHaveBeenLastCalledWith(`/api/v1/feed/entries/trip/${entryId}/comments/${commentId}/reports`, expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ reason: 'Личные оскорбления' }),
  }));
  expect(request.mock.lastCall?.[1].headers.get('x-csrf-token')).toBe(csrf);
});

it('preserves the reported review snapshot and submits the reviewed version with CSRF', async () => {
  const page = { items: [], next_cursor: null, counts: { pending: 1, resolved: 0 } };
  const detail = {
    id: reportId,
    snapshot_text: 'Текст на момент жалобы',
    current_text: 'Текст после правки',
    review_version: 'version-of-reviewed-text',
  };
  const conflict = { code: 'TRIP_REVIEW_STATE_CHANGED' };
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json(page))
    .mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(Response.json({ csrf_token: csrf }))
    .mockResolvedValueOnce(Response.json(conflict, { status: 409 }));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  const decision = { action: 'hide', basis: 'Причина скрытия', review_version: detail.review_version } as const;

  await expect(reviewModerationApi.list({ status: 'pending', q: 'a & b', cursor: 'opaque+=' }, signal)).resolves.toEqual(page);
  expect(request).toHaveBeenLastCalledWith('/api/v1/admin/trip-review-reports?status=pending&q=a+%26+b&cursor=opaque%2B%3D', expect.objectContaining({ method: 'GET', signal }));
  await expect(reviewModerationApi.detail(reportId, signal)).resolves.toEqual(detail);
  expect(request).toHaveBeenLastCalledWith(`/api/v1/admin/trip-review-reports/${reportId}`, expect.objectContaining({ method: 'GET', signal }));
  await expect(reviewModerationApi.decide(reportId, decision, signal)).rejects.toMatchObject({ status: 409, ...conflict });
  expect(request).toHaveBeenLastCalledWith(`/api/v1/admin/trip-review-reports/${reportId}/decision`, expect.objectContaining({
    method: 'POST',
    body: JSON.stringify(decision),
  }));
  expect(request.mock.lastCall?.[1].headers.get('x-csrf-token')).toBe(csrf);
});
