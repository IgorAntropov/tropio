import {
  identityApi,
  identityRequest,
} from './identity';
import type { components } from './openapi';
import { browserSession } from './session-store';

type Schemas = components['schemas'];
export type PoiRatingView = Schemas['PoiRating'];
export type PoiRatingBody = Schemas['PutPublicPoiRating'] | Schemas['PutTripPoiRating'];
export type PoiRatingScope = { poiId: string; tripId?: string };

function path({ poiId, tripId }: PoiRatingScope) {
  const place = `/pois/${encodeURIComponent(poiId)}/rating`;
  return tripId ? `/trips/${encodeURIComponent(tripId)}${place}` : place;
}

export const poiRatingsApi = {
  read(scope: PoiRatingScope, signal: AbortSignal) {
    return identityRequest<PoiRatingView>(path(scope), { signal });
  },
  async write(scope: PoiRatingScope, body: PoiRatingBody, key: string, owner: string, signal: AbortSignal) {
    const revision = browserSession?.revision();
    const { id, csrf_token: csrf } = await identityApi.me(signal);
    signal.throwIfAborted();
    if (id !== owner || browserSession?.revision() !== revision) {
      throw new DOMException('Session changed', 'AbortError');
    }
    return identityRequest<PoiRatingView>(path(scope), {
      method: 'PUT',
      body,
      csrf,
      key,
      signal,
    });
  },
};
