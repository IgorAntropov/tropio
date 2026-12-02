import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { friendInvitationReturnPath } from '../../../src/shared/session/friend-invitation-return';

const identityRoutes = new Set([
  'POST auth/login',
  'POST auth/register',
  'POST auth/resend-verification',
  'POST auth/verify-email',
  'POST auth/refresh',
  'POST auth/logout',
  'POST auth/request-password-reset',
  'POST auth/reset-password',
  'GET auth/oauth/registration',
  'POST auth/oauth/registration',
  'GET auth/registration-documents',
  'GET me',
  'PATCH me',
  'PATCH me/avatar',
  'GET avatar-assets',
  'GET admin/access',
  'GET admin/users',
]);

const editorRoutes = new Set([
  'GET feed',
  'GET feed/people',
  'POST feed/posts',
  'POST feed/media',
  'GET feed/stories',
  'POST feed/stories',
  'GET me/overview',
  'GET me/trips',
  'GET me/friends',
  'GET me/friends/incoming-count',
  'GET notifications',
  'GET notifications/email/preferences',
  'GET notifications/chat-email/preferences',
  'GET notifications/push',
  'GET conversations',
  'PATCH notifications/read',
  'PUT notifications/email/preferences',
  'PUT notifications/chat-email/preferences',
  'GET me/equipment',
  'POST me/equipment',
  'GET catalog/participation',
  'GET trips',
  'POST trips',
  'POST conversations/direct',
  'POST conversations/trip',
  'POST routing/calculate',
  'GET poi-categories',
  'GET pois',
  'POST pois',
]);

const routeTextCommandPath = /^PATCH routes\/[^/]+$/;
const draftRouteReadPath = /^GET routes\/[^/]+\/(?:route-view|scheme|geometry)$/;
const friendInvitationPaths = [
  /^GET trips\/[^/]+\/friend-invitation-candidates$/,
  /^POST trips\/[^/]+\/friend-invitations$/,
  /^DELETE trips\/[^/]+\/friend-invitations\/[^/]+$/,
  /^GET trip-friend-invitations\/[^/]+$/,
  /^POST trip-friend-invitations\/[^/]+\/response$/,
];
const conversationSendPath = /^POST conversations\/[^/]+\/messages$/u;
const conversationSearchPath = /^POST conversations\/(?:search|[^/]+\/messages\/search)$/u;
const conversationCoverPath = /^GET conversations\/[^/]+\/cover\/[^/]+$/u;
const editorPaths = [
  ...friendInvitationPaths,
  /^GET conversations\/[^/]+(?:\/(?:messages|details|message-authors|reactions|messages\/around\/[^/]+|messages\/[^/]+\/reactions))?$/u,
  conversationCoverPath,
  conversationSendPath,
  conversationSearchPath,
  /^PUT conversations\/[^/]+\/read$/u,
  /^PUT conversations\/[^/]+\/messages\/[^/]+\/reaction$/u,
  /^(PATCH|DELETE) feed\/posts\/[^/]+$/,
  /^GET feed\/media\/[^/]+$/,
  /^GET feed\/travel-media\/[^/]+\/[^/]+$/,
  /^DELETE feed\/stories\/[^/]+$/,
  /^PUT feed\/stories\/[^/]+\/seen$/,
  /^POST feed\/entries\/(?:post|trip|progress)\/[^/]+\/(?:views|reports)$/,
  /^(PUT|DELETE) feed\/entries\/(?:post|trip|progress)\/[^/]+\/like$/,
  /^(GET|POST) feed\/entries\/(?:post|trip|progress)\/[^/]+\/comments$/,
  /^(PATCH|DELETE) feed\/entries\/(?:post|trip|progress)\/[^/]+\/comments\/[^/]+$/,
  /^(PUT|DELETE) feed\/entries\/(?:post|trip|progress)\/[^/]+\/comments\/[^/]+\/like$/,
  /^(GET|POST) routes\/[^/]+\/media$/,
  /^GET routes\/[^/]+\/media\/[^/]+$/,
  /^POST trips\/[^/]+\/complete$/,
  /^(GET|PUT) trips\/[^/]+\/completion$/,
  /^GET me\/visiting\/[^/]+$/,
  /^(GET|PUT) me\/friend-requests\/with\/[^/]+$/,
  /^POST me\/friend-requests\/[^/]+\/[^/]+$/,
  /^PATCH notifications\/[^/]+\/read$/,
  /^(GET|PUT|DELETE) notifications\/push\/subscriptions\/[^/]+$/,
  /^GET notifications\/push\/chat-messages\/[^/]+\/[^/]+$/,
  /^GET trips\/[^/]+\/roster$/,
  /^PUT trips\/[^/]+\/roster\/[^/]+$/,
  /^(GET|POST) trips\/[^/]+\/invitation$/,
  /^DELETE trips\/[^/]+\/invitation\/[^/]+$/,
  /^GET trip-invitations\/[^/]+$/,
  /^POST trip-invitations\/[^/]+\/participation$/,
  /^(GET|PUT) me\/favorites\/[^/]+$/,
  /^POST trips\/[^/]+\/applications$/,
  /^PATCH trips\/[^/]+$/,
  /^POST trips\/[^/]+\/(?:publish|unpublish|archive)$/,
  /^GET trips\/[^/]+\/publication-operations\/[^/]+$/,
  /^GET trips\/[^/]+\/draft$/,
  /^GET trips\/[^/]+\/covers\/[^/]+$/,
  /^PUT days\/[^/]+\/route$/,
  /^(GET|PUT) routes\/[^/]+$/,
  draftRouteReadPath,
  routeTextCommandPath,
  /^POST routes\/[^/]+\/restore$/,
  /^POST tracks\/[^/]+\/split$/,
  /^GET pois\/[^/]+(?:\/media\/[^/]+)?$/,
];

const mediaPath = /^(?:pois\/[^/]+\/media|(?:catalog\/)?trips\/[^/]+\/covers)\/[^/]+$/;
const catalogPath = /^GET catalog\/trips(?:\/[^/]+(?:\/route-view|\/covers\/[^/]+|\/routes\/[^/]+\/(?:scheme|geometry|tracks\/[^/]+))?)?$/;
const privateMediaPath = /^(?:feed\/(?:media\/[^/]+|travel-media\/[^/]+\/[^/]+)|routes\/[^/]+\/media\/[^/]+)$/;
const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
const identityCookies = ['tropio_session', 'tropio_registration'];
const oauthCookies = ['tropio_session', 'tropio_oauth', 'tropio_oauth_registration'];
const identityResponseCookies = [...identityCookies, 'tropio_owner'];
const oauthResponseCookies = [...oauthCookies, 'tropio_owner'];
const oauthRedirectPath = /^GET auth\/oauth\/(yandex|mail|vk)\/(start|callback)$/;
const editorCookies = ['tropio_session'];
const localProxyAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function bodyLimit(methodPath: string) {
  if (methodPath === 'POST feed/media') {
    return 11 * 1024 * 1024;
  }
  if (/^POST routes\/[^/]+\/media$/.test(methodPath) || methodPath === 'POST trips' || methodPath === 'PATCH me' || /^PATCH trips\/[^/]+$/.test(methodPath)) {
    return 3 * 1024 * 1024;
  }
  if (routeTextCommandPath.test(methodPath)) {
    return 64 * 1024;
  }
  if (conversationSendPath.test(methodPath) || conversationSearchPath.test(methodPath)) {
    return 32 * 1024;
  }
  return /^POST trips\/[^/]+\/publish$/.test(methodPath) || /^PUT (?:days\/[^/]+\/route|routes\/[^/]+)$/.test(methodPath)
    ? 256 * 1024
    : 8 * 1024;
}

type Event = Parameters<typeof getRequestURL>[0];

function problem(event: Event, requestId: string, status: number, code: string, title: string) {
  setResponseStatus(event, status);
  setResponseHeader(event, 'content-type', 'application/problem+json');
  setResponseHeader(event, 'x-request-id', requestId);
  return {
    type: 'about:blank',
    title,
    status,
    code,
    request_id: requestId,
  };
}

async function boundedBody(event: Event, maxBodyBytes: number) {
  const request = event.node.req;
  if (Number(getRequestHeader(event, 'content-length')) > maxBodyBytes) {
    request.resume();
    return null;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;

  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.from(chunk);
    size += bytes.byteLength;
    if (size > maxBodyBytes) {
      request.resume();
      return null;
    }
    chunks.push(bytes);
  }
  return size ? new Uint8Array(Buffer.concat(chunks)) : undefined;
}

function safePath(path: string): string | null {
  try {
    const segments = path.split('/').map(segment => decodeURIComponent(segment));
    if (segments.some(segment => segment === '.' || segment === '..' || /[/\\]/.test(segment)
      || [...segment].some(character => character < ' ' || character.charCodeAt(0) === 127))) {
      return null;
    }
    return segments.map(segment => encodeURIComponent(segment)).join('/');
  }
  catch {
    return null;
  }
}

function safeOAuthLocation(location: string, choice: string, action: string) {
  if (action === 'callback') {
    return !!friendInvitationReturnPath(location)
      || (/^\/(?:login|register|feed|chats|map|profile|trips|catalog|invite|notifications)(?:[/?#]|$)/.test(location)
        && !/[\\\s]/.test(location));
  }
  const url = new URL(location);
  return url.origin === (choice === 'yandex' ? 'https://oauth.yandex.ru' : 'https://id.vk.ru')
    && !url.username && !url.password && url.pathname === '/authorize';
}

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  const method = getMethod(event);
  const [rawPath, rawQuery] = (event.node.req.url ?? '').split(/\?(.*)/s, 2);
  const path = rawPath?.startsWith('/api/v1/') ? rawPath.slice('/api/v1/'.length) : '';
  const incomingId = getRequestHeader(event, 'x-request-id');
  const requestId = incomingId && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(incomingId) ? incomingId : randomUUID();
  const methodPath = `${method} ${path}`;
  const oauthRedirect = methodPath.match(oauthRedirectPath);
  const oauth = Boolean(oauthRedirect || path === 'auth/oauth/registration');
  const draftRouteRead = draftRouteReadPath.test(methodPath);
  const participation = methodPath === 'GET catalog/participation';
  const adminUsers = methodPath === 'GET admin/users';
  const invitation = /^trips\/[^/]+\/invitation(?:\/|$)/.test(path) || path.startsWith('trip-invitations/')
    || friendInvitationPaths.some(pattern => pattern.test(methodPath));
  const social = /^me\/(?:friends(?:\/|$)|friend-requests\/)/.test(path);
  const routeMedia = /^routes\/[^/]+\/media(?:\/|$)/.test(path);
  const feed = path === 'feed' || path.startsWith('feed/');
  const tripCompletion = /^trips\/[^/]+\/completion$/.test(path);
  const notifications = path === 'notifications' || path.startsWith('notifications/');
  const conversations = path === 'conversations' || path.startsWith('conversations/');
  const account = feed || routeMedia || tripCompletion || notifications || conversations || path === 'me/overview' || path === 'me/trips' || path.startsWith('me/visiting/') || path.startsWith('me/favorites/') || /^trips\/[^/]+\/roster(?:\/|$)/.test(path) || invitation || social;
  if (account || draftRouteRead || adminUsers) {
    setResponseHeader(event, 'cache-control', 'private, no-store');
  }
  if (participation || account || draftRouteRead || adminUsers) {
    setResponseHeader(event, 'vary', 'Cookie');
  }
  if (invitation || oauth || adminUsers || notifications || conversations) {
    setResponseHeader(event, 'referrer-policy', 'no-referrer');
  }
  const avatarImage = /^GET users\/[^/]+\/avatars\/[^/]+$/.test(methodPath);
  const publicProfile = /^GET users\/[^/]+(?:\/overview)?$/.test(methodPath);
  const identity = identityRoutes.has(methodPath) || !!oauthRedirect || avatarImage || publicProfile;
  const catalog = methodPath === 'GET catalog/filter-options' || catalogPath.test(methodPath);
  const publicRead = catalog || avatarImage || publicProfile || methodPath === 'GET auth/registration-documents';
  if (!identity && !catalog && !editorRoutes.has(methodPath) && !editorPaths.some(pattern => pattern.test(methodPath))) {
    return problem(event, requestId, 404, 'NOT_FOUND', 'Not found');
  }
  const upstreamPath = safePath(path);
  if (upstreamPath === null) {
    return problem(event, requestId, 400, 'INVALID_REQUEST', 'Invalid request');
  }

  const config = useRuntimeConfig(event);
  const media = avatarImage || conversationCoverPath.test(methodPath) || mediaPath.test(path) || privateMediaPath.test(path);
  const accept = media ? imageTypes.join(', ') : 'application/json';
  const headers = new Headers({ 'accept': `${accept}, application/problem+json`, 'x-request-id': requestId });
  const allowedHeaders = publicRead || participation || ((invitation || notifications || conversations) && method === 'GET') ? [] : ['content-type', 'origin', 'x-csrf-token', ...(!identity ? ['idempotency-key'] : [])];
  for (const name of allowedHeaders) {
    const value = getRequestHeader(event, name);
    if (value) {
      headers.set(name, value);
    }
  }

  const cookieNames = publicRead ? [] : oauth ? oauthCookies : identity ? identityCookies : editorCookies;
  const cookies = cookieNames.flatMap((name) => {
    const value = getCookie(event, name);
    return value && /^[\w.-]{1,256}$/.test(value) ? [`${name}=${value}`] : [];
  });
  if (cookies.length) {
    headers.set('cookie', cookies.join('; '));
  }

  const peerIP = event.node.req.socket.remoteAddress;
  const forwardedIP = config.bffTrustProxy === true && peerIP && localProxyAddresses.has(peerIP)
    ? getRequestHeader(event, 'x-forwarded-for')
    : undefined;
  const clientIP = forwardedIP && isIP(forwardedIP) ? forwardedIP : getRequestIP(event);
  if (config.bffProxySecret && clientIP && isIP(clientIP)) {
    headers.set('x-tropio-proxy-secret', config.bffProxySecret);
    headers.set('x-tropio-client-ip', clientIP);
  }

  let body: Uint8Array<ArrayBuffer> | undefined;
  if (method !== 'GET') {
    const input = await boundedBody(event, bodyLimit(methodPath)).catch(() => null);
    if (input === null) {
      return problem(event, requestId, 400, 'INVALID_REQUEST', 'Invalid request');
    }
    body = input;
  }

  const unavailable = () => problem(event, requestId, 503, 'DEPENDENCY_UNAVAILABLE', identity ? 'Identity unavailable' : 'Editor unavailable');
  try {
    const url = new URL(`/api/v1/${upstreamPath}`, config.bffBaseUrl);
    if ((!identity || oauthRedirect || adminUsers) && rawQuery) {
      url.search = rawQuery;
    }
    const response = await fetch(url, {
      method,
      headers,
      body,
      redirect: oauthRedirect ? 'manual' : 'error',
      signal: AbortSignal.timeout(identity && !oauthRedirect ? 5000 : 20_000),
    });
    const type = response.headers.get('content-type');
    const mime = type?.split(';', 1)[0]?.trim().toLowerCase();
    const location = response.headers.get('location');
    const oauthRedirectResponse = response.status === 303 && oauthRedirect && location
      && safeOAuthLocation(location, oauthRedirect[1]!, oauthRedirect[2]!);
    if (!response.ok && !oauthRedirectResponse && mime !== 'application/problem+json') {
      await response.body?.cancel();
      return unavailable();
    }

    const image = media && response.ok;
    if (image && (!mime || !imageTypes.includes(mime) || !response.body)) {
      await response.body?.cancel();
      return unavailable();
    }
    const payload = image || oauthRedirectResponse || response.status === 204 || (identity && response.status === 202) ? null : await response.text();
    setResponseStatus(event, response.status);
    setResponseHeader(event, 'x-request-id', response.headers.get('x-request-id') ?? requestId);
    if (type) {
      setResponseHeader(event, 'content-type', type);
    }
    if (oauthRedirectResponse || (response.status === 202 && location && /^\/api\/v1\/trips\/[\da-f-]{36}\/publication-operations\/[\da-f-]{36}$/i.test(location))) {
      setResponseHeader(event, 'location', location);
    }
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter && /^\d+$/.test(retryAfter)) {
      setResponseHeader(event, 'retry-after', Number(retryAfter));
    }

    if (identity && !publicRead) {
      const setCookies = oauth ? oauthResponseCookies : identityResponseCookies;
      for (const cookie of response.headers.getSetCookie()) {
        if (setCookies.some(name => cookie.startsWith(`${name}=`))) {
          appendResponseHeader(event, 'set-cookie', cookie);
        }
      }
    }
    if (image && response.body) {
      setResponseHeader(event, 'x-content-type-options', 'nosniff');
      return sendStream(event, response.body);
    }
    if (payload === null) {
      return sendNoContent(event, response.status);
    }
    return send(event, payload);
  }
  catch {
    return unavailable();
  }
});
