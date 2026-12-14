import {
  identityApi,
  identityRequest,
} from './identity';
import type { operations } from './openapi';
import { browserSession } from './session-store';

type Output<Name extends 'listPoiSaves' | 'getPoiSave' | 'setPoiSave' | 'getPoiSaveCount'>
  = operations[Name]['responses'][200]['content']['application/json'];

const collection = '/me/saved-pois';
const place = (id: string) => `${collection}/${encodeURIComponent(id)}`;

export const poiSavesApi = {
  publicCount(id: string, signal: AbortSignal) {
    return $fetch<Output<'getPoiSaveCount'>>(`/api/v1/pois/${encodeURIComponent(id)}/save-count`, {
      cache: 'no-store',
      credentials: 'omit',
      retry: 0,
      signal,
    });
  },
  list(signal: AbortSignal, cursor?: string, limit?: number) {
    const query = new URLSearchParams();
    if (cursor) {
      query.set('cursor', cursor);
    }
    if (limit) {
      query.set('limit', String(limit));
    }
    return identityRequest<Output<'listPoiSaves'>>(query.size ? `${collection}?${query}` : collection, { signal });
  },
  get(id: string, signal: AbortSignal) {
    return identityRequest<Output<'getPoiSave'>>(place(id), { signal });
  },
  async set(id: string, saved: boolean, owner: string, signal: AbortSignal) {
    const revision = browserSession?.revision();
    const { id: viewer, csrf_token: csrf } = await identityApi.me(signal);
    signal.throwIfAborted();
    if (viewer !== owner || browserSession?.revision() !== revision) {
      throw new DOMException('Session changed', 'AbortError');
    }
    return identityRequest<Output<'setPoiSave'>>(place(id), {
      method: 'PUT',
      body: { saved },
      csrf,
      signal,
    });
  },
};
