import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {
  expect,
  it,
  vi,
} from 'vitest';

const script = readFileSync(new URL('../public/navigation-worker.js', import.meta.url), 'utf8');
const scope = 'https://travel.test/tropio/';
const subscriptionId = 'f47de559-44aa-424f-bb44-8082dd9a1210';
const notificationId = '9343598a-9a84-4dfc-bfd2-6c1614b42502';
const payload = { kind: 'trip_meeting_reminder', id: notificationId, subscription_id: subscriptionId };
const chatTag = 'chat-message:' + notificationId;
const chatPayload = { ...payload, kind: 'chat_message' };
const conversationId = '1c58774c-5be2-44d5-aa3b-42497bee1680';
const chatCheck = 'https://travel.test/api/v1/notifications/push/chat-messages/' + notificationId + '/' + subscriptionId;

function worker() {
  type Event = { data?: unknown; notification?: unknown; waitUntil: (result: Promise<void>) => void };
  const handlers = new Map<string, (event: Event) => void>();
  const match = vi.fn();
  const network = vi.fn().mockImplementation(async () => Response.json({ enabled: true }));
  const showNotification = vi.fn();
  const getNotifications = vi.fn().mockResolvedValue([]);
  const close = vi.fn();
  const matchAll = vi.fn().mockResolvedValue([]);
  const openWindow = vi.fn();
  runInNewContext(script, {
    URL,
    AbortSignal,
    fetch: network,
    caches: { match },
    self: {
      registration: { scope, showNotification, getNotifications },
      clients: { matchAll, openWindow },
      addEventListener: (name: string, callback: (event: Event) => void) => handlers.set(name, callback),
    },
  });
  function push(json: () => unknown) {
    return new Promise<void>((waitUntil) => {
      handlers.get('push')!({ data: { json }, waitUntil });
    });
  }
  function click(data: unknown, tag = 'trip-meeting:' + notificationId) {
    return new Promise<void>((waitUntil) => {
      handlers.get('notificationclick')!({ notification: { data, close, tag }, waitUntil });
    });
  }
  function optedIn(id = subscriptionId) {
    match.mockImplementation(async () => new Response(JSON.stringify({ id, endpoint: 'https://push.example/endpoint' })));
  }
  return {
    push,
    click,
    optedIn,
    match,
    showNotification,
    getNotifications,
    close,
    matchAll,
    openWindow,
    network,
  };
}

it('shows a generic meeting reminder with no open app window', async () => {
  const { push, optedIn, match, showNotification, matchAll, network } = worker();
  optedIn();
  await push(() => ({ ...payload, trip_title: 'Частные детали поездки' }));
  expect(match).toHaveBeenCalledWith(scope + 'notifications/push-device', { cacheName: 'trulala-push:%2Ftropio%2F' });
  expect(network).toHaveBeenCalledExactlyOnceWith(
    'https://travel.test/api/v1/notifications/push/subscriptions/' + subscriptionId,
    expect.objectContaining({ credentials: 'same-origin', cache: 'no-store', redirect: 'error' }),
  );
  expect(showNotification).toHaveBeenCalledExactlyOnceWith('Тру-ла-ла', {
    body: 'Напоминание о сборе. Открой уведомления, чтобы посмотреть подробности.',
    icon: scope + 'trulala-192.png',
    tag: 'trip-meeting:' + notificationId,
    data: { subscription_id: subscriptionId },
  });
  expect(matchAll).not.toHaveBeenCalled();
});

it('discards malformed, disabled and superseded deliveries', async () => {
  const { push, optedIn, showNotification } = worker();
  await push(() => payload);
  optedIn('0337b01e-4f61-466d-8fcf-6ac1e11b2d27');
  await push(() => payload);
  optedIn();
  await push(() => ({ ...payload, id: 1 }));
  await push(() => ({ ...payload, kind: 'unknown' }));
  await push(() => {
    throw new SyntaxError();
  });
  expect(showNotification).not.toHaveBeenCalled();
});

it('opens the scoped center and ignores URLs supplied in notification data', async () => {
  const { click, optedIn, openWindow, matchAll, close } = worker();
  optedIn();
  await click({ subscription_id: subscriptionId, url: 'https://elsewhere.test' });
  expect(close).toHaveBeenCalledOnce();
  expect(openWindow).toHaveBeenCalledExactlyOnceWith(scope + 'notifications');
  const focus = vi.fn();
  const navigate = vi.fn();
  matchAll.mockResolvedValue([{ url: scope + 'feed', navigate }, { url: scope + 'notifications', focus }]);
  await click({ subscription_id: subscriptionId });
  expect(focus).toHaveBeenCalledOnce();
  expect(navigate).not.toHaveBeenCalled();
  expect(openWindow).toHaveBeenCalledOnce();
});

it('ignores clicks from a previous subscription', async () => {
  const { click, optedIn, openWindow, close } = worker();
  optedIn('0337b01e-4f61-466d-8fcf-6ac1e11b2d27');
  await click({ subscription_id: subscriptionId });
  expect(close).toHaveBeenCalledOnce();
  expect(openWindow).not.toHaveBeenCalled();
});

it('hides a saved subscription after the browser cookie changes to another session', async () => {
  const { push, click, optedIn, network, showNotification, openWindow } = worker();
  optedIn();
  network.mockImplementation(async () => Response.json({ enabled: false }));
  await push(() => payload);
  await click({ subscription_id: subscriptionId });
  expect(network).toHaveBeenCalledTimes(2);
  expect(showNotification).not.toHaveBeenCalled();
  expect(openWindow).not.toHaveBeenCalled();
});

it('rechecks consent after a status read and drops delivery if disabled during the request', async () => {
  const { push, optedIn, match, network, showNotification } = worker();
  optedIn();
  const status = Promise.withResolvers<Response>();
  network.mockReturnValueOnce(status.promise);
  const delivery = push(() => payload);
  await vi.waitFor(() => expect(network).toHaveBeenCalledOnce());
  match.mockResolvedValue(undefined);
  status.resolve(Response.json({ enabled: true }));
  await delivery;
  expect(showNotification).not.toHaveBeenCalled();
});

it('shows a chat push with a stable tag and no conversation details after a successful check', async () => {
  const { push, optedIn, network, showNotification, getNotifications } = worker();
  optedIn();
  network.mockImplementation(async () => Response.json({ conversation_id: conversationId }));
  await push(() => ({ ...chatPayload, text: 'Частный текст', title: 'Частная беседа' }));
  expect(network).toHaveBeenCalledExactlyOnceWith(
    chatCheck,
    expect.objectContaining({ credentials: 'same-origin', cache: 'no-store', redirect: 'error' }),
  );
  expect(showNotification).toHaveBeenCalledExactlyOnceWith('Тру-ла-ла', {
    body: 'Новое сообщение в Тру-ла-ла',
    icon: scope + 'trulala-192.png',
    tag: chatTag,
    data: { subscription_id: subscriptionId },
  });
  getNotifications.mockResolvedValue([{ tag: chatTag }]);
  await push(() => chatPayload);
  expect(showNotification).toHaveBeenCalledOnce();
});

it.each([
  ['voice', 'Голосовое сообщение'],
  ['video', 'Круглое видео'],
  ['other', 'Новое сообщение в Тру-ла-ла'],
  ['constructor', 'Новое сообщение в Тру-ла-ла'],
])('shows safe chat push text for %s based on the verified session response', async (kind, body) => {
  const { push, optedIn, network, showNotification } = worker();
  optedIn();
  network.mockImplementation(async () => Response.json({ conversation_id: conversationId, media_kind: kind }));
  await push(() => ({ ...chatPayload, text: 'Частный текст', media_kind: 'video' }));
  expect(showNotification).toHaveBeenCalledExactlyOnceWith('Тру-ла-ла', expect.objectContaining({ body }));
});

it.each([
  ['attachments', 'Вложения в беседе'],
  ['location', 'Геопозиция в беседе'],
])('uses a safe label for %s without exposing filenames or coordinates', async (kind, body) => {
  const { push, optedIn, network, showNotification } = worker();
  optedIn();
  network.mockImplementation(async () => Response.json({
    conversation_id: conversationId,
    attachment_kind: kind,
    name: 'План.pdf',
    location: { latitude: 56.47, longitude: 84.95 },
  }));
  await push(() => ({ ...chatPayload, text: 'Частный текст' }));
  expect(showNotification).toHaveBeenCalledExactlyOnceWith('Тру-ла-ла', expect.objectContaining({ body }));
});

it('revalidates chat pushes on click and uses only the returned scoped conversation UUID', async () => {
  const { click, optedIn, network, close, openWindow, matchAll } = worker();
  optedIn();
  network.mockImplementation(async () => Response.json({ conversation_id: conversationId }));
  await click({ subscription_id: subscriptionId, url: 'https://elsewhere.test' }, chatTag);
  expect(network).toHaveBeenCalledExactlyOnceWith(chatCheck, expect.any(Object));
  expect(close).toHaveBeenCalledOnce();
  expect(openWindow).toHaveBeenCalledExactlyOnceWith(scope + 'chats/' + conversationId);

  const focus = vi.fn();
  matchAll.mockResolvedValue([{ url: scope + 'chats/' + conversationId, focus }]);
  await click({ subscription_id: subscriptionId }, chatTag);
  expect(focus).toHaveBeenCalledOnce();
  expect(openWindow).toHaveBeenCalledOnce();

  network.mockImplementation(async () => new Response(null, { status: 404 }));
  await click({ subscription_id: subscriptionId }, chatTag);
  expect(focus).toHaveBeenCalledOnce();
  expect(openWindow).toHaveBeenCalledOnce();
});

it('drops chat push checks for invalid IDs and rejects invalid conversation destinations', async () => {
  const { push, click, optedIn, network, showNotification, openWindow } = worker();
  optedIn();
  await push(() => ({ ...chatPayload, subscription_id: '../other' }));
  await click({ subscription_id: subscriptionId }, 'chat-message:../other');
  expect(network).not.toHaveBeenCalled();
  network.mockImplementation(async () => Response.json({ conversation_id: '//elsewhere.test' }));
  await push(() => chatPayload);
  await click({ subscription_id: subscriptionId }, chatTag);
  expect(network).toHaveBeenCalledTimes(2);
  expect(showNotification).not.toHaveBeenCalled();
  expect(openWindow).not.toHaveBeenCalled();
});

it('drops delivery if the saved session changes while checking for an existing chat notification', async () => {
  const { push, optedIn, network, showNotification, getNotifications } = worker();
  optedIn();
  network.mockImplementation(async () => Response.json({ conversation_id: conversationId }));
  const displayed = Promise.withResolvers<Notification[]>();
  getNotifications.mockReturnValueOnce(displayed.promise);
  const delivery = push(() => chatPayload);
  await vi.waitFor(() => expect(getNotifications).toHaveBeenCalledOnce());
  optedIn('0337b01e-4f61-466d-8fcf-6ac1e11b2d27');
  displayed.resolve([]);
  await delivery;
  expect(showNotification).not.toHaveBeenCalled();
});
