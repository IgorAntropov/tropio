import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import { poiDuplicatesApi } from '../src/shared/api/poi-duplicates';

const source = 'c29b098e-6618-4100-a7a8-4520173c70f9';
const candidate = 'ffc723e0-027a-4f25-9610-8d48ba459b05';
const reportId = '227c3468-c503-4eb8-93d2-136a9576f95a';
const key = '86352eb7-01e3-4362-bdc6-7d676c45b1aa';

afterEach(() => vi.unstubAllGlobals());

it('submits a report with the current CSRF token and the same key on retry', async () => {
  const receipt = { report_id: reportId };
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ csrf_token: 'csrf' }))
    .mockResolvedValueOnce(Response.json({ code: 'DEPENDENCY_UNAVAILABLE' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ csrf_token: 'csrf' }))
    .mockResolvedValueOnce(Response.json(receipt, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ ...receipt, state: 'pending' }));
  vi.stubGlobal('fetch', request);
  const body = { poi_ids: [source, candidate], reason: 'Одно и то же место' };

  await expect(poiDuplicatesApi.createReport(body, key)).rejects.toMatchObject({ status: 503 });
  await expect(poiDuplicatesApi.createReport(body, key)).resolves.toEqual(receipt);

  const posts = request.mock.calls.filter(([url]) => url === '/api/v1/poi-duplicate-reports');
  expect(posts).toHaveLength(2);
  for (const [, options] of posts) {
    expect(options).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify(body),
    });
    expect(options.headers.get('x-csrf-token')).toBe('csrf');
    expect(options.headers.get('idempotency-key')).toBe(key);
  }
  await expect(poiDuplicatesApi.getReport(reportId)).resolves.toEqual({ ...receipt, state: 'pending' });
  expect(request).toHaveBeenLastCalledWith(`/api/v1/poi-duplicate-reports/${reportId}`, expect.objectContaining({ cache: 'no-store' }));
});

it('keeps queue queries separate from the owner admin API and sends decisions through Geo', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [], next_cursor: null }))
    .mockResolvedValueOnce(Response.json({ case_id: source }))
    .mockResolvedValueOnce(Response.json({ csrf_token: 'csrf' }))
    .mockResolvedValueOnce(Response.json({ case_id: source, decision_id: candidate }, { status: 201 }));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  await poiDuplicatesApi.listCases({ state: 'needs_review', cursor: 'opaque+value', limit: 1 }, signal);
  expect(request).toHaveBeenLastCalledWith('/api/v1/poi-duplicate-cases?state=needs_review&cursor=opaque%2Bvalue&limit=1',
    expect.objectContaining({ method: 'GET', cache: 'no-store', signal }));
  await poiDuplicatesApi.getCase(source, { reports_cursor: 'cursor', reports_limit: 10 }, signal);
  expect(request).toHaveBeenLastCalledWith(`/api/v1/poi-duplicate-cases/${source}?reports_cursor=cursor&reports_limit=10`,
    expect.objectContaining({ method: 'GET', signal }));
  const body = {
    action: 'withdraw' as const,
    case_revision_id: reportId,
    decision_id: candidate,
    reason: 'Проверили координаты',
  };
  await expect(poiDuplicatesApi.decideCase(source, body, key, signal)).resolves.toEqual({ case_id: source, decision_id: candidate });
  expect(request).toHaveBeenLastCalledWith(`/api/v1/poi-duplicate-cases/${source}/decisions`,
    expect.objectContaining({ method: 'POST', body: JSON.stringify(body), signal: expect.any(AbortSignal) }));
  expect(request.mock.lastCall?.[1].headers.get('idempotency-key')).toBe(key);
});
