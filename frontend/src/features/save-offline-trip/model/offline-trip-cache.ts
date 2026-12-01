const publicationHeader = 'x-tropio-offline-publication';
const checksumHeader = 'x-tropio-offline-sha256';
const savedAtHeader = 'x-tropio-offline-saved-at';
const bytesHeader = 'x-tropio-offline-bytes';
const formatHeader = 'x-tropio-offline-format';
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const sha256 = /^[a-f0-9]{64}$/;

export type SavedOfflineTrip = { publicationId: string; bytes: number; savedAt: Date; formatVersion: number };
export type OfflineTripProgress = { loaded: number; total?: number; saving: boolean };
export type OfflineTripMetadata = { bytes: number; integrity: string; formatVersion: number };
type OfflineTripResource = { href: string; scope: string; cacheName: string; maxBytes: number };

export class OfflineTripResponseError extends Error {
  constructor(readonly status: number) {
    super('Offline trip unavailable');
  }
}

export function offlineTripResource(scope: string, tripId: string, maxBytes: number): OfflineTripResource {
  return {
    href: scope + 'offline/trips/' + tripId,
    scope,
    cacheName: 'trulala-offline-trips:' + encodeURIComponent(scope),
    maxBytes,
  };
}

function waitForWorkerChange(signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const container = navigator.serviceWorker;
    const timer = setTimeout(changed, 125);

    function cleanup() {
      clearTimeout(timer);
      container.removeEventListener('controllerchange', changed);
      signal.removeEventListener('abort', abort);
    }

    function changed() {
      cleanup();
      resolve();
    }

    function abort() {
      cleanup();
      reject(signal.reason);
    }

    container.addEventListener('controllerchange', changed, { once: true });
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function waitForOfflineWorker(resource: OfflineTripResource, buildId: string, signal: AbortSignal) {
  const expectedScope = new URL(resource.scope, window.location.origin);
  const expectedScript = new URL('navigation-worker.js?build=' + encodeURIComponent(buildId), expectedScope);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  for (;;) {
    deadline.throwIfAborted();
    const registration = await navigator.serviceWorker.getRegistration(resource.href);
    deadline.throwIfAborted();
    if (registration?.scope === expectedScope.href
      && registration.active?.scriptURL === expectedScript.href
      && registration.active.state === 'activated') {
      return;
    }
    await waitForWorkerChange(deadline);
  }
}

async function packageChecksum(body: BufferSource) {
  const digest = await crypto.subtle.digest('SHA-256', body);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function packageFormat(headers: Headers) {
  const value = headers.get(formatHeader) ?? '1';
  const version = Number(value);
  if (/^[1-9]\d*$/.test(value) && Number.isSafeInteger(version)) {
    return version;
  }
}

async function requestOfflineTrip(
  resource: OfflineTripResource,
  publicationId: string,
  signal: AbortSignal,
  options?: Pick<RequestInit, 'headers' | 'method'>,
) {
  signal.throwIfAborted();
  const query = new URLSearchParams({ publication_id: publicationId });
  const response = await fetch(resource.href + '?' + query, {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal,
    ...options,
  });
  signal.throwIfAborted();
  if (response.status !== 200) {
    void response.body?.cancel().catch(() => {});
    throw new OfflineTripResponseError(response.status);
  }
  if (response.headers.get(publicationHeader) !== publicationId) {
    void response.body?.cancel().catch(() => {});
    throw new OfflineTripResponseError(409);
  }
  return response;
}

export async function readOfflineTripMetadata(
  resource: OfflineTripResource,
  publicationId: string,
  signal: AbortSignal,
): Promise<OfflineTripMetadata> {
  const response = await requestOfflineTrip(resource, publicationId, signal, { method: 'HEAD' });
  const bytes = Number(response.headers.get(bytesHeader));
  const integrity = response.headers.get(checksumHeader) ?? '';
  const formatVersion = packageFormat(response.headers);
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || !sha256.test(integrity) || formatVersion === undefined) {
    throw new Error('Invalid offline package metadata');
  }
  if (bytes > resource.maxBytes) {
    throw new OfflineTripResponseError(413);
  }
  return { bytes, integrity, formatVersion };
}

export async function readOfflineTrip(resource: OfflineTripResource): Promise<SavedOfflineTrip | undefined> {
  const entry = await caches.match(resource.href, { cacheName: resource.cacheName });
  if (!entry?.ok) {
    return;
  }
  const publicationId = entry.headers.get(publicationHeader) ?? '';
  const checksum = entry.headers.get(checksumHeader) ?? '';
  const bytes = Number(entry.headers.get(bytesHeader));
  const savedAt = new Date(entry.headers.get(savedAtHeader) ?? '');
  const formatVersion = packageFormat(entry.headers);
  if (uuid.test(publicationId) && sha256.test(checksum) && bytes > 0 && bytes <= resource.maxBytes
    && Number.isFinite(savedAt.valueOf()) && formatVersion !== undefined) {
    const body = await entry.arrayBuffer();
    if (body.byteLength === bytes && await packageChecksum(body) === checksum) {
      return {
        publicationId,
        bytes,
        savedAt,
        formatVersion,
      };
    }
  }
}

async function downloadBody(response: Response, maxBytes: number, signal: AbortSignal, advance: (progress: OfflineTripProgress) => void) {
  const expectedLength = Number(response.headers.get('content-length'));
  const declaredBytes = Number(response.headers.get(bytesHeader));
  const total = declaredBytes > 0
    ? declaredBytes
    : !response.headers.has('content-encoding') && expectedLength > 0 ? expectedLength : undefined;
  if (total && total > maxBytes) {
    void response.body?.cancel().catch(() => {});
    throw new OfflineTripResponseError(413);
  }
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('Empty offline package');
  }
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let complete = false;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      loaded += value.byteLength;
      if (loaded > maxBytes) {
        throw new OfflineTripResponseError(413);
      }
      chunks.push(value);
      advance({ loaded, total, saving: false });
    }
  }
  finally {
    if (!complete) {
      await reader.cancel().catch(() => {});
    }
    reader.releaseLock();
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function downloadOfflineTrip(
  resource: OfflineTripResource,
  publicationId: string,
  signal: AbortSignal,
  advance: (progress: OfflineTripProgress) => void,
  integrity?: string,
): Promise<SavedOfflineTrip> {
  async function save() {
    const response = await requestOfflineTrip(resource, publicationId, signal, integrity
      ? {
          headers: { 'If-Match': '"' + integrity + '"' },
        }
      : undefined);
    const contentType = response.headers.get('content-type');
    const checksum = response.headers.get(checksumHeader) ?? '';
    const formatVersion = packageFormat(response.headers);
    if (integrity && checksum !== integrity) {
      void response.body?.cancel().catch(() => {});
      throw new OfflineTripResponseError(412);
    }
    if (contentType?.split(';')[0] !== 'text/html'
      || !sha256.test(checksum) || formatVersion === undefined) {
      void response.body?.cancel().catch(() => {});
      throw new Error('Invalid offline package');
    }
    const bytes = await downloadBody(response, resource.maxBytes, signal, advance);
    if (!bytes.byteLength || await packageChecksum(bytes) !== checksum) {
      throw new Error('Offline package checksum mismatch');
    }
    signal.throwIfAborted();
    const cache = await caches.open(resource.cacheName);
    signal.throwIfAborted();
    const savedAt = new Date();
    const headers = new Headers(response.headers);
    headers.delete('content-encoding');
    headers.set('content-length', String(bytes.byteLength));
    headers.set(bytesHeader, String(bytes.byteLength));
    headers.set(savedAtHeader, savedAt.toISOString());
    advance({ loaded: bytes.byteLength, total: bytes.byteLength, saving: true });
    signal.throwIfAborted();
    await cache.put(resource.href, new Response(bytes, { headers }));
    return {
      publicationId,
      bytes: bytes.byteLength,
      savedAt,
      formatVersion,
    };
  }

  const locks = globalThis.navigator?.locks;
  return locks ? locks.request('trulala-offline-trip:' + resource.href, { signal }, save) : save();
}
