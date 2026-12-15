import {
  identityApi,
  identityRequest,
} from './identity';
import type { components } from './openapi';
import { browserSession } from './session-store';

type SubscriptionPage = components['schemas']['PoiAuthorSubscriptionPage'];
type SubscriptionStatus = components['schemas']['PoiAuthorSubscriptionStatus'];
export type PoiAuthorSubscription = SubscriptionPage['items'][number];

const collection = '/me/poi-author-subscriptions';
const authorPath = (id: string) => `${collection}/${encodeURIComponent(id)}`;

export const poiAuthorSubscriptionsApi = {
  list(signal: AbortSignal, cursor?: string, limit?: number) {
    const query = new URLSearchParams();
    if (cursor) {
      query.set('cursor', cursor);
    }
    if (limit !== undefined) {
      query.set('limit', String(limit));
    }
    return identityRequest<SubscriptionPage>(query.size ? `${collection}?${query}` : collection, { signal });
  },
  get(authorId: string, signal: AbortSignal) {
    return identityRequest<SubscriptionStatus>(authorPath(authorId), { signal });
  },
  async set(authorId: string, subscribed: boolean, owner: string, signal: AbortSignal) {
    const revision = browserSession?.revision();
    const { id, csrf_token: csrf } = await identityApi.me(signal);
    signal.throwIfAborted();
    if (id !== owner || browserSession?.revision() !== revision) {
      throw new DOMException('Session changed', 'AbortError');
    }
    return identityRequest<SubscriptionStatus>(authorPath(authorId), {
      method: 'PUT',
      body: { subscribed },
      csrf,
      signal,
    });
  },
};
