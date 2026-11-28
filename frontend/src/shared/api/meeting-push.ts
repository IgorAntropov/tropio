import { identityRequest } from './identity';
import type { components } from './openapi';

type Schemas = components['schemas'];

function subscriptionPath(id: string) {
  return '/notifications/push/subscriptions/' + encodeURIComponent(id);
}

export const meetingPushApi = {
  config: (signal: AbortSignal) => identityRequest<Schemas['NotificationPushConfiguration']>('/notifications/push', { signal }),
  status: (id: string, signal: AbortSignal) => identityRequest<Schemas['NotificationPushSubscriptionState']>(subscriptionPath(id), { signal }),
  enable: (id: string, body: Schemas['NotificationPushSubscription'], csrf: string, signal: AbortSignal) =>
    identityRequest<undefined>(subscriptionPath(id), {
      method: 'PUT',
      body,
      csrf,
      signal,
    }),
  disable: (id: string, csrf: string, signal: AbortSignal) =>
    identityRequest<undefined>(subscriptionPath(id), { method: 'DELETE', csrf, signal }),
};
