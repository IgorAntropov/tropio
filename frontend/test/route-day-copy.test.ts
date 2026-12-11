import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  ref,
} from 'vue';
import { useRouteDayCopy } from '../src/pages/route-editor/model/use-route-day-copy';
import type {
  RouteDayCopyAttempt,
  RouteDayCopySource,
} from '../src/pages/route-editor/model/use-route-day-copy';

vi.mock('@fsd/shared/api', () => import('../src/shared/api'));
vi.mock('@fsd/features/edit-route', () => import('../src/features/edit-route'));
vi.mock('@fsd/features/copy-travel', () => import('../src/features/copy-travel/model/use-draft-copy'));

const source: RouteDayCopySource = {
  viewerId: '4e07971f-fae9-431d-8a3c-3a4b6c23a456',
  dayId: '737cd07b-15fd-4585-a9e1-bc697d880bfe',
  routeId: '8e684b50-8460-436d-981a-c6f7a30ce9a0',
  tripRevision: '66808911-fc27-46d4-bb1f-e35f57f940a9',
  routeRevision: 'c62bbdfd-10cc-4bc6-8aa6-610b5b910e63',
};
const result = {
  trip_id: 'cfbc24be-85d8-468a-8529-a4082380d5ed',
  day_id: 'ba311744-543e-418d-96a1-9cbae466fed0',
  route_id: 'd0d3393d-9601-4c0a-b4ee-adf96028288f',
  route_revision_id: '96e4557d-954e-479e-aa35-46553a773989',
  omitted_poi_count: 0,
  copied_photo_count: 1,
  omitted_photo_count: 1,
};

function setup() {
  const active = ref<RouteDayCopySource | null>(source);
  const attempts = ref(new Map<string, RouteDayCopyAttempt>());
  const controller = new AbortController();
  const finish = vi.fn();
  const scope = effectScope();
  const model = scope.run(() => useRouteDayCopy({
    source: () => active.value,
    signal: () => controller.signal,
    request: send => send('csrf'),
    attempts,
    finish,
  }))!;
  return {
    active,
    attempts,
    controller,
    finish,
    model,
    stop: () => scope.stop(),
  };
}

afterEach(() => vi.unstubAllGlobals());

it('retries the same copy command with no readable source geometry and locks the photo option', async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError('Network interrupted'))
    .mockResolvedValueOnce(Response.json(result, { status: 201 }));
  vi.stubGlobal('fetch', fetch);
  const { active, attempts, finish, model, stop } = setup();
  model.open();
  expect(model.state.value).toMatchObject({ status: 'ready', includePhotos: false });
  model.changePhotos(true);
  await model.confirm();
  expect(model.state.value).toMatchObject({ status: 'retry', includePhotos: true });

  model.close();
  attempts.value.clear();
  active.value = { ...source, dayId: result.day_id, routeRevision: null };
  expect(model.canOpen.value).toBe(false);
  active.value = { ...source, routeRevision: null };
  expect(model.canOpen.value).toBe(true);
  model.open();
  model.changePhotos(false);
  await model.confirm();

  const [first, second] = fetch.mock.calls;
  expect(first?.[0]).toBe(`/api/v1/routes/${source.routeId}/copy`);
  expect(first?.[1]?.method).toBe('POST');
  expect(first?.[1]?.body).toBe(JSON.stringify({
    trip_revision_id: source.tripRevision,
    route_revision_id: source.routeRevision,
    include_photos: true,
  }));
  expect(second).toBeDefined();
  expect(second?.[1]?.body).toBe(first?.[1]?.body);
  expect(new Headers(second?.[1]?.headers).get('idempotency-key')).toBe(new Headers(first?.[1]?.headers).get('idempotency-key'));
  expect(finish).toHaveBeenCalledExactlyOnceWith(result);
  expect(attempts.value.size).toBe(0);
  expect(storage.size).toBe(0);
  expect(model.canOpen.value).toBe(false);
  stop();
});

it('ignores a late reply after leaving the source day and retains the attempt', async () => {
  const response = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValueOnce(response.promise);
  vi.stubGlobal('fetch', fetch);
  const { active, attempts, controller, finish, model, stop } = setup();
  model.open();
  const copying = model.confirm();
  expect(fetch).toHaveBeenCalledOnce();
  active.value = { ...source, dayId: result.day_id, routeId: result.route_id };
  controller.abort();
  response.resolve(Response.json(result, { status: 201 }));
  await copying;
  expect(model.state.value).toBeNull();
  expect(finish).not.toHaveBeenCalled();
  expect([...attempts.value.values()][0]?.body.include_photos).toBe(false);
  stop();
});

it('asks for a fresh source after a revision conflict and clears the resolved attempt', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'ROUTE_REVISION_CONFLICT' }, { status: 409 }));
  vi.stubGlobal('fetch', fetch);
  const { attempts, finish, model, stop } = setup();
  model.open();
  await model.confirm();
  await model.confirm();
  expect(fetch).toHaveBeenCalledOnce();
  expect(model.state.value?.status).toBe('conflict');
  expect(finish).not.toHaveBeenCalled();
  expect(attempts.value.size).toBe(0);
  stop();
});

it('checks the source revision again before creating a first copy', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);
  const { active, attempts, model, stop } = setup();
  model.open();
  active.value = { ...source, routeRevision: result.route_revision_id };
  await model.confirm();
  expect(fetch).not.toHaveBeenCalled();
  expect(model.state.value?.status).toBe('conflict');
  expect(attempts.value.size).toBe(0);
  stop();
});

it('clears the attempt after a confirmed missing copy and allows a deliberate new command', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError('Response lost'))
    .mockResolvedValueOnce(Response.json({ code: 'NOT_FOUND' }, { status: 404 }))
    .mockResolvedValueOnce(Response.json(result, { status: 201 }));
  vi.stubGlobal('fetch', fetch);
  const { attempts, finish, model, stop } = setup();
  model.open();
  model.changePhotos(true);
  await model.confirm();
  await model.confirm();
  expect(model.state.value).toMatchObject({ status: 'blocked', issue: expect.stringContaining('Копия больше недоступна') });
  expect(attempts.value.size).toBe(0);
  expect(finish).not.toHaveBeenCalled();

  model.close();
  model.open();
  expect(model.state.value).toMatchObject({ status: 'ready', includePhotos: false });
  await model.confirm();
  const [first, retry, fresh] = fetch.mock.calls.map(([, request]) => new Headers(request?.headers).get('idempotency-key'));
  expect(retry).toBe(first);
  expect(fresh).not.toBe(first);
  expect(finish).toHaveBeenCalledExactlyOnceWith(result);
  stop();
});

it.each([
  [401, 'SESSION_REQUIRED'],
  [403, 'CSRF_REJECTED'],
  [429, 'RATE_LIMITED'],
  [503, 'DEPENDENCY_UNAVAILABLE'],
])('keeps the previous copy attempt after HTTP %s before the result is known', async (status, code) => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError('Response lost'))
    .mockResolvedValueOnce(Response.json({ code }, { status }))
    .mockResolvedValueOnce(Response.json(result, { status: 201 }));
  vi.stubGlobal('fetch', fetch);
  const { attempts, finish, model, stop } = setup();
  model.open();
  await model.confirm();
  await model.confirm();
  expect(attempts.value.size).toBe(1);
  expect(finish).not.toHaveBeenCalled();

  model.close();
  model.open();
  expect(model.state.value?.status).toBe('retry');
  await model.confirm();
  const keys = fetch.mock.calls.map(([, request]) => new Headers(request?.headers).get('idempotency-key'));
  expect(new Set(keys).size).toBe(1);
  expect(keys.length).toBe(3);
  expect(finish).toHaveBeenCalledExactlyOnceWith(result);
  stop();
});
