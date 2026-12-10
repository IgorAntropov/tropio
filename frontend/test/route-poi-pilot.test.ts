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
import { useRoutePoiCreation } from '../src/pages/route-editor/model/use-route-poi-creation';
import { useRoutePoiReplacement } from '../src/pages/route-editor/model/use-route-poi-replacement';
import { useRoutePoiSearch } from '../src/pages/route-editor/model/use-route-poi-search';
import type { PoiSearchHit } from '../src/shared/api';

vi.mock('@fsd/shared/api', () => import('../src/shared/api'));
vi.mock('@fsd/features/edit-route', () => import('../src/features/edit-route'));
vi.mock('@fsd/shared/map', () => import('../src/shared/map/viewport'));

const tripId = 'c225241c-c9e8-485b-81dc-fcdce5a94fec';
const categoryId = '88d4c8f1-d8a3-4f5a-b502-fdcec4ef7a36';
const position = { lon: 84.95, lat: 56.456 };
const input = { name: 'Смотровая площадка', description: 'Вид на Томь', category_id: categoryId };
const hit: PoiSearchHit = {
  poi: {
    poi_id: 'faac6bb1-44d1-4667-8fa9-a4cc7f3436fb',
    name: input.name,
    position,
    category_id: categoryId,
    media: [],
  },
  category_label: 'Смотровая площадка',
  in_trip: true,
  distance_m: 12,
};

function creation() {
  const controller = new AbortController();
  const finish = vi.fn();
  const model = useRoutePoiCreation({
    tripId: () => tripId,
    position: () => position,
    signal: () => controller.signal,
    request: send => send('csrf'),
    busy: ref(false),
    issue: ref(''),
    finish,
  });
  return { model, finish };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('retries an uncertain POI creation with the same idempotency key before checking for another duplicate', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ items: [], review_token: 'empty' }))
    .mockRejectedValueOnce(new TypeError('Network interrupted'))
    .mockResolvedValueOnce(Response.json(hit.poi, { status: 201 }));
  vi.stubGlobal('fetch', fetch);
  const { model, finish } = creation();

  await model.submit(input);
  expect(finish).not.toHaveBeenCalled();
  await model.submit(input);

  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/pois/duplicate-check', '/api/v1/pois', '/api/v1/pois',
  ]);
  expect(new Headers(fetch.mock.calls[1]?.[1]?.headers).get('idempotency-key')).toEqual(
    new Headers(fetch.mock.calls[2]?.[1]?.headers).get('idempotency-key'),
  );
  expect(finish).toHaveBeenCalledExactlyOnceWith(hit.poi);
});

it('offers a new choice after a confirmation becomes stale and attaches the original POI', async () => {
  const matches = [{ ...hit, kind: 'likely' }];
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ items: matches, review_token: 'previous' }))
    .mockResolvedValueOnce(Response.json({ code: 'POI_DUPLICATE_CONFIRMATION_REQUIRED' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ items: matches, review_token: 'fresh' }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json(hit.poi));
  vi.stubGlobal('fetch', fetch);
  const { model, finish } = creation();

  await model.submit(input);
  await model.createDistinct('Другой вход');
  expect(finish).not.toHaveBeenCalled();
  expect(model.model.value?.items[0]?.id).toBe(hit.poi.poi_id);
  await model.reuse(hit.poi.poi_id);

  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body)).duplicate_confirmation).toEqual({ review_token: 'previous', reason: 'Другой вход' });
  expect(JSON.parse(String(fetch.mock.calls[3]?.[1]?.body))).toEqual({
    category_id: categoryId,
    name: input.name,
    position,
    review_token: 'fresh',
  });
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/pois/duplicate-check', '/api/v1/pois', '/api/v1/pois/duplicate-check',
    `/api/v1/trips/${tripId}/pois/${hit.poi.poi_id}`, `/api/v1/pois/${hit.poi.poi_id}`,
  ]);
  expect(finish).toHaveBeenCalledExactlyOnceWith(hit.poi);
});

it('asks for a fresh choice on reuse when Geo reports a stale comparison', async () => {
  const matches = [{ ...hit, kind: 'likely' }];
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ items: matches, review_token: 'previous' }))
    .mockResolvedValueOnce(Response.json({ code: 'POI_DUPLICATE_CONFIRMATION_REQUIRED' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ items: matches, review_token: 'fresh' }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json(hit.poi));
  vi.stubGlobal('fetch', fetch);
  const { model, finish } = creation();

  await model.submit(input);
  await model.reuse(hit.poi.poi_id);
  expect(finish).not.toHaveBeenCalled();
  expect(model.model.value?.items[0]?.id).toBe(hit.poi.poi_id);
  await model.reuse(hit.poi.poi_id);

  expect(JSON.parse(String(fetch.mock.calls[3]?.[1]?.body)).review_token).toBe('fresh');
  expect(new Headers(fetch.mock.calls[1]?.[1]?.headers).get('idempotency-key')).not.toBe(
    new Headers(fetch.mock.calls[3]?.[1]?.headers).get('idempotency-key'),
  );
  expect(finish).toHaveBeenCalledExactlyOnceWith(hit.poi);
});

it('removes a duplicate candidate when the author loses access before attaching it', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ items: [{ ...hit, kind: 'likely' }], review_token: 'previous' }))
    .mockResolvedValueOnce(Response.json({ code: 'NOT_FOUND' }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ items: [], review_token: 'fresh' }));
  vi.stubGlobal('fetch', fetch);
  const { model, finish } = creation();

  await model.submit(input);
  await model.reuse(hit.poi.poi_id);

  expect(model.model.value).toBeNull();
  expect(finish).not.toHaveBeenCalled();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/pois/duplicate-check', `/api/v1/trips/${tripId}/pois/${hit.poi.poi_id}`, '/api/v1/pois/duplicate-check',
  ]);
});

it('cancels the older search and uses the opening map bounds until the search area is expanded', async () => {
  vi.useFakeTimers();
  let finishFirst!: (response: Response) => void;
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockImplementationOnce(() => new Promise((resolve) => {
      finishFirst = resolve;
    }))
    .mockResolvedValueOnce(Response.json({ items: [hit] }));
  vi.stubGlobal('fetch', fetch);
  const scope = effectScope();
  const model = scope.run(() => useRoutePoiSearch(() => tripId))!;
  model.open([84, 56, 85, 57]);
  model.change({ query: 'Заброшенная', scope: 'global', wholeMap: false });
  await vi.advanceTimersByTimeAsync(230);
  model.change({ query: 'Смотровая', scope: 'trip', wholeMap: true });
  await vi.advanceTimersByTimeAsync(230);
  finishFirst(Response.json({ items: [] }));
  await vi.advanceTimersByTimeAsync(0);

  const firstSearch = new URL(String(fetch.mock.calls[0]?.[0]), 'http://localhost');
  const latestSearch = new URL(String(fetch.mock.calls[1]?.[0]), 'http://localhost');
  expect(firstSearch.searchParams.get('bbox')).toBe('84,56,85,57');
  expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(latestSearch.searchParams.has('bbox')).toBe(false);
  expect(latestSearch.searchParams.get('scope')).toBe('trip');
  expect(model.model.value?.items[0]?.id).toBe(hit.poi.poi_id);
  scope.stop();
});

it('searches all places around the opening viewport and rechecks POI coordinates on selection', async () => {
  vi.useFakeTimers();
  const place = {
    kind: 'external',
    source: 'osm',
    result_key: 'external-827',
    name: 'Эльбрус',
    category_label: 'Вершина',
    region: 'Кабардино-Балкария',
    position: { lon: 42.439, lat: 43.349 },
  };
  const currentPosition = { lon: 83.8, lat: 56.4 };
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({
      external_status: 'partial',
      items: [
        {
          kind: 'poi',
          poi_id: hit.poi.poi_id,
          name: hit.poi.name,
          category_label: hit.category_label,
          position,
          in_trip: true,
        },
        place,
      ],
    }))
    .mockResolvedValueOnce(Response.json({ poi_id: hit.poi.poi_id, position: currentPosition, in_trip: false }));
  vi.stubGlobal('fetch', fetch);
  const scope = effectScope();
  const model = scope.run(() => useRoutePoiSearch(() => tripId))!;
  model.open([170, 56, -170, 57]);
  expect(model.model.value?.scope).toBe('all');
  model.change({ query: ' Эльбрус ', scope: 'all', wholeMap: false });
  model.submit();
  await vi.advanceTimersByTimeAsync(0);

  const search = new URL(String(fetch.mock.calls[0]?.[0]), 'http://localhost');
  expect(search.pathname).toBe(`/api/v1/trips/${tripId}/place-search`);
  expect(search.searchParams.get('q')).toBe('Эльбрус');
  expect(Math.abs(Number(search.searchParams.get('near')?.split(',')[0]))).toBe(180);
  expect(search.searchParams.get('near')?.split(',')[1]).toBe('56.5');
  expect(model.model.value).toMatchObject({ externalStatus: 'partial', items: [{ id: hit.poi.poi_id }, { id: place.result_key, source: 'osm', locationLabel: place.region }] });
  const { signal } = new AbortController();
  expect(await model.resolveMatch(place.result_key, signal)).toMatchObject({ position: place.position });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await model.resolveMatch(hit.poi.poi_id, signal)).toMatchObject({ position: currentPosition, inTrip: false });
  expect(fetch.mock.calls[1]?.[0]).toBe(`/api/v1/trips/${tripId}/place-search/pois/${hit.poi.poi_id}?scope=all`);
  scope.stop();
});

it('retries an unavailable external source and discards results after the dialog closes', async () => {
  vi.useFakeTimers();
  let finish!: (response: Response) => void;
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ items: [], external_status: 'unavailable' }))
    .mockImplementationOnce(() => new Promise(resolve => finish = resolve));
  vi.stubGlobal('fetch', fetch);
  const scope = effectScope();
  const model = scope.run(() => useRoutePoiSearch(() => tripId))!;
  model.open([84, 56, 85, 57]);
  model.change({ query: 'Смотровая', scope: 'all', wholeMap: false });
  await vi.advanceTimersByTimeAsync(230);
  expect(model.model.value).toMatchObject({ status: 'ready', externalStatus: 'unavailable', items: [] });

  model.retry();
  await vi.advanceTimersByTimeAsync(230);
  expect(fetch).toHaveBeenCalledTimes(2);
  model.close();
  expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  finish(Response.json({ items: [], external_status: 'ready' }));
  await vi.advanceTimersByTimeAsync(0);
  expect(model.model.value).toBeNull();
  scope.stop();
});

it('refreshes a stale replacement preview and uses the same apply and undo keys after lost responses', async () => {
  const alternate = '4c4a7546-81d0-41f0-81d5-d67faaaf495a';
  const operation = {
    operation_id: '0d47975e-cabd-43fc-88e8-0a40fd19e4a6',
    poi_id: alternate,
    replaced_stops: 0,
    routes: [],
  };
  const preview = {
    source: hit,
    target: { ...hit, poi: { ...hit.poi, poi_id: alternate } },
    replaces_marker: true,
    days: [],
  };
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ ...preview, preview_token: 'before' }))
    .mockResolvedValueOnce(Response.json({ code: 'POI_REPLACEMENT_PREVIEW_CHANGED' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...preview, preview_token: 'after' }))
    .mockRejectedValueOnce(new TypeError('Network interrupted'))
    .mockResolvedValueOnce(Response.json(operation))
    .mockRejectedValueOnce(new TypeError('Network interrupted'))
    .mockResolvedValueOnce(Response.json({ ...operation, poi_id: hit.poi.poi_id }));
  vi.stubGlobal('fetch', fetch);
  const finish = vi.fn();
  const { signal } = new AbortController();
  const model = useRoutePoiReplacement({
    tripId: () => tripId,
    routeId: () => null,
    dayLabel: id => id,
    signal: () => signal,
    request: send => send('csrf'),
    finish,
  });

  model.start(hit.poi.poi_id);
  await model.selectTarget(alternate);
  await model.confirm();
  expect(finish).not.toHaveBeenCalled();
  expect(model.model.value?.issue).toContain('новый предпросмотр');
  await model.confirm();
  await model.confirm();
  expect(finish).toHaveBeenCalledExactlyOnceWith(operation, false);
  expect(model.result.value?.canUndo).toBe(true);
  await model.undo();
  await model.undo();
  const idempotencyKey = (index: number) => new Headers(fetch.mock.calls[index]?.[1]?.headers).get('idempotency-key');
  expect(idempotencyKey(3)).toEqual(idempotencyKey(4));
  expect(idempotencyKey(1)).not.toEqual(idempotencyKey(3));
  expect(idempotencyKey(5)).toEqual(idempotencyKey(6));
  expect(model.result.value?.canUndo).toBe(false);
  expect(finish).toHaveBeenLastCalledWith({ ...operation, poi_id: hit.poi.poi_id }, true);
});
