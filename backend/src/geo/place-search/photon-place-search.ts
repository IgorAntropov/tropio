import type { LonLat } from '../providers/geometry.js';
import {
  photonCandidates,
  photonSearchFilters,
  photonSearchQuery,
  rankPhotonCandidates,
} from './photon-place-search-results.js';
import type { ExternalPlaceSearchResult } from './photon-place-search-results.js';

export type ExternalSearchStatus = 'ready' | 'partial' | 'unavailable';
export type {
  ExternalPlaceSearchResult,
  PlaceSearchType,
} from './photon-place-search-results.js';

const resultLimit = 10;
const photonTimeoutMs = 1200;
const maxResponseBytes = 512 * 1024;

function photonEndpoint(value?: string) {
  const url = value && URL.parse(value);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    return undefined;
  }
  if (url.pathname === '/') {
    url.pathname = '/api/';
  }
  return url;
}

async function responseJson(response: Response): Promise<unknown> {
  if (!response.ok || Number(response.headers.get('content-length')) > maxResponseBytes) {
    await response.body?.cancel();
    throw new Error('Unavailable Photon response');
  }
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('Missing Photon response body');
  }
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) {
        return JSON.parse(text + decoder.decode()) as unknown;
      }
      bytes += part.value.byteLength;
      if (bytes > maxResponseBytes) {
        await reader.cancel();
        throw new Error('Oversized Photon response');
      }
      text += decoder.decode(part.value, { stream: true });
    }
  }
  finally {
    reader.releaseLock();
  }
}

export class PhotonPlaceSearch {
  private readonly endpoint: URL | undefined;

  constructor(url?: string, private readonly fetcher: typeof fetch = fetch) {
    this.endpoint = photonEndpoint(url);
  }

  async search(query: string, near: LonLat | undefined, signal: AbortSignal): Promise<{
    items: ExternalPlaceSearchResult[];
    external_status: ExternalSearchStatus;
  }> {
    signal.throwIfAborted();
    if (!this.endpoint) {
      return { items: [], external_status: 'unavailable' };
    }
    const parsedQuery = photonSearchQuery(query);
    const upstreamSignal = AbortSignal.any([signal, AbortSignal.timeout(photonTimeoutMs)]);
    const requests = [this.fetchCandidates(this.endpoint, parsedQuery, upstreamSignal)];
    if (near) {
      requests.push(this.fetchCandidates(this.endpoint, parsedQuery, upstreamSignal, near));
    }
    const [general, local] = await Promise.all(requests);
    signal.throwIfAborted();
    if (!general && !local) {
      return { items: [], external_status: 'unavailable' };
    }
    return {
      items: rankPhotonCandidates(general ?? [], local ?? [], resultLimit),
      external_status: general && (!near || local) ? 'ready' : 'partial',
    };
  }

  private async fetchCandidates(endpoint: URL, query: ReturnType<typeof photonSearchQuery>, signal: AbortSignal, near?: LonLat) {
    const url = new URL(endpoint);
    url.searchParams.set('q', query.text);
    url.searchParams.set('limit', String(resultLimit));
    photonSearchFilters(query, url.searchParams);
    if (near) {
      url.searchParams.set('lon', String(near.lon));
      url.searchParams.set('lat', String(near.lat));
    }
    try {
      const response = await this.fetcher(url, { headers: { accept: 'application/json' }, redirect: 'error', signal });
      return photonCandidates(await responseJson(response), query, resultLimit);
    }
    catch {
      return undefined;
    }
  }
}
