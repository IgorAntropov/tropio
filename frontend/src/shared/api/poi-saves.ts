import {
  identityApi,
  identityRequest,
  IdentityResponseError,
} from './identity';
import type {
  components,
  operations,
} from './openapi';
import { browserSession } from './session-store';

type Output<Name extends 'listPoiSaves' | 'getPoiSave' | 'setPoiSave'>
  = operations[Name]['responses'][200]['content']['application/json'];

const collection = '/me/saved-pois';
const place = (id: string) => `${collection}/${encodeURIComponent(id)}`;
const collections = '/me/poi-collections';
const collectionPath = (id: string) => `${collections}/${encodeURIComponent(id)}`;
const collectionPlaces = (id: string) => `${collectionPath(id)}/places`;
const collectionPlace = (id: string, poiId: string) => `${collectionPlaces(id)}/${encodeURIComponent(poiId)}`;

export type PoiCollection = components['schemas']['PoiCollection'];

export class PoiSaveCollectionsChanged extends IdentityResponseError {
  constructor(readonly count: number, readonly token: string) {
    super(409, 'POI_SAVE_COLLECTIONS_CHANGED');
  }
}

function saveCollectionsChanged(status: number, code: string, payload: unknown) {
  if (status !== 409 || code !== 'POI_SAVE_COLLECTIONS_CHANGED') {
    return;
  }
  const problem = payload as Partial<operations['setPoiSave']['responses'][409]['content']['application/problem+json']> | null;
  const count = problem?.collection_count;
  const token = problem?.removal_confirmation;
  if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
    && typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)) {
    return new PoiSaveCollectionsChanged(count, token);
  }
}

function pagePath(path: string, cursor: string | undefined, limit: number | undefined) {
  const query = new URLSearchParams();
  if (cursor) {
    query.set('cursor', cursor);
  }
  if (limit) {
    query.set('limit', String(limit));
  }
  return query.size ? `${path}?${query}` : path;
}

async function bookmarkCsrf(owner: string, signal: AbortSignal) {
  const revision = browserSession?.revision();
  const { id: viewer, csrf_token: csrf } = await identityApi.me(signal);
  signal.throwIfAborted();
  if (viewer !== owner || browserSession?.revision() !== revision) {
    throw new DOMException('Session changed', 'AbortError');
  }
  return csrf;
}

export const poiSavesApi = {
  list(signal: AbortSignal, cursor?: string, limit?: number) {
    return identityRequest<Output<'listPoiSaves'>>(pagePath(collection, cursor, limit), { signal });
  },
  get(id: string, signal: AbortSignal) {
    return identityRequest<Output<'getPoiSave'>>(place(id), { signal });
  },
  async set(id: string, saved: boolean, owner: string, signal: AbortSignal, confirmation?: string) {
    const csrf = await bookmarkCsrf(owner, signal);
    const body: components['schemas']['PoiSaveUpdate'] = saved
      ? { saved }
      : { saved, ...(confirmation === undefined ? {} : { removal_confirmation: confirmation }) };
    return identityRequest<Output<'setPoiSave'>>(place(id), {
      method: 'PUT',
      body,
      csrf,
      signal,
      mapProblem: saveCollectionsChanged,
    });
  },
};

export const poiCollectionsApi = {
  list(signal: AbortSignal, cursor?: string) {
    return identityRequest<components['schemas']['PoiCollectionPage']>(pagePath(collections, cursor, 100), { signal });
  },
  listPlaces(id: string, signal: AbortSignal, cursor?: string, limit?: number) {
    return identityRequest<components['schemas']['PoiCollectionPlacesPage']>(pagePath(collectionPlaces(id), cursor, limit), { signal });
  },
  async create(name: string, key: string, owner: string, signal: AbortSignal) {
    const csrf = await bookmarkCsrf(owner, signal);
    return identityRequest<PoiCollection>(collections, {
      method: 'POST',
      body: { name },
      key,
      csrf,
      signal,
    });
  },
  async rename(id: string, name: string, owner: string, signal: AbortSignal) {
    const csrf = await bookmarkCsrf(owner, signal);
    return identityRequest<PoiCollection>(collectionPath(id), {
      method: 'PATCH',
      body: { name },
      csrf,
      signal,
    });
  },
  async remove(id: string, owner: string, signal: AbortSignal) {
    const csrf = await bookmarkCsrf(owner, signal);
    await identityRequest<undefined>(collectionPath(id), { method: 'DELETE', csrf, signal });
  },
  async add(id: string, poiIds: readonly string[], owner: string, signal: AbortSignal) {
    const csrf = await bookmarkCsrf(owner, signal);
    for (const poiId of poiIds) {
      await identityRequest<undefined>(collectionPlace(id, poiId), { method: 'PUT', csrf, signal });
    }
  },
  async removePlace(id: string, poiId: string, owner: string, signal: AbortSignal) {
    const csrf = await bookmarkCsrf(owner, signal);
    await identityRequest<undefined>(collectionPlace(id, poiId), { method: 'DELETE', csrf, signal });
  },
};
