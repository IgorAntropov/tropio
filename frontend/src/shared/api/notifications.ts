import { identityRequest } from './identity';
import type { components } from './openapi';

export type NotificationItem = Exclude<components['schemas']['NotificationItem'], { kind: 'trip_departure_cancelled' | 'trip_departure_rescheduled' }>;
export type NotificationPage = Omit<components['schemas']['NotificationPage'], 'items'> & { items: NotificationItem[] };
type PoiActivityPreferences = components['schemas']['PoiActivityPreferences'];
type PoiAuthorSubscriptionPreferences = components['schemas']['PoiAuthorSubscriptionPreferences'];

const notificationKindQuery = 'include_applications=true&include_confirmations=true&include_declines=true&include_removals=true&include_friend_invitations=true&include_poi_activity=true&include_poi_author_subscriptions=true';
const poiActivityPreferencesPath = '/notifications/poi-activity/preferences';
const poiAuthorSubscriptionPreferencesPath = '/notifications/poi-author-subscriptions/preferences';

export const notificationsApi = {
  poiActivityPreferences: (signal: AbortSignal) => identityRequest<PoiActivityPreferences>(poiActivityPreferencesPath, { signal }),
  updatePoiActivityPreferences: (enabled: boolean, csrf: string, signal: AbortSignal) =>
    identityRequest<PoiActivityPreferences>(poiActivityPreferencesPath, {
      method: 'PUT',
      body: { enabled },
      csrf,
      signal,
    }),
  poiAuthorSubscriptionPreferences: (signal: AbortSignal) =>
    identityRequest<PoiAuthorSubscriptionPreferences>(poiAuthorSubscriptionPreferencesPath, { signal }),
  updatePoiAuthorSubscriptionPreferences: (enabled: boolean, csrf: string, signal: AbortSignal) =>
    identityRequest<PoiAuthorSubscriptionPreferences>(poiAuthorSubscriptionPreferencesPath, {
      method: 'PUT',
      body: { enabled },
      csrf,
      signal,
    }),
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
