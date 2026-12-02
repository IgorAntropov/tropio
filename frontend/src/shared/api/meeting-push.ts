import { identityRequest } from './identity';
import type { components } from './openapi';

type Schemas = components['schemas'];
export type NotificationPushCategory = 'reminders' | 'chat';

function subscriptionPath(id: string, category: NotificationPushCategory) {
  const path = '/notifications/push/subscriptions/' + encodeURIComponent(id);
  return category === 'chat' ? path + '?category=chat' : path;
}

export const meetingPushApi = {
  config: (signal: AbortSignal) => identityRequest<Schemas['NotificationPushConfiguration']>('/notifications/push', { signal }),
  status: (id: string, signal: AbortSignal, category: NotificationPushCategory = 'reminders') =>
    identityRequest<Schemas['NotificationPushSubscriptionState']>(subscriptionPath(id, category), { signal }),
  enable: (id: string, body: Schemas['NotificationPushSubscription'], csrf: string, signal: AbortSignal, category: NotificationPushCategory = 'reminders') =>
    identityRequest<undefined>(subscriptionPath(id, category), {
      method: 'PUT',
      body,
      csrf,
      signal,
    }),
  disable: (id: string, csrf: string, signal: AbortSignal, category: NotificationPushCategory = 'reminders') =>
    identityRequest<undefined>(subscriptionPath(id, category), { method: 'DELETE', csrf, signal }),
};
