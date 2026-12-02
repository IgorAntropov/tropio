import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  forgetMeetingPushOnSessionChange,
  MeetingPushTimeout,
  subscribeMeetingPush,
} from '../src/shared/session/meeting-push-device';

function browser() {
  const subscribe = vi.fn<() => Promise<PushSubscription>>();
  const unsubscribe = vi.fn().mockResolvedValue(true);
  const subscription = { endpoint: 'https://push.example/token', unsubscribe } as unknown as PushSubscription;
  const getSubscription = vi.fn().mockResolvedValue(subscription);
  const registration = { scope: 'https://travel.test/', pushManager: { subscribe, getSubscription } } as unknown as ServiceWorkerRegistration;
  vi.stubGlobal('caches', { match: vi.fn().mockResolvedValue(undefined) });
  vi.stubGlobal('navigator', {});
  return {
    registration,
    subscribe,
    subscription,
    unsubscribe,
  };
}

function signedInBrowser(matches: boolean) {
  const { registration, subscription, unsubscribe } = browser();
  const close = vi.fn();
  const closeChat = vi.fn();
  const unrelated = vi.fn();
  const remove = vi.fn().mockResolvedValue(true);
  const request = vi.fn((_name: string, locked: () => Promise<unknown>) => locked());
  Object.assign(registration, {
    active: { scriptURL: registration.scope + 'navigation-worker.js?build=build' },
    getNotifications: vi.fn().mockResolvedValue([
      { tag: 'trip-meeting:reminder', close },
      { tag: 'chat-message:message', close: closeChat },
      { tag: 'unrelated', close: unrelated },
    ]),
  });
  const savedEndpoint = matches ? subscription.endpoint : 'https://push.example/previous';
  vi.stubGlobal('caches', {
    delete: remove,
    match: vi.fn().mockResolvedValue(Response.json({
      id: '9343598a-9a84-4dfc-bfd2-6c1614b42502',
      endpoint: savedEndpoint,
    })),
  });
  vi.stubGlobal('navigator', {
    locks: { request },
    serviceWorker: { getRegistration: vi.fn().mockResolvedValue(registration) },
  });
  return {
    close,
    closeChat,
    remove,
    request,
    unrelated,
    unsubscribe,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('ends the visible wait and discards a late browser registration without enabling deliveries', async () => {
  vi.useFakeTimers();
  const { registration, subscribe, subscription, unsubscribe } = browser();
  const deferred = Promise.withResolvers<PushSubscription>();
  subscribe.mockReturnValueOnce(deferred.promise);
  const result = expect(subscribeMeetingPush(registration, new Uint8Array(65))).rejects.toBeInstanceOf(MeetingPushTimeout);
  await vi.advanceTimersByTimeAsync(30_000);
  await result;
  deferred.resolve(subscription);
  await vi.advanceTimersByTimeAsync(0);
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it('leaves a browser registration in place when it also resolves a newer attempt', async () => {
  vi.useFakeTimers();
  const { registration, subscribe, subscription, unsubscribe } = browser();
  const deferred = Promise.withResolvers<PushSubscription>();
  subscribe.mockReturnValue(deferred.promise);
  const first = expect(subscribeMeetingPush(registration, new Uint8Array(65))).rejects.toBeInstanceOf(MeetingPushTimeout);
  await vi.advanceTimersByTimeAsync(30_000);
  await first;
  const second = subscribeMeetingPush(registration, new Uint8Array(65));
  deferred.resolve(subscription);
  await expect(second).resolves.toBe(subscription);
  await vi.advanceTimersByTimeAsync(0);
  expect(unsubscribe).not.toHaveBeenCalled();
});

it('releases the saved browser endpoint on session change and clears consent even if unsubscribe fails', async () => {
  const { close, closeChat, remove, request, unrelated, unsubscribe } = signedInBrowser(true);
  unsubscribe.mockRejectedValueOnce(new Error('Browser unsubscribe failed'));
  await expect(forgetMeetingPushOnSessionChange()).resolves.toBeUndefined();
  expect(request).toHaveBeenCalledExactlyOnceWith('trulala-push:%2F', expect.any(Function));
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(remove).toHaveBeenCalledExactlyOnceWith('trulala-push:%2F');
  expect(close).toHaveBeenCalledOnce();
  expect(closeChat).toHaveBeenCalledOnce();
  expect(unrelated).not.toHaveBeenCalled();
});

it('does not release a different browser endpoint during session cleanup', async () => {
  const { close, remove, unsubscribe } = signedInBrowser(false);
  await forgetMeetingPushOnSessionChange();
  expect(remove).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(unsubscribe).not.toHaveBeenCalled();
});
