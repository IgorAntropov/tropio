import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  aiTripApi,
  sessionEvents,
} from '../src/shared/api';
import type { AiTripPreviewRequest } from '../src/shared/api';

afterEach(() => vi.unstubAllGlobals());

const versionId = 'c03cbf18-f670-4ac7-a355-bf6be8097895';
const tripId = '62eeb44f-0627-4e31-8e88-4bc368d2a2bb';
const versionToken = 'payload.signature';

it('sends only the structured constraints and uses both supported interests by default', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ version_id: versionId }));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  const input: AiTripPreviewRequest & { prompt: string } = {
    city: 'Томск',
    days: 3,
    transport_mode: 'foot',
    interests: [],
    prompt: 'Три дня пешком по Томску',
  };
  await expect(aiTripApi.preview(input, { csrf: 'csrf', signal })).resolves.toMatchObject({ version_id: versionId });
  expect(request).toHaveBeenCalledWith('/api/v1/ai/preview', expect.objectContaining({
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    signal,
    body: JSON.stringify({
      city: 'Томск',
      days: 3,
      transport_mode: 'foot',
      interests: ['culture', 'city_walks'],
    }),
  }));
  expect(new Headers(request.mock.calls[0]?.[1]?.headers).get('x-csrf-token')).toBe('csrf');
});

it('preserves the duration scope and bicycle profile across the API boundary', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ version_id: versionId }));
  vi.stubGlobal('fetch', request);
  await aiTripApi.preview({
    city: 'Челябинск',
    origin: { city: 'Томск' },
    days: 4,
    duration_scope: 'trip',
    transport_mode: 'bicycle',
    interests: ['culture'],
  }, { csrf: 'csrf', signal: new AbortController().signal });
  expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
    city: 'Челябинск',
    origin: { city: 'Томск' },
    days: 4,
    duration_scope: 'trip',
    transport_mode: 'bicycle',
    interests: ['culture'],
  });
});

it('submits the original signed token and invalidates the overview after a valid confirmation', async () => {
  const response = { version_id: versionId, trip_id: tripId };
  const request = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(response));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  const changed = vi.fn();
  sessionEvents.addEventListener('overview-changed', changed);
  try {
    const body = { version_token: versionToken, proposed_trip_id: 'different-trip' };
    await expect(aiTripApi.confirm(body, { csrf: 'csrf', signal })).resolves.toEqual(response);
    await expect(aiTripApi.confirm(body, { csrf: 'csrf', signal })).resolves.toEqual(response);
    expect(request.mock.calls.map(([url, options]) => [url, options?.method, options?.body, options?.signal])).toEqual([
      ['/api/v1/ai/preview/confirm', 'POST', JSON.stringify({ version_token: versionToken }), signal],
      ['/api/v1/ai/preview/confirm', 'POST', JSON.stringify({ version_token: versionToken }), signal],
    ]);
    expect(changed).toHaveBeenCalledTimes(2);
  }
  finally {
    sessionEvents.removeEventListener('overview-changed', changed);
  }
});

it('sends place categories and recalculates only the selected day of the shown preview', async () => {
  const request = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ version_id: versionId }));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  const options = { csrf: 'csrf', signal };
  await aiTripApi.preview({
    city: 'Стамбул',
    days: 3,
    transport_mode: 'foot',
    interests: [],
    place_types: ['cafe', 'coffee_shop', 'hotel'],
  }, options);
  const body = {
    version_token: versionToken,
    day: 2,
    place_id: 'osm:n:123',
    prompt: 'Личное сообщение',
  };
  await aiTripApi.recalculate(body, options);
  expect(request.mock.calls.map(([url, parameters]) => [
    url, parameters?.method, parameters?.body, parameters?.signal, new Headers(parameters?.headers).get('x-csrf-token'),
  ])).toEqual([
    ['/api/v1/ai/preview', 'POST', JSON.stringify({
      city: 'Стамбул',
      days: 3,
      transport_mode: 'foot',
      interests: ['culture', 'city_walks'],
      place_types: ['cafe', 'coffee_shop', 'hotel'],
    }), signal, 'csrf'],
    ['/api/v1/ai/preview/recalculate', 'POST', JSON.stringify({
      version_token: versionToken,
      day: 2,
      place_id: 'osm:n:123',
    }), signal, 'csrf'],
  ]);
});

it('reads details for the signed preview by day or for a specific map point', async () => {
  const place = { id: tripId, overture_match: { release: '2026-11-18.0' } };
  const request = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ places: [place] }));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  const body = { version_token: versionToken, day: 2, position: { lat: 55, lon: 85 } };

  await expect(aiTripApi.readPlaces(body, { csrf: 'csrf', signal })).resolves.toEqual({ places: [place] });
  expect(request).toHaveBeenNthCalledWith(1, '/api/v1/ai/preview/places', expect.objectContaining({
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    signal,
    body: JSON.stringify({ version_token: versionToken, day: 2 }),
  }));
  expect(new Headers(request.mock.calls[0]?.[1]?.headers).get('x-csrf-token')).toBe('csrf');

  await expect(aiTripApi.readPlaces({ version_token: versionToken }, { csrf: 'csrf', signal })).resolves.toEqual({ places: [place] });
  expect(request).toHaveBeenNthCalledWith(2, '/api/v1/ai/preview/places', expect.objectContaining({
    body: JSON.stringify({ version_token: versionToken }),
  }));
  await expect(aiTripApi.readPlaces({ version_token: versionToken, place_id: tripId }, { csrf: 'csrf', signal })).resolves.toEqual({ places: [place] });
  expect(request).toHaveBeenNthCalledWith(3, '/api/v1/ai/preview/places', expect.objectContaining({
    body: JSON.stringify({ version_token: versionToken, place_id: tripId }),
  }));
});

it('sends the destination qualifier and exposes typed ambiguity options', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    code: 'AI_DESTINATION_AMBIGUOUS',
    destination_options: ['Париж, Франция', 'Париж, Техас, США', 0, 'Париж, Франция'],
  }, { status: 422 }));
  vi.stubGlobal('fetch', request);
  await expect(aiTripApi.preview({
    city: 'Париж',
    country: 'Техас, США',
    days: 3,
    transport_mode: 'foot',
    interests: ['culture'],
  }, { csrf: 'csrf' })).rejects.toMatchObject({
    status: 422,
    code: 'AI_DESTINATION_AMBIGUOUS',
    destinationOptions: ['Париж, Франция', 'Париж, Техас, США'],
  });
  expect(JSON.parse(request.mock.calls[0]?.[1]?.body as string)).toEqual({
    city: 'Париж',
    country: 'Техас, США',
    days: 3,
    transport_mode: 'foot',
    interests: ['culture'],
  });
});

it('preserves stale-version errors and rejects malformed success without invalidating the overview', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'AI_PREVIEW_STALE' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ version_id: versionId, trip_id: '../feed' }));
  vi.stubGlobal('fetch', request);
  const changed = vi.fn();
  sessionEvents.addEventListener('overview-changed', changed);
  try {
    const body = { version_token: versionToken };
    const options = { csrf: 'csrf' };
    await expect(aiTripApi.confirm(body, options)).rejects.toMatchObject({ status: 409, code: 'AI_PREVIEW_STALE' });
    await expect(aiTripApi.confirm(body, options)).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
    expect(changed).not.toHaveBeenCalled();
  }
  finally {
    sessionEvents.removeEventListener('overview-changed', changed);
  }
});
