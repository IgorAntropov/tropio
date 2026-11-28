import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import { ref } from 'vue';
import { useMeetingPush } from '../src/features/notification-center/model/meeting-push';

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  forget: vi.fn(),
  device: vi.fn(),
}));

vi.mock('#shared/pwa', () => import('../shared/pwa'));
vi.mock('@fsd/shared/api', () => ({
  browserSession: { profile: { value: { id: 'traveler', csrf_token: 'csrf' } } },
  meetingPushApi: { config: async () => ({ public_key: null }), status: mocks.status },
  sessionEvents: new EventTarget(),
}));
vi.mock('@fsd/shared/session', () => ({
  forgetMeetingPushDevice: mocks.forget,
  readMeetingPushDevice: mocks.device,
  withMeetingPushLock: (_registration: unknown, action: () => Promise<unknown>) => action(),
}));

const origin = 'https://travel.test';
const endpoint = 'https://push.example/current';
const id = 'f47de559-44aa-424f-bb44-8082dd9a1210';

function openSetting(stored?: { id: string; endpoint: string }) {
  vi.resetAllMocks();
  mocks.device.mockResolvedValue(stored);
  mocks.status.mockResolvedValue({ enabled: false });
  const unsubscribe = vi.fn().mockResolvedValue(true);
  const getSubscription = vi.fn().mockResolvedValue({ endpoint, unsubscribe });
  const registration = {
    scope: origin + '/',
    active: { scriptURL: origin + '/navigation-worker.js?build=build' },
    pushManager: { getSubscription },
  };
  const serviceWorker = Object.assign(new EventTarget(), { getRegistration: vi.fn().mockResolvedValue(registration) });
  const permission = { permission: 'granted' };
  vi.stubGlobal('Notification', permission);
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    isSecureContext: true,
    caches: {},
    Notification: permission,
    PushManager: {},
    location: { origin },
  }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('navigator', { serviceWorker });
  vi.stubGlobal('useRuntimeConfig', () => ({ app: { baseURL: '/', buildId: 'build' } }));
  vi.stubGlobal('ref', ref);
  vi.stubGlobal('watch', vi.fn());
  vi.stubGlobal('onBeforeUnmount', vi.fn());
  vi.stubGlobal('onMounted', (mount: () => void) => mount());
  return { setting: useMeetingPush(), getSubscription, unsubscribe };
}

afterEach(() => vi.unstubAllGlobals());

it('leaves a browser registration alone before another tab has saved its device record', async () => {
  const { setting, getSubscription, unsubscribe } = openSetting();
  await vi.waitFor(() => expect(setting.state.value).toBe('unavailable'));
  expect(mocks.forget).not.toHaveBeenCalled();
  expect(mocks.status).not.toHaveBeenCalled();
  expect(getSubscription).not.toHaveBeenCalled();
  expect(unsubscribe).not.toHaveBeenCalled();
});

it('clears a stale local record without removing a newer browser endpoint', async () => {
  const { setting, unsubscribe } = openSetting({ id, endpoint: 'https://push.example/old' });
  await vi.waitFor(() => expect(setting.state.value).toBe('unavailable'));
  expect(mocks.forget).toHaveBeenCalledOnce();
  expect(unsubscribe).not.toHaveBeenCalled();
});

it('removes the matching browser endpoint if the current session no longer owns the stored device', async () => {
  const { setting, unsubscribe } = openSetting({ id, endpoint });
  await vi.waitFor(() => expect(setting.state.value).toBe('unavailable'));
  expect(mocks.status).toHaveBeenCalledExactlyOnceWith(id, expect.any(AbortSignal));
  expect(mocks.forget).toHaveBeenCalledOnce();
  expect(unsubscribe).toHaveBeenCalledOnce();
});
