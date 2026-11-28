import { pwaScope } from '#shared/pwa';
import {
  browserSession,
  meetingPushApi,
  sessionEvents,
} from '@fsd/shared/api';
import {
  forgetMeetingPushDevice,
  MeetingPushTimeout,
  readMeetingPushDevice,
  rememberMeetingPushDevice,
  subscribeMeetingPush,
  withMeetingPushLock,
} from '@fsd/shared/session';

type State = 'loading' | 'enabled' | 'disabled' | 'denied' | 'unsupported' | 'unavailable' | 'loadError';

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
  const state = ref<State>('loading');
  const pending = ref(false);
  const refreshing = ref(false);
  const writeError = ref<'enableError' | 'disableError' | 'enableTimeout'>();
  let request: AbortController | undefined;
  let registration: ServiceWorkerRegistration | undefined;
  let key: Uint8Array<ArrayBuffer> | undefined;
  let mounted = false;

  async function refresh() {
    if (!mounted || pending.value || document.visibilityState === 'hidden') {
      return;
    }
    if (!pushSupported()) {
      state.value = 'unsupported';
      return;
    }
    const session = browserSession?.profile.value;
    if (!session) {
      return;
    }
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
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
        state.value = 'loadError';
        return;
      }
      const permission = Notification.permission;
      const publicKey = result.public_key ? decodeKey(result.public_key) : undefined;
      const active = await withMeetingPushLock(current, async () => {
        signal.throwIfAborted();
        const device = await readMeetingPushDevice(current);
        if (!device) {
          return false;
        }
        const subscription = await current.pushManager.getSubscription();
        const matchingSubscription = subscription?.endpoint === device.endpoint ? subscription : undefined;
        if (matchingSubscription && permission === 'granted'
          && (await meetingPushApi.status(device.id, signal)).enabled) {
          return true;
        }
        signal.throwIfAborted();
        await forgetMeetingPushDevice(current);
        await matchingSubscription?.unsubscribe();
        return false;
      });
      signal.throwIfAborted();
      registration = current;
      key = publicKey;
      state.value = active ? 'enabled' : permission === 'denied' ? 'denied' : publicKey ? 'disabled' : 'unavailable';
    }
    catch {
      if (!controller.signal.aborted) {
        state.value = 'loadError';
      }
    }
    finally {
      if (request === controller) {
        request = undefined;
        refreshing.value = false;
      }
    }
  }

  async function change() {
    const current = registration;
    const publicKey = key;
    const session = browserSession?.profile.value;
    const enabling = state.value === 'disabled';
    if (state.value === 'loadError') {
      writeError.value = undefined;
      await refresh();
      return;
    }
    if (!current || !session || pending.value || refreshing.value || (!enabling && state.value !== 'enabled')) {
      return;
    }
    pending.value = true;
    writeError.value = undefined;
    const sameSession = () => browserSession?.profile.value?.csrf_token === session.csrf_token;
    try {
      if (enabling && publicKey) {
        const subscription = await subscribeMeetingPush(current, publicKey);
        await withMeetingPushLock(current, async () => {
          const signal = AbortSignal.timeout(10_000);
          const { csrf_token: csrf } = session;
          if (!sameSession()) {
            return;
          }
          if ((await current.pushManager.getSubscription())?.endpoint !== subscription.endpoint) {
            throw new Error('Browser push subscription changed');
          }
          const existing = await readMeetingPushDevice(current);
          if (existing?.endpoint === subscription.endpoint && (await meetingPushApi.status(existing.id, signal)).enabled) {
            return;
          }
          const id = crypto.randomUUID();
          try {
            const { keys } = subscription.toJSON();
            if (!sameSession() || !keys?.p256dh || !keys.auth) {
              throw new Error('Push subscription no longer valid');
            }
            await meetingPushApi.enable(id, { endpoint: subscription.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }, csrf, signal);
            try {
              await rememberMeetingPushDevice(current, { id, endpoint: subscription.endpoint });
            }
            catch (error) {
              await meetingPushApi.disable(id, csrf, AbortSignal.timeout(10_000)).catch(() => undefined);
              throw error;
            }
          }
          catch (error) {
            await subscription.unsubscribe().catch(() => undefined);
            throw error;
          }
        });
      }
      else {
        await withMeetingPushLock(current, async () => {
          if (!sameSession()) {
            return;
          }
          const device = await readMeetingPushDevice(current);
          if (device) {
            await meetingPushApi.disable(device.id, session.csrf_token, AbortSignal.timeout(10_000));
          }
          await forgetMeetingPushDevice(current);
          await current.pushManager.getSubscription().then(subscription => subscription?.unsubscribe()).catch(() => undefined);
        });
      }
      if (sameSession()) {
        state.value = enabling ? 'enabled' : publicKey ? 'disabled' : 'unavailable';
      }
    }
    catch (error) {
      if (!sameSession()) {
        return;
      }
      if (enabling && Notification.permission === 'denied') {
        state.value = 'denied';
      }
      else {
        writeError.value = error instanceof MeetingPushTimeout ? 'enableTimeout' : enabling ? 'enableError' : 'disableError';
      }
    }
    finally {
      pending.value = false;
      if (!sameSession()) {
        void refresh();
      }
    }
  }

  function sessionChanged() {
    request?.abort();
    registration = undefined;
    key = undefined;
    state.value = 'loading';
    writeError.value = undefined;
    void refresh();
  }

  onMounted(() => {
    mounted = true;
    if (pushSupported()) {
      navigator.serviceWorker.addEventListener('controllerchange', refresh);
      window.addEventListener('focus', refresh);
      document.addEventListener('visibilitychange', refresh);
      sessionEvents.addEventListener('changed', sessionChanged);
      sessionEvents.addEventListener('expired', sessionChanged);
      watch(() => browserSession?.profile.value?.id, refresh);
    }
    void refresh();
  });
  onBeforeUnmount(() => {
    mounted = false;
    request?.abort();
    navigator.serviceWorker?.removeEventListener('controllerchange', refresh);
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', refresh);
    sessionEvents.removeEventListener('changed', sessionChanged);
    sessionEvents.removeEventListener('expired', sessionChanged);
  });
  return {
    state,
    pending,
    refreshing,
    writeError,
    change,
  };
}
