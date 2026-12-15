import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  offlineTripId,
  offlineTripMaxBytes,
} from '../shared/offline-trip';
import {
  downloadOfflineTrip,
  offlineTripResource,
  readOfflineTrip,
  readOfflineTripMetadata,
  waitForOfflineWorker,
} from '../src/features/save-offline-trip/model/offline-trip-cache';

const script = readFileSync(new URL('../public/navigation-worker.js', import.meta.url), 'utf8');
const scope = 'https://travel.test/tropio/';
const offlineTripPath = 'offline/trips/' + offlineTripId;
const publication = 'dfae1b00-036c-4640-bc6b-6a38c996ed63';
const metadataIntegrity = 'a'.repeat(64);

afterEach(() => vi.unstubAllGlobals());

it('waits for the activated worker of the current build and exact scope before enabling an offline package', async () => {
  const configuration = { scope: 'https://travel.test/', active: { scriptURL: scope + 'navigation-worker.js?build=previous', state: 'activated' } };
  const getRegistration = vi.fn().mockImplementation(async () => configuration);
  const container = Object.assign(new EventTarget(), { getRegistration });
  vi.stubGlobal('navigator', { serviceWorker: container });
  vi.stubGlobal('window', { location: { origin: 'https://travel.test' } });
  const resource = offlineTripResource('/tropio/', offlineTripId, offlineTripMaxBytes);
  let ready = false;
  const started = waitForOfflineWorker(resource, 'current build', new AbortController().signal).then(() => {
    ready = true;
  });

  await vi.waitFor(() => expect(getRegistration).toHaveBeenCalledWith('/tropio/' + offlineTripPath));
  expect(ready).toBe(false);
  configuration.active.scriptURL = scope + 'navigation-worker.js?build=current%20build';
  container.dispatchEvent(new Event('controllerchange'));
  await vi.waitFor(() => expect(getRegistration.mock.calls.length).toBeGreaterThan(1));
  expect(ready).toBe(false);
  configuration.scope = scope;
  configuration.active.state = 'activating';
  container.dispatchEvent(new Event('controllerchange'));
  await vi.waitFor(() => expect(getRegistration.mock.calls.length).toBeGreaterThan(2));
  expect(ready).toBe(false);
  configuration.active.state = 'activated';
  container.dispatchEvent(new Event('controllerchange'));
  await started;
  expect(ready).toBe(true);
});

async function packageResponse(body: string, publicationId = publication, checksum?: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  return new Response(body, {
    headers: {
      'content-length': String(new TextEncoder().encode(body).byteLength),
      'content-type': 'text/html; charset=utf-8',
      'x-tropio-offline-publication': publicationId,
      'x-tropio-offline-sha256': checksum ?? Buffer.from(digest).toString('hex'),
    },
  });
}

it('reads the current package size and integrity using HEAD without opening its body or a cache', async () => {
  const response = new Response(null, { headers: {
    'x-tropio-offline-publication': publication,
    'x-tropio-offline-bytes': '1202239',
    'x-tropio-offline-sha256': metadataIntegrity,
  } });
  const network = vi.fn().mockResolvedValue(response);
  const open = vi.fn();
  vi.stubGlobal('fetch', network);
  vi.stubGlobal('caches', { open });
  const signal = new AbortController().signal;
  const resource = offlineTripResource('/tropio/', offlineTripId, offlineTripMaxBytes);

  expect(await readOfflineTripMetadata(resource, publication, signal)).toEqual({ bytes: 1202239, integrity: metadataIntegrity, formatVersion: 1 });
  expect(network).toHaveBeenCalledExactlyOnceWith('/tropio/' + offlineTripPath + '?publication_id=' + publication, {
    cache: 'no-store',
    credentials: 'omit',
    method: 'HEAD',
    redirect: 'error',
    signal,
  });
  expect(response.bodyUsed).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

it('does not report zero, invalid metadata or a size from an older version as the current package size', async () => {
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  const signal = new AbortController().signal;
  const resource = offlineTripResource('/tropio/', offlineTripId, offlineTripMaxBytes);

  for (const bytes of ['', '0', '-1', '1.2', 'NaN']) {
    network.mockResolvedValueOnce(new Response(null, { headers: {
      'x-tropio-offline-publication': publication,
      'x-tropio-offline-bytes': bytes,
      'x-tropio-offline-sha256': metadataIntegrity,
    } }));
    await expect(readOfflineTripMetadata(resource, publication, signal)).rejects.toThrow();
  }
  network.mockResolvedValueOnce(new Response(null, { headers: {
    'x-tropio-offline-publication': '1f04d997-ee70-465e-aacc-43125639f30f',
    'x-tropio-offline-bytes': '1202239',
    'x-tropio-offline-sha256': metadataIntegrity,
  } }));
  await expect(readOfflineTripMetadata(resource, publication, signal)).rejects.toMatchObject({ status: 409 });
  network.mockResolvedValueOnce(new Response(null, { headers: {
    'x-tropio-offline-publication': publication,
    'x-tropio-offline-bytes': '1202239',
    'x-tropio-offline-sha256': 'not-a-sha256',
  } }));
  await expect(readOfflineTripMetadata(resource, publication, signal)).rejects.toThrow();
});

it('discards package metadata when the publication changes before the HEAD request finishes', async () => {
  const reply = Promise.withResolvers<Response>();
  const network = vi.fn().mockReturnValue(reply.promise);
  vi.stubGlobal('fetch', network);
  const resource = offlineTripResource('/tropio/', offlineTripId, offlineTripMaxBytes);
  const controller = new AbortController();
  const earlier = readOfflineTripMetadata(resource, publication, controller.signal);

  controller.abort();
  reply.resolve(new Response(null, { headers: {
    'x-tropio-offline-publication': publication,
    'x-tropio-offline-bytes': '1202239',
    'x-tropio-offline-sha256': metadataIntegrity,
  } }));

  await expect(earlier).rejects.toMatchObject({ name: 'AbortError' });
});

it('pins the download to the measured integrity and leaves the saved package alone on a mismatch', async () => {
  const network = vi.fn();
  const open = vi.fn();
  vi.stubGlobal('fetch', network);
  vi.stubGlobal('caches', { open });
  const resource = offlineTripResource('/tropio/', offlineTripId, offlineTripMaxBytes);
  const signal = new AbortController().signal;

  network.mockResolvedValueOnce(new Response(null, { status: 412 }));
  await expect(downloadOfflineTrip(resource, publication, signal, vi.fn(), metadataIntegrity)).rejects.toMatchObject({ status: 412 });
  expect(network).toHaveBeenCalledExactlyOnceWith('/tropio/' + offlineTripPath + '?publication_id=' + publication, {
    cache: 'no-store',
    credentials: 'omit',
    headers: { 'If-Match': '"' + metadataIntegrity + '"' },
    redirect: 'error',
    signal,
  });

  network.mockResolvedValueOnce(await packageResponse('changed package'));
  await expect(downloadOfflineTrip(resource, publication, signal, vi.fn(), metadataIntegrity)).rejects.toMatchObject({ status: 412 });
  expect(open).not.toHaveBeenCalled();
});

it('serializes two updates of the same trip from the first request until the cache write finishes', async () => {
  const older = Promise.withResolvers<Response>();
  const olderWrite = Promise.withResolvers<undefined>();
  const nextPublication = '1f04d997-ee70-465e-aacc-43125639f30f';
  const olderResponse = await packageResponse('old package');
  const network = vi.fn().mockReturnValueOnce(older.promise).mockResolvedValueOnce(await packageResponse('new package', nextPublication));
  const put = vi.fn().mockReturnValueOnce(olderWrite.promise);
  const open = vi.fn().mockResolvedValue({ put });
  let pending = Promise.resolve();
  const lock = vi.fn((_name: string, options: LockOptions, download: () => Promise<unknown>) => {
    const next = pending.then(() => {
      options.signal?.throwIfAborted();
      return download();
    });
    pending = next.then(() => {}, () => {});
    return next;
  });
  vi.stubGlobal('navigator', { locks: { request: lock } });
  vi.stubGlobal('fetch', network);
  vi.stubGlobal('caches', { open });
  const signal = new AbortController().signal;
  const resource = offlineTripResource('/tropio/', offlineTripId, offlineTripMaxBytes);

  const first = downloadOfflineTrip(resource, publication, signal, vi.fn());
  const second = downloadOfflineTrip(resource, nextPublication, signal, vi.fn());
  try {
    await Promise.resolve();
    expect(lock).toHaveBeenCalledTimes(2);
    expect(lock.mock.calls.map(([name]) => name)).toEqual(Array(2).fill('trulala-offline-trip:/tropio/' + offlineTripPath));
    expect(network).toHaveBeenCalledTimes(1);
    older.resolve(olderResponse);
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(network).toHaveBeenCalledTimes(1);
    olderWrite.resolve(undefined);
    await Promise.all([first, second]);
    expect(put.mock.calls.map(([_href, entry]) => entry.headers.get('x-tropio-offline-publication'))).toEqual([publication, nextPublication]);
  }
  finally {
    older.resolve(olderResponse);
    olderWrite.resolve(undefined);
    await Promise.allSettled([first, second]);
  }
});

it('stores a verified explicit package under the app-scoped offline navigation URL without forwarding credentials', async () => {
  const body = '<h1>Сохранённая поездка у Томи</h1>';
  const network = vi.fn().mockResolvedValue(await packageResponse(body));
  const put = vi.fn();
  const open = vi.fn().mockResolvedValue({ put });
  const signal = new AbortController().signal;
  const progress = vi.fn();
  vi.stubGlobal('fetch', network);
  vi.stubGlobal('caches', { open });
  const resource = offlineTripResource('/tropio/', offlineTripId, offlineTripMaxBytes);

  const saved = await downloadOfflineTrip(resource, publication, signal, progress);

  expect(network).toHaveBeenCalledExactlyOnceWith('/tropio/' + offlineTripPath + '?publication_id=' + publication, {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal,
  });
  expect(open).toHaveBeenCalledExactlyOnceWith('trulala-offline-trips:%2Ftropio%2F');
  expect(put.mock.calls[0]?.[0]).toBe('/tropio/' + offlineTripPath);
  expect(await put.mock.calls[0]?.[1].text()).toBe(body);
  expect(put.mock.calls[0]?.[1].headers.get('x-tropio-offline-sha256')).toHaveLength(64);
  expect(saved).toMatchObject({ publicationId: publication, bytes: new TextEncoder().encode(body).byteLength });
  expect(progress).toHaveBeenCalled();
});

it('upgrades a legacy package in the same publication after measuring and verifying the new format', async () => {
  const legacy = await packageResponse('old package');
  legacy.headers.set('x-tropio-offline-bytes', '11');
  legacy.headers.set('x-tropio-offline-saved-at', '2026-11-27T00:00:00Z');
  const replacement = await packageResponse('navigation package');
  replacement.headers.set('x-tropio-offline-bytes', '18');
  replacement.headers.set('x-tropio-offline-format', '2');

  let cached = legacy;
  const put = vi.fn((_href: string, entry: Response) => {
    cached = entry;
  });
  const signal = new AbortController().signal;
  const resource = offlineTripResource('/tropio/', offlineTripId, offlineTripMaxBytes);
  vi.stubGlobal('caches', { match: async () => cached.clone(), open: async () => ({ put }) });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { headers: replacement.headers }))
    .mockResolvedValueOnce(await packageResponse('mismatched content'))
    .mockResolvedValueOnce(replacement));

  expect(await readOfflineTrip(resource)).toMatchObject({ publicationId: publication, formatVersion: 1 });
  const next = await readOfflineTripMetadata(resource, publication, signal);
  expect(next).toMatchObject({ formatVersion: 2 });
  await expect(downloadOfflineTrip(resource, publication, signal, vi.fn(), next.integrity)).rejects.toMatchObject({ status: 412 });
  expect(await cached.clone().text()).toBe('old package');
  expect(put).not.toHaveBeenCalled();
  await expect(downloadOfflineTrip(resource, publication, signal, vi.fn(), next.integrity)).resolves.toMatchObject({ formatVersion: 2 });
  expect(await readOfflineTrip(resource)).toMatchObject({ publicationId: publication, formatVersion: 2 });
  expect(await cached.clone().text()).toBe('navigation package');
});

it('leaves an existing package in place if the update is damaged, stale or aborted', async () => {
  const network = vi.fn();
  const open = vi.fn();
  vi.stubGlobal('fetch', network);
  vi.stubGlobal('caches', { open });
  const resource = offlineTripResource('/tropio/', offlineTripId, offlineTripMaxBytes);
  const valid = await packageResponse('new package');

  network.mockResolvedValueOnce(await packageResponse('wrong checksum', publication, '1'.repeat(64)));
  await expect(downloadOfflineTrip(resource, publication, new AbortController().signal, vi.fn())).rejects.toThrow();
  network.mockResolvedValueOnce(await packageResponse('older publication', '1f04d997-ee70-465e-aacc-43125639f30f'));
  await expect(downloadOfflineTrip(resource, publication, new AbortController().signal, vi.fn())).rejects.toThrow();
  const cancelled = new AbortController();
  network.mockResolvedValueOnce(valid);
  await expect(downloadOfflineTrip(resource, publication, cancelled.signal, () => cancelled.abort())).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
});

it('preserves the previous package when the server rejects the request or the body is too large', async () => {
  const network = vi.fn();
  const open = vi.fn();
  vi.stubGlobal('fetch', network);
  vi.stubGlobal('caches', { open });
  const resource = offlineTripResource('/tropio/', offlineTripId, offlineTripMaxBytes);
  const signal = new AbortController().signal;

  for (const status of [404, 409, 413, 422]) {
    network.mockResolvedValueOnce(new Response('', { status }));
    await expect(downloadOfflineTrip(resource, publication, signal, vi.fn())).rejects.toMatchObject({ status });
  }

  const declared = await packageResponse('package');
  declared.headers.set('x-tropio-offline-bytes', String(offlineTripMaxBytes + 1));
  network.mockResolvedValueOnce(declared);
  await expect(downloadOfflineTrip(resource, publication, signal, vi.fn())).rejects.toMatchObject({ status: 413 });

  const body = new Uint8Array(offlineTripMaxBytes + 1);
  network.mockResolvedValueOnce(new Response(body, { headers: {
    'content-type': 'text/html',
    'x-tropio-offline-publication': publication,
    'x-tropio-offline-sha256': '1'.repeat(64),
  } }));
  await expect(downloadOfflineTrip(resource, publication, signal, vi.fn())).rejects.toMatchObject({ status: 413 });
  expect(open).not.toHaveBeenCalled();
});

it('shows a saved package only after its stored copy passes integrity verification', async () => {
  const healthy = await packageResponse('stored package');
  healthy.headers.set('x-tropio-offline-bytes', '14');
  healthy.headers.set('x-tropio-offline-saved-at', '2026-11-27T06:40:00.000Z');
  const damaged = new Response('broken parcel!', { headers: healthy.headers });
  const match = vi.fn().mockResolvedValueOnce(healthy).mockResolvedValueOnce(damaged);
  vi.stubGlobal('caches', { match });
  const resource = offlineTripResource('/tropio/', offlineTripId, offlineTripMaxBytes);

  expect(await readOfflineTrip(resource)).toMatchObject({ publicationId: publication, bytes: 14 });
  expect(await readOfflineTrip(resource)).toBeUndefined();
});

function worker() {
  type Navigation = Pick<Request, 'url' | 'method' | 'mode' | 'destination'>;
  type FetchEvent = { request: Navigation; respondWith: (response: Promise<Response>) => void };
  const handlers = new Map<string, (event: FetchEvent) => void>();
  const network = vi.fn<typeof fetch>();
  const match = vi.fn().mockResolvedValue(new Response('Нет соединения', { status: 503 }));
  runInNewContext(script, {
    URL,
    Response,
    crypto,
    fetch: network,
    caches: { match },
    self: { registration: { scope }, addEventListener: handlers.set.bind(handlers) },
  });
  function request(path: string, options?: Partial<Navigation>) {
    let result: Promise<Response> | undefined;
    handlers.get('fetch')!({
      request: {
        url: new URL(path, scope).href,
        method: 'GET',
        mode: 'navigate',
        destination: 'document',
        ...options,
      },
      respondWith(response) {
        result = response;
      },
    });
    return result;
  }
  return { network, match, request };
}

it('preserves the upstream document and its HTTP error status', async () => {
  const { network, match, request } = worker();
  for (const status of [200, 404, 500, 503]) {
    const response = new Response('from the server', { status });
    network.mockResolvedValueOnce(response);
    expect(await request('trips/private-trip')).toBe(response);
  }
  expect(match).not.toHaveBeenCalled();
});

it('uses the scoped generic document only on a network failure', async () => {
  const { network, match, request } = worker();
  network.mockRejectedValue(new TypeError('Network unavailable'));
  expect((await request('trips/private-trip?view=map'))?.status).toBe(503);
  expect(match).toHaveBeenCalledExactlyOnceWith(new URL('offline.html', scope).href, { cacheName: 'trulala-offline:%2Ftropio%2F' });
});

it('recovers only the exact public style and illustrations requested with their expected destination', async () => {
  const { network, match, request } = worker();
  network.mockRejectedValue(new TypeError('Network unavailable'));
  for (const [path, destination] of [
    ['system-pages/screen.css', 'style'],
    ['system-pages/radio.webp', 'image'],
    ['trulala-logo.svg', 'image'],
  ] as const) {
    const cached = new Response('asset');
    match.mockResolvedValueOnce(cached);
    expect(await request(path, { mode: 'no-cors', destination })).toBe(cached);
    expect(match).toHaveBeenLastCalledWith(new URL(path, scope).href, { cacheName: 'trulala-offline:%2Ftropio%2F' });
  }
  for (const path of ['system-pages/radio.webp?private=1', 'avatars/me.webp', '/system-pages/radio.webp', 'api/v1/profile']) {
    expect(request(path, { mode: 'no-cors', destination: 'image' })).toBeUndefined();
  }
  expect(request('system-pages/screen.css', { mode: 'cors', destination: 'script' })).toBeUndefined();
  expect(network).toHaveBeenCalledTimes(3);
});

it('leaves APIs, other applications, downloads, and submitted forms to the browser', () => {
  const { network, match, request } = worker();
  for (const path of ['api/v1/me', 'api/v1/me/poi-author-subscriptions', 'api/v1/notifications?include_poi_author_subscriptions=true',
    'api/v1/notifications/poi-author-subscriptions/preferences', '%61pi/v1/trips', 'route-map/tomsk.geojson', '_nuxt/app.js',
    'trips/file?download', '/outside', 'https://other.test/']) {
    expect(request(path)).toBeUndefined();
  }
  expect(request('register', { method: 'POST' })).toBeUndefined();
  expect(request('catalog', { mode: 'cors' })).toBeUndefined();
  expect(request('catalog', { destination: 'iframe' })).toBeUndefined();
  expect(network).not.toHaveBeenCalled();
  expect(match).not.toHaveBeenCalled();
});

it('serves the explicitly saved pilot journey on direct navigation to its canonical URL', async () => {
  const { network, match, request } = worker();
  const body = '<h1>Сохранённая поездка</h1>';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  const saved = new Response(body, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-tropio-offline-publication': 'dfae1b00-036c-4640-bc6b-6a38c996ed63',
      'x-tropio-offline-sha256': Buffer.from(digest).toString('hex'),
    },
  });
  match.mockResolvedValueOnce(saved);

  expect(await request(offlineTripPath)).toBe(saved);
  expect(network).not.toHaveBeenCalled();
  expect(match).toHaveBeenCalledExactlyOnceWith(new URL(offlineTripPath, scope).href, { cacheName: 'trulala-offline-trips:%2Ftropio%2F' });
});

it('does not use a pilot package for revision downloads or another trip', async () => {
  const { network, match, request } = worker();
  const online = new Response('unmodified server response');
  network.mockResolvedValue(online);
  for (const path of [
    offlineTripPath + '?publication_id=dfae1b00-036c-4640-bc6b-6a38c996ed63',
    'offline/trips/5f22f048-49c7-4349-b661-fcb1221cd2d3',
  ]) {
    expect(await request(path)).toBe(online);
  }
  expect(match).not.toHaveBeenCalled();
});

it('falls back to the generic page when the saved package is absent or corrupted and the network is offline', async () => {
  const { network, match, request } = worker();
  const stale = new Response('unexpected body', {
    headers: {
      'content-type': 'text/html',
      'x-tropio-offline-publication': 'dfae1b00-036c-4640-bc6b-6a38c996ed63',
      'x-tropio-offline-sha256': '1'.repeat(64),
    },
  });
  network.mockRejectedValue(new TypeError('Network unavailable'));
  for (const damaged of [undefined, stale]) {
    match.mockResolvedValueOnce(damaged);
    expect((await request(offlineTripPath))?.status).toBe(503);
  }
  expect(match).toHaveBeenCalledTimes(4);
});
