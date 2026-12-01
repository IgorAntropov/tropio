import { identityRequest } from './identity';
import type { components } from './openapi';

export type NotificationItem = components['schemas']['NotificationItem'];
export type NotificationPage = components['schemas']['NotificationPage'];

const notificationKindQuery = 'include_applications=true&include_confirmations=true&include_declines=true&include_removals=true&include_friend_invitations=true';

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
  readInvitation(notificationId: string, invitationId: string, csrf: string, signal: AbortSignal) {
    const query = new URLSearchParams({ include_friend_invitations: 'true', expected_invitation_id: invitationId });
    return identityRequest<undefined>('/notifications/' + encodeURIComponent(notificationId) + '/read?' + query.toString(), {
      method: 'PATCH',
      body: {},
      csrf,
      signal,
    });
  },
};
