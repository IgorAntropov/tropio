import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import { effectScope } from 'vue';
import { useRouteFileExchange } from '../src/pages/route-editor/model/use-route-file-exchange';

vi.mock('@fsd/shared/api', () => import('../src/shared/api'));
vi.mock('@fsd/features/edit-route', () => import('../src/features/edit-route'));

const dayId = 'c225241c-c9e8-485b-81dc-fcdce5a94fec';
const routeId = '88d4c8f1-d8a3-4f5a-b502-fdcec4ef7a36';
const revision = 'faac6bb1-44d1-4667-8fa9-a4cc7f3436fb';
const line = {
  type: 'LineString',
  coordinates: [[84, 56], [84.1, 56.1], [84.2, 56]],
};
const input = new File([JSON.stringify(line)], 'route.geojson');

function exchange() {
  const controller = new AbortController();
  const bind = vi.fn(async () => ({ routeId, revision: null }));
  const finish = vi.fn();
  const scope = effectScope();
  const model = scope.run(() => useRouteFileExchange({
    signal: () => controller.signal,
    importContext: () => ({
      dayId,
      tripRevision: revision,
      routeId: null,
      revision: null,
    }),
    request: send => send('csrf'),
    bind,
    finish,
  }))!;
  return {
    bind,
    controller,
    finish,
    model,
    scope,
  };
}

afterEach(() => vi.unstubAllGlobals());

it('previews without binding the day and retries the same import command after a lost response', async () => {
  const saved = {
    availability: 'available',
    route_id: routeId,
    route_revision_id: revision,
    points: [{}, {}],
    tracks: [{ status: 'ready', distance_m: 12 }],
  };
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ segments: [{ geometry: line }], ignored: [] }))
    .mockRejectedValueOnce(new TypeError('Network interrupted'))
    .mockResolvedValueOnce(Response.json(saved));
  vi.stubGlobal('fetch', fetch);
  const { bind, finish, model, scope } = exchange();

  await model.select(input);
  expect(bind).not.toHaveBeenCalled();
  expect(model.previewTracks.value[0]?.coordinates).toEqual(line.coordinates);
  await model.confirm();
  expect(finish).not.toHaveBeenCalled();
  await model.confirm();

  expect(bind).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/route-files/preview', `/api/v1/routes/${routeId}/file-import`, `/api/v1/routes/${routeId}/file-import`,
  ]);
  expect(new Headers(fetch.mock.calls[1]?.[1]?.headers).get('idempotency-key')).toEqual(
    new Headers(fetch.mock.calls[2]?.[1]?.headers).get('idempotency-key'),
  );
  expect(fetch.mock.calls[1]?.[1]?.body).toEqual(fetch.mock.calls[2]?.[1]?.body);
  expect(finish).toHaveBeenCalledExactlyOnceWith(saved);
  scope.stop();
});

it('ignores a preview response after the owning day is closed', async () => {
  const reply = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValueOnce(reply.promise);
  vi.stubGlobal('fetch', fetch);
  const { bind, controller, model, scope } = exchange();
  const pending = model.select(input);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());

  controller.abort();
  model.close();
  reply.resolve(Response.json({ segments: [{ geometry: line }], ignored: [] }));
  await pending;

  expect(model.state.value).toBeNull();
  expect(bind).not.toHaveBeenCalled();
  scope.stop();
});
