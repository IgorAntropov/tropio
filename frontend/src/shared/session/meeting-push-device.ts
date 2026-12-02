import type { NotificationPushCategory } from '../api/meeting-push';
import { isResourceId } from '../api/resource-id';

type PushDevice = { id: string; endpoint: string };
const pendingSubscriptions = new Map<string, symbol>();
const pushPrefixes = {
  reminders: 'trip-meeting:',
  chat: 'chat-message:',
} satisfies Record<NotificationPushCategory, string>;

export class MeetingPushTimeout extends Error {
  constructor() {
    super('Browser push subscription timed out');
  }
}

function cacheName(registration: ServiceWorkerRegistration) {
  return 'trulala-push:' + encodeURIComponent(new URL(registration.scope).pathname);
}

function cacheKey(registration: ServiceWorkerRegistration) {
  return new URL('notifications/push-device', registration.scope).href;
}

export function withMeetingPushLock<T>(registration: ServiceWorkerRegistration, action: () => Promise<T>) {
  return navigator.locks ? navigator.locks.request(cacheName(registration), action) : action();
}

async function discardLateSubscription(registration: ServiceWorkerRegistration, subscription: PushSubscription, attempt: symbol) {
  await withMeetingPushLock(registration, async () => {
    const [device, active] = await Promise.all([
      readMeetingPushDevice(registration),
      registration.pushManager.getSubscription(),
    ]);
    if (pendingSubscriptions.get(registration.scope) === attempt
      && device?.endpoint !== subscription.endpoint && active?.endpoint === subscription.endpoint) {
      await active.unsubscribe();
    }
  });
}

export function subscribeMeetingPush(registration: ServiceWorkerRegistration, applicationServerKey: Uint8Array<ArrayBuffer>) {
  const attempt = Symbol();
  pendingSubscriptions.set(registration.scope, attempt);
  const subscribing = registration.pushManager.subscribe({ applicationServerKey, userVisibleOnly: true });
  return new Promise<PushSubscription>((resolve, reject) => {
    let expired = false;
    const deadline = setTimeout(() => {
      expired = true;
      reject(new MeetingPushTimeout());
    }, 30_000);
    void subscribing.then((subscription) => {
      clearTimeout(deadline);
      if (expired) {
        void discardLateSubscription(registration, subscription, attempt).catch(() => undefined);
      }
      else {
        resolve(subscription);
      }
    }, (error) => {
      clearTimeout(deadline);
      reject(error);
    });
  });
}

export async function readMeetingPushDevice(registration: ServiceWorkerRegistration): Promise<PushDevice | undefined> {
  const entry = await caches.match(cacheKey(registration), { cacheName: cacheName(registration) });
  const data = await entry?.json().catch(() => undefined);
  if (isResourceId(data?.id) && typeof data.endpoint === 'string') {
    return { id: data.id, endpoint: data.endpoint };
  }
}

export async function rememberMeetingPushDevice(registration: ServiceWorkerRegistration, device: PushDevice) {
  const cache = await caches.open(cacheName(registration));
  await cache.put(cacheKey(registration), Response.json(device));
}

export async function closePushNotifications(registration: ServiceWorkerRegistration, category?: NotificationPushCategory) {
  const prefixes = category ? [pushPrefixes[category]] : Object.values(pushPrefixes);
  const notifications = await registration.getNotifications().catch(() => []);
  for (const notification of notifications) {
    if (prefixes.some(prefix => notification.tag.startsWith(prefix))) {
      notification.close();
    }
  }
}

export async function forgetMeetingPushDevice(registration: ServiceWorkerRegistration) {
  await caches.delete(cacheName(registration));
  await closePushNotifications(registration);
}

export async function forgetMeetingPushOnSessionChange() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !('caches' in globalThis)) {
    return;
  }
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration?.active && new URL(registration.active.scriptURL).pathname === new URL('navigation-worker.js', registration.scope).pathname) {
      await withMeetingPushLock(registration, async () => {
        const device = await readMeetingPushDevice(registration);
        const subscription = device && await registration.pushManager?.getSubscription().catch(() => null);
        await forgetMeetingPushDevice(registration);
        if (subscription && subscription.endpoint === device?.endpoint) {
          await subscription.unsubscribe().catch(() => undefined);
        }
      });
    }
  }
  catch {
    return;
  }
}
