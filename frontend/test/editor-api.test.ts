import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  editorApi,
  sessionEvents,
} from '../src/shared/api';

afterEach(() => vi.unstubAllGlobals());

const uuid = '6933c278-1263-4f4e-a23e-d49572b0bc4d';
const requestId = 'df00de05-beed-4b42-99ec-8ed22349e49f';

it('encodes the request and surfaces a conflict without losing its revision or request ID', async () => {
  const response = Response.json({ status: 409, code: 'ROUTE_REVISION_CONFLICT', current_route_revision_id: uuid }, {
    status: 409,
    headers: { 'x-request-id': requestId },
  });
  const request = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  const snapshot = { route_revision_id: null, points: [], tracks: [] };

  await expect(editorApi.replaceRoute(uuid, snapshot, { csrf: 'csrf', key: uuid, signal })).rejects.toMatchObject({
    status: 409,
    code: 'ROUTE_REVISION_CONFLICT',
    requestId,
    currentRouteRevisionId: uuid,
  });
  expect(request).toHaveBeenCalledWith(`/api/v1/routes/${uuid}`, expect.objectContaining({
    body: JSON.stringify(snapshot),
    method: 'PUT',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  }));
  expect(new Headers(request.mock.calls[0]?.[1]?.headers).get('idempotency-key')).toBe(uuid);
  expect(new Headers(request.mock.calls[0]?.[1]?.headers).get('x-csrf-token')).toBe('csrf');
});

it('preserves network failures and sends the POI bounding box as one form parameter', async () => {
  const network = new TypeError('Network is unavailable');
  const request = vi.fn<typeof fetch>().mockRejectedValue(network);
  vi.stubGlobal('fetch', request);
  await expect(editorApi.listPois({ scope: 'trip', trip_id: uuid, bbox: [84, 56, 85, 57] })).rejects.toBe(network);
  const url = new URL(String(request.mock.calls[0]?.[0]), 'http://localhost');
  expect(url.pathname).toBe('/api/v1/pois');
  expect([...url.searchParams]).toEqual([['scope', 'trip'], ['trip_id', uuid], ['bbox', '84,56,85,57']]);
});

it('sends an idempotent merge command and requires confirmation of a new revision', async () => {
  const revision = 'be1a6a4f-d03d-46aa-8d2f-936edca0bdd2';
  const track = '0a8f9ce0-caa4-4420-9214-48ef42b38122';
  const body = {
    route_revision_id: revision,
    point_id: 'fc114eec-c832-4be6-80fa-ea8535cbc41b',
    build_mode: 'automatic' as const,
    transport_mode: 'bicycle' as const,
    media_ids: [requestId],
  };
  const command = { csrf: 'csrf', key: uuid };
  const request = vi.fn<typeof fetch>();
  const result = { route_id: uuid, route_revision_id: requestId, track_id: track };
  request.mockResolvedValueOnce(Response.json({ ...result, route_revision_id: revision }))
    .mockResolvedValueOnce(Response.json(result));
  vi.stubGlobal('fetch', request);

  await expect(editorApi.mergeTracks(uuid, body, command)).rejects.toMatchObject({
    status: 503,
    code: 'DEPENDENCY_UNAVAILABLE',
  });
  await expect(editorApi.mergeTracks(uuid, body, command)).resolves.toEqual(result);
  expect(request).toHaveBeenLastCalledWith(`/api/v1/routes/${uuid}/merge`, expect.objectContaining({
    body: JSON.stringify(body),
    method: 'POST',
  }));
  expect(new Headers(request.mock.calls[1]?.[1]?.headers).get('idempotency-key')).toBe(uuid);
});

it('confirms the exact saved difficulty and manual surface', async () => {
  const body = {
    route_revision_id: uuid,
    target: { kind: 'track', id: '0a8f9ce0-caa4-4420-9214-48ef42b38122' },
    changes: { difficulty: 'easy', surface_override: null },
  } as const;
  const confirmation = { route_id: uuid, ...body, route_revision_id: requestId };
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ ...confirmation, changes: { ...body.changes, difficulty: 'medium' } }))
    .mockResolvedValueOnce(Response.json({ ...confirmation, changes: { ...body.changes, surface_override: 'gravel' } }))
    .mockResolvedValueOnce(Response.json(confirmation));
  vi.stubGlobal('fetch', request);
  const save = () => editorApi.updateRouteObjectText(uuid, body, { csrf: 'csrf', key: uuid });

  await expect(save()).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
  await expect(save()).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
  await expect(save()).resolves.toEqual(confirmation);
});

it('invalidates the overview only for confirmed changes to its trip counts', async () => {
  const changed = vi.fn();
  sessionEvents.addEventListener('overview-changed', changed);
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  const command = { csrf: 'csrf', key: uuid };
  try {
    request.mockResolvedValueOnce(Response.json({}, { status: 409 }));
    await expect(editorApi.createTrip({ title: 'Тропа' }, command)).rejects.toMatchObject({ status: 409 });
    request.mockResolvedValueOnce(Response.json({ status: 'pending' }));
    await editorApi.requestTripParticipation(uuid, 'request', command);
    request.mockResolvedValueOnce(Response.json({ status: 'pending' }));
    await editorApi.getPublicationOperation(uuid, uuid);
    request.mockResolvedValueOnce(Response.json({ saved: true }));
    await editorApi.setTripFavorite(uuid, true, command);
    expect(changed).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(Response.json({ trip_id: uuid }, { status: 201 }));
    await editorApi.createTrip({ title: 'Тропа' }, command);
    request.mockResolvedValueOnce(Response.json({ status: 'joined' }));
    await editorApi.requestTripParticipation(uuid, 'open', command);
    request.mockResolvedValueOnce(Response.json({ status: 'succeeded' }));
    await editorApi.getPublicationOperation(uuid, uuid);
    expect(changed).toHaveBeenCalledTimes(3);
  }
  finally {
    sessionEvents.removeEventListener('overview-changed', changed);
  }
});

it('invalidates cartography for a saved connected route with ready positive-length tracks', async () => {
  const changed = vi.fn();
  sessionEvents.addEventListener('overview-changed', changed);
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  const command = { csrf: 'csrf', key: uuid };
  const body = { route_revision_id: null, points: [], tracks: [] };
  try {
    for (const track of [
      { status: 'needs_rebuild', distance_m: 30 },
      { status: 'ready', distance_m: 0 },
      { status: 'ready', distance_m: 30 },
    ]) {
      request.mockResolvedValueOnce(Response.json({ points: [{}, {}], tracks: [track] }));
      await editorApi.replaceRoute(uuid, body, command);
      expect(changed).toHaveBeenCalledTimes(track.status === 'ready' && track.distance_m > 0 ? 1 : 0);
    }
    request.mockResolvedValueOnce(Response.json({
      availability: 'available',
      route_id: uuid,
      route_revision_id: requestId,
      points: [],
      tracks: [],
    }));
    await editorApi.replaceRoute(uuid, { ...body, route_revision_id: uuid }, command);
    expect(changed).toHaveBeenCalledTimes(2);
  }
  finally {
    sessionEvents.removeEventListener('overview-changed', changed);
  }
});
