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

function worker() {
  type Event = { data?: unknown; notification?: unknown; waitUntil: (result: Promise<void>) => void };
  const handlers = new Map<string, (event: Event) => void>();
  const match = vi.fn();
  const network = vi.fn().mockImplementation(async () => Response.json({ enabled: true }));
  const showNotification = vi.fn();
  const close = vi.fn();
  const matchAll = vi.fn().mockResolvedValue([]);
  const openWindow = vi.fn();
  runInNewContext(script, {
    URL,
    AbortSignal,
    fetch: network,
    caches: { match },
    self: {
      registration: { scope, showNotification },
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
