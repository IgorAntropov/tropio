import { identityRequest } from './identity';
import type { components } from './openapi';

type Schemas = components['schemas'];

export type FriendsKind = Schemas['FriendsKind'];
export type FriendsPage = Schemas['FriendsPage'];
export type FriendshipState = Schemas['FriendshipState']['state'];
export type FriendRequestAction = Schemas['FriendRequestAction'];

function withUser(id: string) {
  return '/me/friend-requests/with/' + encodeURIComponent(id);
}

export const friendshipApi = {
  list(kind: FriendsKind, cursor: string | undefined, signal: AbortSignal) {
    const query = new URLSearchParams({ kind });
    if (cursor) {
      query.set('cursor', cursor);
    }
    return identityRequest<FriendsPage>('/me/friends?' + query.toString(), { signal });
  },
  incomingCount: (signal: AbortSignal) =>
    identityRequest<Schemas['FriendRequestCount']>('/me/friends/incoming-count', { signal }),
  status: (id: string, signal: AbortSignal) =>
    identityRequest<Schemas['FriendshipState']>(withUser(id), { signal }),
  send: (id: string, csrf: string, key: string, signal: AbortSignal) =>
    identityRequest<Schemas['FriendshipState']>(withUser(id), {
      method: 'PUT',
      csrf,
      key,
      signal,
    }),
  respond: (id: string, action: FriendRequestAction, csrf: string, signal: AbortSignal) =>
    identityRequest<undefined>('/me/friend-requests/' + encodeURIComponent(id) + '/' + action, { method: 'POST', csrf, signal }),
};
