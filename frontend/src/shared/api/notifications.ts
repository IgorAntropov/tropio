import { identityRequest } from './identity';
import type { components } from './openapi';

export type NotificationItem = Exclude<components['schemas']['NotificationItem'], { kind: 'trip_friend_invitation' }>;
export type NotificationPage = Omit<components['schemas']['NotificationPage'], 'items'> & { items: NotificationItem[] };

const notificationKindQuery = 'include_applications=true&include_confirmations=true&include_declines=true&include_removals=true';

export const notificationsApi = {
  list({ unreadOnly, cursor, limit }: { unreadOnly?: boolean; cursor?: string; limit?: number }, signal: AbortSignal) {
    const query = new URLSearchParams(notificationKindQuery);
    if (unreadOnly) {
      query.set('unread_only', 'true');
    }
    if (cursor) {
      query.set('cursor', cursor);
    }
    if (limit) {
      query.set('limit', String(limit));
    }
    return identityRequest<NotificationPage>('/notifications?' + query.toString(), { signal });
  },
  read(id: string | undefined, csrf: string, signal: AbortSignal) {
    const path = id ? '/notifications/' + encodeURIComponent(id) + '/read' : '/notifications/read';
    return identityRequest<undefined>(path + '?' + notificationKindQuery, {
      method: 'PATCH',
      body: {},
      csrf,
      signal,
    });
  },
};
