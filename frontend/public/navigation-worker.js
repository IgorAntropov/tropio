const scope = new URL(self.registration.scope);
const cacheName = `trulala-offline:${encodeURIComponent(scope.pathname)}`;
const tripCacheName = `trulala-offline-trips:${encodeURIComponent(scope.pathname)}`;
const pushCacheName = `trulala-push:${encodeURIComponent(scope.pathname)}`;
const pushDevice = new URL('notifications/push-device', scope).href;
const notificationCenter = new URL('notifications', scope).href;
const meetingPushPrefix = 'trip-meeting:';
const chatPushPrefix = 'chat-message:';
const offlineTripPath = new URL('offline/trips/487ae99b-9194-464b-bd75-5df3fc315188', scope).pathname;
const publicationId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const offlinePage = new URL('offline.html', scope).href;
const style = new URL('system-pages/screen.css', scope).href;
const logo = new URL('trulala-logo.svg', scope).href;
const radio = new URL('system-pages/radio.webp', scope).href;
const publicAssets = new Map([
  [style, { destination: 'style', type: 'text/css' }],
  [logo, { destination: 'image', type: 'image/svg+xml' }],
  [radio, { destination: 'image', type: 'image/webp' }],
]);

async function loadAsset(url, type) {
  const response = await fetch(url, { cache: 'reload', credentials: 'omit', redirect: 'error' });
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== type) {
    throw new Error('Offline asset unavailable');
  }
  return [url, response];
}

async function installPage() {
  const assets = await Promise.all(Array.from(publicAssets, ([url, asset]) => loadAsset(url, asset.type)));
  const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<title>Нет соединения · Тру-ла-ла</title><link rel="icon" href="data:,"><link rel="stylesheet" href="${style}"></head>
<body><div class="system-page">
<header class="system-page-bar"><a class="system-page-brand" href="${scope.pathname}" aria-label="Тру-ла-ла — на главную"><img src="${logo}" width="92" height="52" alt="Тру-ла-ла"></a></header>
<main class="system-page-panel"><section class="system-state system-state--page" aria-labelledby="offline-title">
<img class="system-state-art" src="${radio}" alt="" width="600" height="440">
<div class="system-state-copy"><h1 class="system-state-title" id="offline-title">Нет соединения</h1>
<p class="system-state-description">Проверь подключение к интернету и попробуй открыть страницу снова.</p></div>
<div class="system-state-actions"><a class="system-action system-action--primary" href="" onclick="location.reload();return false">Попробовать снова</a></div>
</section></main></div></body></html>`;
  const cache = await caches.open(cacheName);
  await Promise.all(assets.map(([url, response]) => cache.put(url, response)));
  await cache.put(offlinePage, new Response(html, {
    status: 503,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
      'referrer-policy': 'no-referrer',
    },
  }));
  await self.skipWaiting();
}

self.addEventListener('install', (event) => {
  event.waitUntil(installPage());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function isPushId(value) {
  return typeof value === 'string' && value.length === 36 && publicationId.test(value);
}

async function hasPushConsent(subscriptionId) {
  try {
    const device = await caches.match(pushDevice, { cacheName: pushCacheName });
    return (await device?.json())?.id === subscriptionId;
  }
  catch {
    return false;
  }
}

async function readPushStatus(path) {
  try {
    const status = new URL('/api/v1/notifications/push/' + path, scope);
    const response = await fetch(status.href, {
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(4_000),
    });
    if (response.ok) {
      return await response.json();
    }
  }
  catch {
    return undefined;
  }
}

async function pushDestination(kind, notificationId, subscriptionId) {
  if (kind === 'trip_meeting_reminder') {
    const status = await readPushStatus('subscriptions/' + subscriptionId);
    return status?.enabled === true ? { url: notificationCenter } : undefined;
  }
  const status = await readPushStatus('chat-messages/' + notificationId + '/' + subscriptionId);
  if (isPushId(status?.conversation_id)) {
    return {
      url: new URL('chats/' + status.conversation_id, scope).href,
      mediaKind: status.media_kind,
      attachmentKind: status.attachment_kind,
    };
  }
}

async function withActivePush(kind, notificationId, subscriptionId, action) {
  if (!isPushId(notificationId) || !isPushId(subscriptionId)) {
    return;
  }
  async function proceed() {
    if (!(await hasPushConsent(subscriptionId))) {
      return;
    }
    const destination = await pushDestination(kind, notificationId, subscriptionId);
    if (destination) {
      await action(destination);
    }
  }
  const locks = self.navigator?.locks;
  await (locks ? locks.request(pushCacheName, proceed) : proceed());
}

function chatPushText(mediaKind, attachmentKind) {
  if (attachmentKind === 'attachments') {
    return 'Вложения в беседе';
  }
  if (attachmentKind === 'location') {
    return 'Геопозиция в беседе';
  }
  switch (mediaKind) {
    case 'voice': return 'Голосовое сообщение';
    case 'video': return 'Круглое видео';
    default: return 'Новое сообщение в Тру-ла-ла';
  }
}

async function showPushNotification(data) {
  let payload;
  try {
    payload = data?.json();
  }
  catch {
    return;
  }
  const kind = payload?.kind;
  if (kind !== 'trip_meeting_reminder' && kind !== 'chat_message') {
    return;
  }
  const chat = kind === 'chat_message';
  const { id, subscription_id: subscriptionId } = payload;
  await withActivePush(kind, id, subscriptionId, async ({ mediaKind, attachmentKind }) => {
    const tag = (chat ? chatPushPrefix : meetingPushPrefix) + id;
    const displayed = chat ? await self.registration.getNotifications({ tag }).catch(() => []) : [];
    if (displayed.length || !(await hasPushConsent(subscriptionId))) {
      return;
    }
    const body = chat
      ? chatPushText(mediaKind, attachmentKind)
      : 'Напоминание о сборе. Открой уведомления, чтобы посмотреть подробности.';
    await self.registration.showNotification('Тру-ла-ла', {
      body,
      icon: new URL('trulala-192.png', scope).href,
      tag,
      data: { subscription_id: subscriptionId },
    });
  });
}

self.addEventListener('push', (event) => {
  event.waitUntil(showPushNotification(event.data));
});

async function openPushNotification(notification) {
  const chat = notification.tag.startsWith(chatPushPrefix);
  const prefix = chat ? chatPushPrefix : meetingPushPrefix;
  if (!notification.tag.startsWith(prefix)) {
    return;
  }
  notification.close();
  const kind = chat ? 'chat_message' : 'trip_meeting_reminder';
  const subscriptionId = notification.data?.subscription_id;
  await withActivePush(kind, notification.tag.slice(prefix.length), subscriptionId, async ({ url }) => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!(await hasPushConsent(subscriptionId))) {
      return;
    }
    const existing = windows.find(client => client.url === url);
    if (existing) {
      await existing.focus();
    }
    else {
      await self.clients.openWindow(url);
    }
  });
}

self.addEventListener('notificationclick', (event) => {
  event.waitUntil(openPushNotification(event.notification));
});

async function networkWithFallback(request, key) {
  try {
    return await fetch(request);
  }
  catch {
    return await caches.match(key, { cacheName }) ?? Response.error();
  }
}

async function savedTripDocument(request) {
  try {
    const cached = await caches.match(request.url, { cacheName: tripCacheName });
    const checksum = cached?.headers.get('x-tropio-offline-sha256') ?? '';
    if (cached?.status === 200
      && cached.headers.get('content-type')?.split(';')[0] === 'text/html'
      && publicationId.test(cached.headers.get('x-tropio-offline-publication') ?? '')
      && /^[a-f0-9]{64}$/.test(checksum)) {
      const buffer = await crypto.subtle.digest('SHA-256', await cached.clone().arrayBuffer());
      const computed = Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
      if (computed === checksum) {
        return cached;
      }
    }
  }
  catch {
    return networkWithFallback(request, offlinePage);
  }
  return networkWithFallback(request, offlinePage);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }
  if (publicAssets.get(request.url)?.destination === request.destination) {
    event.respondWith(networkWithFallback(request, request.url));
    return;
  }
  if (request.mode !== 'navigate' || request.destination !== 'document') {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) {
    return;
  }
  if (url.pathname === offlineTripPath && !url.search) {
    event.respondWith(savedTripDocument(request));
    return;
  }
  let path;
  try {
    path = decodeURIComponent(url.pathname.slice(scope.pathname.length));
  }
  catch {
    return;
  }
  if (/^(?:[_.@/]|(?:api|avatars|licenses|route-map|system-pages)(?:\/|$))/.test(path)
    || /\.[^/]+\/?$/.test(path) || url.searchParams.has('download')) {
    return;
  }
  event.respondWith(networkWithFallback(request, offlinePage));
});
