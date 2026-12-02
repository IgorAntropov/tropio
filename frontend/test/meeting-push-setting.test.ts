import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import { ref } from 'vue';
import { useMeetingPush } from '../src/features/notification-center/model/meeting-push';
import { meetingPushApi } from '../src/shared/api/meeting-push';

const mocks = vi.hoisted(() => ({
  profile: { value: { id: 'traveler', csrf_token: 'csrf' } },
  status: vi.fn(),
  enable: vi.fn(),
  disable: vi.fn(),
  forget: vi.fn(),
  remember: vi.fn(),
  device: vi.fn(),
  subscribe: vi.fn(),
}));

vi.mock('#shared/pwa', () => import('../shared/pwa'));
vi.mock('@fsd/shared/api', () => ({
  browserSession: { profile: mocks.profile },
  meetingPushApi: {
    config: async () => ({ public_key: btoa(String.fromCharCode(4) + '\0'.repeat(64)) }),
    status: mocks.status,
    enable: mocks.enable,
    disable: mocks.disable,
  },
  sessionEvents: new EventTarget(),
}));
vi.mock('@fsd/shared/session', async () => ({
  MeetingPushTimeout: (await import('../src/shared/session/meeting-push-device')).MeetingPushTimeout,
  forgetMeetingPushDevice: mocks.forget,
  readMeetingPushDevice: mocks.device,
  rememberMeetingPushDevice: mocks.remember,
  subscribeMeetingPush: mocks.subscribe,
  closePushNotifications: async () => undefined,
  withMeetingPushLock: (_registration: unknown, action: () => Promise<unknown>) => action(),
}));

const origin = 'https://travel.test';
const endpoint = 'https://push.example/current';
const id = 'f47de559-44aa-424f-bb44-8082dd9a1210';

function openSetting(stored?: { id: string; endpoint: string }, reminders = false, chat = false) {
  vi.resetAllMocks();
  mocks.profile.value = { id: 'traveler', csrf_token: 'csrf' };
  mocks.device.mockResolvedValue(stored);
  mocks.forget.mockResolvedValue(undefined);
  mocks.status.mockImplementation(async (_id: string, _signal: AbortSignal, category?: string) =>
    ({ enabled: category === 'chat' ? chat : reminders }));
  const unsubscribe = vi.fn().mockResolvedValue(true);
  const subscription = { endpoint, unsubscribe, toJSON: () => ({ keys: { p256dh: 'public', auth: 'auth' } }) };
  mocks.subscribe.mockResolvedValue(subscription);
  const getSubscription = vi.fn().mockResolvedValue(subscription);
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
  await vi.waitFor(() => expect(setting.state.value.reminders).toBe('disabled'));
  expect(mocks.forget).not.toHaveBeenCalled();
  expect(mocks.status).not.toHaveBeenCalled();
  expect(getSubscription).not.toHaveBeenCalled();
  expect(unsubscribe).not.toHaveBeenCalled();
});

it('clears a stale local record without removing a newer browser endpoint', async () => {
  const { setting, unsubscribe } = openSetting({ id, endpoint: 'https://push.example/old' });
  await vi.waitFor(() => expect(setting.state.value.reminders).toBe('disabled'));
  expect(mocks.forget).toHaveBeenCalledOnce();
  expect(unsubscribe).not.toHaveBeenCalled();
});

it('removes the matching browser endpoint if the current session no longer owns the stored device', async () => {
  const { setting, unsubscribe } = openSetting({ id, endpoint });
  await vi.waitFor(() => expect(setting.state.value.reminders).toBe('disabled'));
  expect(mocks.status.mock.calls).toEqual([
    [id, expect.any(AbortSignal), 'reminders'],
    [id, expect.any(AbortSignal), 'chat'],
  ]);
  expect(mocks.forget).toHaveBeenCalledOnce();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it('enables chat on the same saved device and browser endpoint as active reminders', async () => {
  const { setting, unsubscribe } = openSetting({ id, endpoint }, true);
  await vi.waitFor(() => expect(setting.state.value).toEqual({ reminders: 'enabled', chat: 'disabled' }));
  const save = Promise.withResolvers<undefined>();
  mocks.enable.mockReturnValueOnce(save.promise);
  const change = setting.change('chat');
  await vi.waitFor(() => expect(mocks.enable).toHaveBeenCalledOnce());
  expect(setting.state.value.chat).toBe('disabled');
  expect(mocks.enable).toHaveBeenCalledExactlyOnceWith(
    id, { endpoint, keys: { p256dh: 'public', auth: 'auth' } }, 'csrf', expect.any(AbortSignal), 'chat',
  );
  expect(mocks.subscribe).not.toHaveBeenCalled();
  expect(mocks.remember).not.toHaveBeenCalled();
  expect(mocks.forget).not.toHaveBeenCalled();
  expect(unsubscribe).not.toHaveBeenCalled();
  save.resolve(undefined);
  await change;
  expect(setting.state.value).toEqual({ reminders: 'enabled', chat: 'enabled' });
});

it.each([
  ['reminders', 'chat'],
  ['chat', 'reminders'],
] as const)('disables %s while retaining the browser endpoint for %s', async (category, other) => {
  const { setting, unsubscribe } = openSetting({ id, endpoint }, true, true);
  await vi.waitFor(() => expect(setting.state.value).toEqual({ reminders: 'enabled', chat: 'enabled' }));
  await setting.change(category);
  expect(mocks.disable).toHaveBeenCalledExactlyOnceWith(id, 'csrf', expect.any(AbortSignal), category);
  expect(setting.state.value[category]).toBe('disabled');
  expect(setting.state.value[other]).toBe('enabled');
  expect(mocks.forget).not.toHaveBeenCalled();
  expect(unsubscribe).not.toHaveBeenCalled();
});

it('releases the browser endpoint when the last push category is disabled', async () => {
  const { setting, unsubscribe } = openSetting({ id, endpoint }, false, true);
  await vi.waitFor(() => expect(setting.state.value.chat).toBe('enabled'));
  await setting.change('chat');
  expect(setting.state.value).toEqual({ reminders: 'disabled', chat: 'disabled' });
  expect(mocks.forget).toHaveBeenCalledOnce();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it('preserves active reminders and the stored endpoint if enabling chat fails', async () => {
  const { setting, unsubscribe } = openSetting({ id, endpoint }, true);
  mocks.enable.mockRejectedValueOnce(new Error('Unavailable'));
  await vi.waitFor(() => expect(setting.state.value.reminders).toBe('enabled'));
  await setting.change('chat');
  expect(setting.state.value).toEqual({ reminders: 'enabled', chat: 'disabled' });
  expect(setting.writeErrors.value.chat).toBe('enableError');
  expect(mocks.forget).not.toHaveBeenCalled();
  expect(unsubscribe).not.toHaveBeenCalled();
});

it('retains the browser endpoint if the remaining category is unknown after a confirmed change', async () => {
  const { setting, unsubscribe } = openSetting({ id, endpoint }, false, true);
  await vi.waitFor(() => expect(setting.state.value.chat).toBe('enabled'));
  mocks.status.mockRejectedValueOnce(new Error('Unavailable'));
  await setting.change('chat');
  expect(setting.state.value.chat).toBe('disabled');
  expect(setting.writeErrors.value.chat).toBeUndefined();
  expect(mocks.forget).not.toHaveBeenCalled();
  expect(unsubscribe).not.toHaveBeenCalled();
});

it('drops a category change if the account switches while fetching the browser subscription', async () => {
  const { setting, getSubscription } = openSetting({ id, endpoint }, true);
  await vi.waitFor(() => expect(setting.state.value.reminders).toBe('enabled'));
  const reading = Promise.withResolvers<PushSubscription>();
  const existing = await getSubscription();
  getSubscription.mockReturnValueOnce(reading.promise);
  const change = setting.change('chat');
  mocks.profile.value = { id: 'someone-else', csrf_token: 'new-csrf' };
  reading.resolve(existing);
  await change;

  expect(mocks.enable).not.toHaveBeenCalled();
  expect(mocks.remember).not.toHaveBeenCalled();
  expect(setting.state.value.chat).toBe('disabled');
});

it('sends the chat query for chat mutations and keeps the original reminder URLs', async () => {
  const fetchRequest = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchRequest);
  fetchRequest.mockImplementation(async (_path, options) => options?.method === 'GET'
    ? Response.json({ enabled: false })
    : new Response(null, { status: 204 }));
  const signal = new AbortController().signal;
  const body = { endpoint, keys: { p256dh: 'public', auth: 'auth' } };
  await meetingPushApi.status(id, signal);
  await meetingPushApi.enable(id, body, 'csrf', signal);
  await meetingPushApi.disable(id, 'csrf', signal);
  await meetingPushApi.status(id, signal, 'chat');
  await meetingPushApi.enable(id, body, 'csrf', signal, 'chat');
  await meetingPushApi.disable(id, 'csrf', signal, 'chat');

  const path = '/api/v1/notifications/push/subscriptions/' + id;
  expect(fetchRequest.mock.calls.map(([url, options]) => [url, options?.method])).toEqual([
    [path, 'GET'],
    [path, 'PUT'],
    [path, 'DELETE'],
    [path + '?category=chat', 'GET'],
    [path + '?category=chat', 'PUT'],
    [path + '?category=chat', 'DELETE'],
  ]);
});
