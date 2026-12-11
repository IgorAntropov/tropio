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
import { useTripDraftCopy } from '../src/pages/trip-drafts/model/use-trip-draft-copy';
import type {
  TripDraftCopyAttempt,
  TripDraftCopySource,
} from '../src/pages/trip-drafts/model/use-trip-draft-copy';

vi.mock('@fsd/shared/api', () => import('../src/shared/api'));
vi.mock('@fsd/features/edit-route', () => import('../src/features/edit-route'));
vi.mock('@fsd/features/copy-travel', () => import('../src/features/copy-travel/model/use-draft-copy'));

const source: TripDraftCopySource = {
  viewerId: '4e07971f-fae9-431d-8a3c-3a4b6c23a456',
  tripId: '8e684b50-8460-436d-981a-c6f7a30ce9a0',
  tripRevision: '66808911-fc27-46d4-bb1f-e35f57f940a9',
};
const result = {
  trip_id: 'cfbc24be-85d8-468a-8529-a4082380d5ed',
  omitted_poi_count: 1,
  copied_photo_count: 1,
  omitted_photo_count: 1,
  cover_copied: false,
  cover_omitted: true,
  ferry_day_numbers: [3],
};

function setup() {
  const active = ref<TripDraftCopySource | null>(source);
  const attempts = ref(new Map<string, TripDraftCopyAttempt>());
  const controller = new AbortController();
  const finish = vi.fn();
  const scope = effectScope();
  const model = scope.run(() => useTripDraftCopy({
    source: () => active.value,
    signal: () => controller.signal,
    request: (_viewer, send) => send('csrf'),
    attempts,
    finish,
  }))!;
  return {
    active,
    attempts,
    finish,
    model,
    stop: () => scope.stop(),
  };
}

afterEach(() => vi.unstubAllGlobals());

it('replays the original trip copy and photo option from tab storage', async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError('Response lost'))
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
  active.value = { ...source, tripRevision: '8f53a360-d638-4c94-b3ae-36f0d9ebdfee' };
  model.open();
  model.changePhotos(false);
  await model.confirm();
  const [first, second] = fetch.mock.calls;
  expect(first?.[0]).toBe(`/api/v1/trips/${source.tripId}/copy`);
  expect(first?.[1]?.method).toBe('POST');
  expect(first?.[1]?.body).toBe(JSON.stringify({ trip_revision_id: source.tripRevision, include_photos: true }));
  expect(second?.[1]?.body).toBe(first?.[1]?.body);
  expect(new Headers(second?.[1]?.headers).get('idempotency-key')).toBe(new Headers(first?.[1]?.headers).get('idempotency-key'));
  expect(finish).toHaveBeenCalledExactlyOnceWith(result);
  expect(storage.size).toBe(0);
  stop();
});

it('aborts on source or viewer change and ignores the earlier response', async () => {
  const response = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValueOnce(response.promise);
  vi.stubGlobal('fetch', fetch);
  const { active, attempts, finish, model, stop } = setup();
  model.open();
  const copying = model.confirm();
  active.value = { ...source, viewerId: '96e4557d-954e-479e-aa35-46553a773989' };
  expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  response.resolve(Response.json(result, { status: 201 }));
  await copying;
  expect(model.state.value).toBeNull();
  expect(model.pending.value).toBeUndefined();
  expect(attempts.value.size).toBe(1);
  expect(finish).not.toHaveBeenCalled();
  stop();
});

it('names the blocked day and does not create a trip when a required point is restricted', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'ROUTE_GEOMETRY_RESTRICTED', blocked_day_number: 3 }, { status: 422 }));
  vi.stubGlobal('fetch', fetch);
  const { attempts, finish, model, stop } = setup();
  model.open();
  await model.confirm();
  expect(model.state.value).toMatchObject({ status: 'blocked', issue: expect.stringMatching(/День 3/u) });
  expect(attempts.value.size).toBe(0);
  expect(finish).not.toHaveBeenCalled();
  stop();
});

it('keeps the original command while a completed copy has a restricted dependency', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError('Response lost'))
    .mockResolvedValueOnce(Response.json({ code: 'ROUTE_GEOMETRY_RESTRICTED', blocked_day_number: 3 }, { status: 422 }))
    .mockResolvedValueOnce(Response.json({ code: 'COPY_RESULT_RESTRICTED', blocked_day_number: 3 }, { status: 409 }))
    .mockResolvedValueOnce(Response.json(result, { status: 201 }));
  vi.stubGlobal('fetch', fetch);
  const { attempts, finish, model, stop } = setup();
  model.open();
  model.changePhotos(true);
  await model.confirm();
  const original = model.pending.value;
  await model.confirm();
  expect(model.state.value).toMatchObject({ status: 'retry', issue: expect.stringMatching(/Не удалось проверить результат/u) });
  expect(model.pending.value).toEqual(original);
  await model.confirm();
  expect(model.state.value).toMatchObject({ status: 'retry', includePhotos: true, issue: expect.stringMatching(/Копия уже создана/u) });
  expect(model.pending.value).toEqual(original);
  expect(attempts.value.size).toBe(1);
  expect(finish).not.toHaveBeenCalled();
  await model.confirm();
  expect(fetch.mock.calls.map(([, options]) => new Headers(options?.headers).get('idempotency-key')))
    .toEqual([original?.key, original?.key, original?.key, original?.key]);
  expect(finish).toHaveBeenCalledExactlyOnceWith(result);
  stop();
});
