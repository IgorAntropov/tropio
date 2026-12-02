import { pwaScope } from '#shared/pwa';
import {
  browserSession,
  meetingPushApi,
} from '@fsd/shared/api';
import type { NotificationPushCategory } from '@fsd/shared/api';
import {
  closePushNotifications,
  forgetMeetingPushDevice,
  MeetingPushTimeout,
  readMeetingPushDevice,
  rememberMeetingPushDevice,
  subscribeMeetingPush,
  withMeetingPushLock,
} from '@fsd/shared/session';

export type PushSettingState = 'loading' | 'enabled' | 'disabled' | 'denied' | 'unsupported' | 'unavailable' | 'loadError';
export type PushSettingError = 'enableError' | 'disableError' | 'enableTimeout';
type Categories<T> = Record<NotificationPushCategory, T>;

function both<T>(value: T): Categories<T> {
  return { reminders: value, chat: value };
}

function requestSignal(controller: AbortController) {
  return AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
}

function checkWriteSession(csrf: string, controller: AbortController) {
  if (browserSession?.profile.value?.csrf_token !== csrf) {
    controller.abort();
  }
  controller.signal.throwIfAborted();
}

function pushSupported() {
  return window.isSecureContext && 'Notification' in window && 'PushManager' in window
    && 'serviceWorker' in navigator && 'caches' in window;
}

function decodeKey(publicKey: string) {
  const bytes = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), letter => letter.charCodeAt(0));
  if (bytes.byteLength !== 65 || bytes[0] !== 4) {
    throw new Error('Invalid push application key');
  }
  return bytes;
}

export function useMeetingPush() {
  const { app: { baseURL, buildId } } = useRuntimeConfig();
  const state = ref(both<PushSettingState>('loading'));
  const pending = ref<NotificationPushCategory>();
  const refreshing = ref(false);
  const writeErrors = ref<Partial<Categories<PushSettingError>>>({});
  let request: AbortController | undefined;
  let write: AbortController | undefined;
  let registration: ServiceWorkerRegistration | undefined;
  let key: Uint8Array<ArrayBuffer> | undefined;
  let mounted = false;

  async function refresh() {
    if (!mounted || pending.value || document.visibilityState === 'hidden') {
      return;
    }
    if (!pushSupported()) {
      state.value = both('unsupported');
      return;
    }
    const session = browserSession?.profile.value;
    if (!session) {
      return;
    }
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const signal = requestSignal(controller);
    const scope = new URL(pwaScope(baseURL), window.location.origin);
    const worker = new URL('navigation-worker.js?build=' + encodeURIComponent(buildId), scope);
    refreshing.value = true;
    try {
      const [result, current] = await Promise.all([
        meetingPushApi.config(signal),
        navigator.serviceWorker.getRegistration(scope.href),
      ]);
      signal.throwIfAborted();
      if (current?.scope !== scope.href || current.active?.scriptURL !== worker.href) {
        state.value = both('loadError');
        return;
      }
      const permission = Notification.permission;
      const publicKey = result.public_key ? decodeKey(result.public_key) : undefined;
      const active = await withMeetingPushLock(current, async () => {
        signal.throwIfAborted();
        const device = await readMeetingPushDevice(current);
        if (!device) {
          return both(false);
        }
        const subscription = await current.pushManager.getSubscription();
        const matchingSubscription = subscription?.endpoint === device.endpoint ? subscription : undefined;
        if (matchingSubscription && permission === 'granted') {
          const [reminders, chat] = await Promise.all([
            meetingPushApi.status(device.id, signal, 'reminders'),
            meetingPushApi.status(device.id, signal, 'chat'),
          ]);
          if (reminders.enabled || chat.enabled) {
            return { reminders: reminders.enabled, chat: chat.enabled };
          }
        }
        signal.throwIfAborted();
        await forgetMeetingPushDevice(current);
        await matchingSubscription?.unsubscribe();
        return both(false);
      });
      signal.throwIfAborted();
      registration = current;
      key = publicKey;
      const inactive = permission === 'denied' ? 'denied' : publicKey ? 'disabled' : 'unavailable';
      state.value = { reminders: active.reminders ? 'enabled' : inactive, chat: active.chat ? 'enabled' : inactive };
    }
    catch {
      if (!controller.signal.aborted) {
        state.value = both('loadError');
      }
    }
    finally {
      if (request === controller) {
        request = undefined;
        refreshing.value = false;
      }
    }
  }

  async function enableCategory(
    current: ServiceWorkerRegistration,
    publicKey: Uint8Array<ArrayBuffer>,
    category: NotificationPushCategory,
    csrf: string,
    controller: AbortController,
  ) {
    const active = Notification.permission === 'granted' ? await current.pushManager.getSubscription() : null;
    checkWriteSession(csrf, controller);
    const subscription = active ?? await subscribeMeetingPush(current, publicKey);
    await withMeetingPushLock(current, async () => {
      checkWriteSession(csrf, controller);
      if ((await current.pushManager.getSubscription())?.endpoint !== subscription.endpoint) {
        throw new Error('Browser push subscription changed');
      }
      const device = await readMeetingPushDevice(current);
      checkWriteSession(csrf, controller);
      const saved = device?.endpoint === subscription.endpoint ? device : undefined;
      const id = saved?.id ?? crypto.randomUUID();
      const signal = requestSignal(controller);
      try {
        const { keys } = subscription.toJSON();
        if (!keys?.p256dh || !keys.auth) {
          throw new Error('Push subscription no longer valid');
        }
        await meetingPushApi.enable(id, { endpoint: subscription.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }, csrf, signal, category);
        checkWriteSession(csrf, controller);
        if (!saved) {
          try {
            await rememberMeetingPushDevice(current, { id, endpoint: subscription.endpoint });
          }
          catch (error) {
            await meetingPushApi.disable(id, csrf, requestSignal(controller), category).catch(() => undefined);
            throw error;
          }
        }
      }
      catch (error) {
        if (!saved && !controller.signal.aborted) {
          await subscription.unsubscribe().catch(() => undefined);
        }
        throw error;
      }
    });
  }

  async function disableCategory(
    current: ServiceWorkerRegistration,
    category: NotificationPushCategory,
    csrf: string,
    controller: AbortController,
  ) {
    await withMeetingPushLock(current, async () => {
      checkWriteSession(csrf, controller);
      const device = await readMeetingPushDevice(current);
      if (!device) {
        return;
      }
      checkWriteSession(csrf, controller);
      await meetingPushApi.disable(device.id, csrf, requestSignal(controller), category);
      checkWriteSession(csrf, controller);
      const other = category === 'chat' ? 'reminders' : 'chat';
      const status = await meetingPushApi.status(device.id, requestSignal(controller), other).catch(() => undefined);
      checkWriteSession(csrf, controller);
      if (status?.enabled !== false) {
        await closePushNotifications(current, category);
        return;
      }
      const subscription = await current.pushManager.getSubscription().catch(() => null);
      checkWriteSession(csrf, controller);
      await forgetMeetingPushDevice(current).catch(() => undefined);
      if (subscription?.endpoint === device.endpoint) {
        await subscription.unsubscribe().catch(() => undefined);
      }
    });
  }

  async function change(category: NotificationPushCategory) {
    const current = registration;
    const publicKey = key;
    const session = browserSession?.profile.value;
    const status = state.value[category];
    if (!session || pending.value || refreshing.value) {
      return;
    }
    writeErrors.value[category] = undefined;
    if (status === 'loadError') {
      await refresh();
      return;
    }
    const enabling = status === 'disabled';
    if (!current || (enabling ? !publicKey : status !== 'enabled')) {
      return;
    }
    const controller = new AbortController();
    write = controller;
    pending.value = category;
    try {
      if (enabling && publicKey) {
        await enableCategory(current, publicKey, category, session.csrf_token, controller);
      }
      else {
        await disableCategory(current, category, session.csrf_token, controller);
      }
      checkWriteSession(session.csrf_token, controller);
      state.value[category] = enabling ? 'enabled' : publicKey ? 'disabled' : 'unavailable';
    }
    catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      if (enabling && Notification.permission === 'denied') {
        state.value = both('denied');
      }
      else {
        writeErrors.value[category] = error instanceof MeetingPushTimeout ? 'enableTimeout' : enabling ? 'enableError' : 'disableError';
      }
    }
    finally {
      if (write === controller) {
        write = undefined;
        pending.value = undefined;
      }
    }
  }

  function sessionChanged() {
    request?.abort();
    write?.abort();
    write = undefined;
    pending.value = undefined;
    registration = undefined;
    key = undefined;
    state.value = both('loading');
    writeErrors.value = {};
    void refresh();
  }

  onMounted(() => {
    mounted = true;
    if (pushSupported()) {
      navigator.serviceWorker.addEventListener('controllerchange', refresh);
      window.addEventListener('focus', refresh);
      document.addEventListener('visibilitychange', refresh);
      watch([
        () => browserSession?.profile.value?.id,
        () => browserSession?.profile.value?.csrf_token,
      ], sessionChanged, { flush: 'sync' });
    }
    void refresh();
  });
  onBeforeUnmount(() => {
    mounted = false;
    request?.abort();
    navigator.serviceWorker?.removeEventListener('controllerchange', refresh);
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', refresh);
  });
  return {
    state,
    pending,
    refreshing,
    writeErrors,
    change,
  };
}
