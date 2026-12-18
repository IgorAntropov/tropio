import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { friendInvitationReturnPath } from '../../../src/shared/session/friend-invitation-return';
import { poiAuthorSubscriptionReturnPath } from '../../../src/shared/session/poi-author-subscription-return';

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

const accountDeletionConfirmation = 'POST me/deletion';
const accountDeletionStatus = 'POST account-deletion/status';
const accountDeletionRoutes = new Set(['POST me/deletion-preview', accountDeletionConfirmation, accountDeletionStatus]);

const aiDialogPost = 'POST ai/dialog/interpret';
const aiAvoidBordersPost = 'POST ai/preview/avoid-borders';
const aiPreviewPost = 'POST ai/preview';
const aiRoadTripPost = 'POST ai/preview/road-trip';
const aiPreviewPlacesPost = 'POST ai/preview/places';
const aiRecalculatePost = 'POST ai/preview/recalculate';
const aiConfirmationPost = 'POST ai/preview/confirm';

const editorRoutes = new Set([
  aiPreviewPost,
  aiRoadTripPost,
  aiPreviewPlacesPost,
  aiDialogPost,
  aiAvoidBordersPost,
  aiRecalculatePost,
  aiConfirmationPost,
  'GET feed',
  'GET feed/people',
  'GET admin/feed-comment-reports',
  'GET admin/feed-entry-reports',
  'GET admin/poi-comment-reports',
  'GET admin/trip-review-reports',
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
  'GET notifications/poi-activity/preferences',
  'GET notifications/poi-author-subscriptions/preferences',
  'GET notifications/push',
  'GET conversations',
  'PATCH notifications/read',
  'PUT notifications/email/preferences',
  'PUT notifications/chat-email/preferences',
  'PUT notifications/poi-activity/preferences',
  'PUT notifications/poi-author-subscriptions/preferences',
  'GET me/equipment',
  'POST me/equipment',
  'GET catalog/participation',
  'GET trips',
  'POST trips',
  'GET organizations',
  'POST admin/organizations',
  'POST conversations/direct',
  'POST conversations/trip',
  'POST routing/calculate',
  'GET poi-categories',
  'GET pois',
  'GET pois/search',
  'POST pois',
  'POST pois/duplicate-check',
]);

const routeTextCommandPath = /^PATCH routes\/[^/]+$/;
const routeMergeCommandPath = /^POST routes\/[^/]+\/merge$/;
const routeReorderCommandPath = /^POST routes\/[^/]+\/reorder(?:\/preview)?$/;
const routeGapConnectionPath = /^POST routes\/[^/]+\/connect-gap$/;
const routeElevationPath = /^POST routes\/[^/]+\/recalculate-elevation$/;
const draftCopyPath = /^POST (?:routes|trips)\/[^/]+\/copy$/;
const routeFileWritePath = /^POST (?:route-files\/preview|routes\/[^/]+\/file-import)$/u;
const routeFileExportPath = /^GET routes\/[^/]+\/file-export$/u;
const poiReplacementPath = /^POST trips\/[^/]+\/poi-replacements(?:\/preview|\/[^/]+\/undo)?$/u;
const poiDuplicateModerationPath = /^(?:GET poi-duplicate-(?:reports\/[^/]+|cases(?:\/[^/]+)?)|POST poi-duplicate-(?:reports|cases\/[^/]+\/decisions))$/u;
const poiReportPath = /^(?:GET poi-(?:reports\/[^/]+|report-cases(?:\/[^/]+)?)|POST (?:pois\/[^/]+\/reports|poi-report-cases\/[^/]+\/decisions))$/u;
const poiReportPhotoPath = /^POST poi-report-cases\/[^/]+\/evidence\/photos\/[^/]+\/view$/u;
const publicPoiAuthorPath = /^GET poi-publications\/author\/[^/]+$/u;
const poiPublicationPath = /^(?:GET poi-publications|(?:GET|PUT) pois\/[^/]+\/publication|POST pois\/[^/]+\/publication\/(?:duplicate-check|submit|decide|withdraw|cancel|draft-media)|(?:GET|DELETE) pois\/[^/]+\/publication\/draft-media\/[^/]+)$/u;
const poiPublicationPhoto = /^GET pois\/[^/]+\/publication\/draft-media\/[^/]+$/u;
const poiDiscussionPath = /^(?:GET pois\/[^/]+\/discussion|(?:PUT|DELETE) pois\/[^/]+\/like|POST pois\/[^/]+\/comments|(?:GET|PATCH|DELETE) pois\/[^/]+\/comments\/[^/]+|POST pois\/[^/]+\/comments\/[^/]+\/reports)$/u;
const poiRatingPath = /^(?:GET|PUT) (?:trips\/[^/]+\/)?pois\/[^/]+\/rating$/u;
const poiSavesPath = /^(?:GET me\/saved-pois(?:\/[^/]+)?|PUT me\/saved-pois\/[^/]+)$/u;
const poiCollectionsPath = /^(?:(?:GET|POST) me\/poi-collections|(?:PATCH|DELETE) me\/poi-collections\/[^/]+|GET me\/poi-collections\/[^/]+\/places|(?:PUT|DELETE) me\/poi-collections\/[^/]+\/places\/[^/]+)$/u;
const poiAuthorSubscriptionsPath = /^(?:GET me\/poi-author-subscriptions|(?:GET|PUT) me\/poi-author-subscriptions\/[^/]+)$/u;
const publicPoiCountPath = /^GET pois\/[^/]+\/(?:save-count|trip-use-count)$/u;
const poiViewsPath = /^(?:GET me\/poi-view-counts|POST pois\/[^/]+\/views)$/u;
const poiStatisticsPath = /^GET me\/pois\/[^/]+\/statistics$/u;
const placeSearchPath = /^GET trips\/[^/]+\/place-search(?:\/pois\/[^/]+)?$/u;
const organizationTemplateCommandPath = /^(?:POST organizations\/[^/]+\/templates|PATCH organizations\/[^/]+\/templates\/[^/]+)$/u;
const departureChangeConfirmationPath = /^POST organizations\/[^/]+\/templates\/[^/]+\/departures\/[^/]+\/changes$/u;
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
const conversationMediaUploadPath = /^PUT conversations\/[^/]+\/media\/[^/]+$/u;
const conversationMediaReadPath = /^GET conversations\/[^/]+\/messages\/[^/]+\/media\/[^/]+$/u;
const conversationAttachmentUploadPath = /^PUT conversations\/[^/]+\/attachments\/[^/]+$/u;
const conversationAttachmentReadPath = /^GET conversations\/[^/]+\/messages\/[^/]+\/attachments\/[^/]+$/u;
const checkoutPaths = [
  /^GET trips\/[^/]+\/order$/u,
  /^POST trips\/[^/]+\/orders$/u,
  /^GET orders\/[^/]+$/u,
  /^POST orders\/[^/]+\/(?:test-payment|cancel)$/u,
];
const partnerVerificationPaths = [
  /^PUT admin\/partner-verifiers\/[^/]+$/u,
  /^POST admin\/organizations\/[^/]+\/partner-verifications$/u,
];
const organizationProgressPath = /^GET organizations\/[^/]+\/achievement-progress$/u;
const editorPaths = [
  ...checkoutPaths,
  ...friendInvitationPaths,
  ...partnerVerificationPaths,
  organizationProgressPath,
  organizationTemplateCommandPath,
  /^GET organizations\/[^/]+\/(?:members|templates(?:\/[^/]+(?:\/departures)?)?)$/u,
  /^PUT organizations\/[^/]+\/members\/[^/]+$/u,
  /^POST organizations\/[^/]+\/templates\/[^/]+\/departures$/u,
  /^PATCH organizations\/[^/]+\/templates\/[^/]+\/departures\/[^/]+$/u,
  departureChangeConfirmationPath,
  /^POST organizations\/[^/]+\/templates\/[^/]+\/departures\/[^/]+\/changes\/preview$/u,
  /^GET organizations\/[^/]+\/templates\/[^/]+\/departures\/[^/]+\/changes\/[\da-f-]{36}$/iu,
  /^POST organizations\/[^/]+\/templates\/[^/]+\/departures\/[^/]+\/series(?:\/preview)?$/u,
  /^GET organizations\/[^/]+\/templates\/[^/]+\/departures\/[^/]+\/series\/[^/]+$/u,
  /^GET conversations\/[^/]+(?:\/(?:messages|details|message-authors|reactions|messages\/around\/[^/]+|messages\/[^/]+\/reactions))?$/u,
  /^GET conversations\/direct\/[^/]+\/access$/u,
  conversationCoverPath,
  conversationMediaUploadPath,
  conversationMediaReadPath,
  conversationAttachmentUploadPath,
  conversationAttachmentReadPath,
  conversationSendPath,
  conversationSearchPath,
  /^PUT conversations\/[^/]+\/read$/u,
  /^POST conversations\/[^/]+\/delivered$/u,
  /^GET conversations\/[^/]+\/(?:receipts|messages\/[^/]+\/readers)$/u,
  /^PUT conversations\/[^/]+\/messages\/[^/]+\/reaction$/u,
  /^PUT conversations\/[^/]+\/messages\/[^/]+\/listened$/u,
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
  /^POST feed\/entries\/(?:post|trip|progress)\/[^/]+\/comments\/[^/]+\/reports$/,
  /^GET admin\/(?:feed-(?:comment|entry)|poi-comment|trip-review)-reports\/[^/]+$/,
  /^POST admin\/(?:feed-(?:comment|entry)|poi-comment|trip-review)-reports\/[^/]+\/decision$/,
  /^(GET|POST) routes\/[^/]+\/media$/,
  /^GET routes\/[^/]+\/media\/[^/]+$/,
  /^POST trips\/[^/]+\/complete$/,
  /^(GET|PUT) trips\/[^/]+\/completion$/,
  /^GET catalog\/trips\/[^/]+\/reviews$/,
  /^GET catalog\/trips\/[^/]+\/reviews\/[^/]+\/replies$/,
  /^PUT trips\/[^/]+\/review$/,
  /^POST trips\/[^/]+\/reviews\/[^/]+\/reports$/,
  /^POST trips\/[^/]+\/reviews\/[^/]+\/replies(?:\/[^/]+\/reports)?$/,
  /^PUT trips\/[^/]+\/reviews\/[^/]+\/useful$/,
  /^GET me\/visiting\/[^/]+$/,
  poiAuthorSubscriptionsPath,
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
  /^PUT trips\/[^/]+\/pois\/[^/]+$/,
  /^GET trips\/[^/]+\/covers\/[^/]+$/,
  /^PUT days\/[^/]+\/route$/,
  /^(GET|PUT) routes\/[^/]+$/,
  draftRouteReadPath,
  routeTextCommandPath,
  routeMergeCommandPath,
  routeReorderCommandPath,
  routeGapConnectionPath,
  routeElevationPath,
  draftCopyPath,
  routeFileWritePath,
  routeFileExportPath,
  poiReplacementPath,
  poiDuplicateModerationPath,
  poiReportPath,
  poiReportPhotoPath,
  poiDiscussionPath,
  poiRatingPath,
  poiSavesPath,
  poiCollectionsPath,
  publicPoiCountPath,
  poiViewsPath,
  poiStatisticsPath,
  poiPublicationPath,
  publicPoiAuthorPath,
  placeSearchPath,
  /^POST routes\/[^/]+\/delete-track$/,
  /^GET routes\/[^/]+\/tracks\/[^/]+\/deletion-preview$/,
  /^POST routes\/[^/]+\/restore$/,
  /^POST tracks\/[^/]+\/split$/,
  /^GET pois\/[^/]+(?:\/media\/[^/]+)?$/,
];

const mediaPath = /^(?:pois\/[^/]+\/media|(?:catalog\/)?trips\/[^/]+\/covers)\/[^/]+$/;
const catalogPath = /^GET catalog\/trips(?:\/[^/]+(?:\/route-view|\/covers\/[^/]+|\/routes\/[^/]+\/(?:scheme|geometry|tracks\/[^/]+))?)?$/;
const privateMediaPath = /^(?:feed\/(?:media\/[^/]+|travel-media\/[^/]+\/[^/]+)|routes\/[^/]+\/media\/[^/]+)$/;
const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
const attachmentTypes = [...imageTypes, 'application/pdf', 'video/mp4'];
const attachmentUploads = {
  photo: { types: imageTypes, size: 10_000_000 },
  pdf: { types: ['application/pdf'], size: 20_000_000 },
  video: { types: ['video/mp4'], size: 50_000_000 },
} as const;
const identityCookies = ['tropio_session', 'tropio_registration'];
const oauthCookies = ['tropio_session', 'tropio_oauth', 'tropio_oauth_registration'];
const identityResponseCookies = [...identityCookies, 'tropio_owner'];
const oauthResponseCookies = [...oauthCookies, 'tropio_owner'];
const oauthRedirectPath = /^GET auth\/oauth\/(yandex|mail|vk)\/(start|callback)$/;
const oauthResourceId = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
const oauthPoiReportPath = new RegExp(`^/(?:pois/${oauthResourceId}#report-(?:place|photo-${oauthResourceId})|poi-reports/${oauthResourceId})$`, 'u');
const editorCookies = ['tropio_session'];
const localProxyAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function bodyLimit(methodPath: string) {
  if (/^POST pois\/[^/]+\/publication\/draft-media$/u.test(methodPath)) {
    return 3 * 1024 * 1024;
  }
  if (/^PUT pois\/[^/]+\/publication$/u.test(methodPath)) {
    return 32 * 1024;
  }
  if (routeFileWritePath.test(methodPath)) {
    return 3 * 1024 * 1024;
  }
  if (methodPath === 'POST feed/media') {
    return 11 * 1024 * 1024;
  }
  if (organizationTemplateCommandPath.test(methodPath)) {
    return 1024 * 1024;
  }
  if (/^POST routes\/[^/]+\/media$/.test(methodPath) || methodPath === 'POST trips' || methodPath === 'PATCH me' || /^PATCH trips\/[^/]+$/.test(methodPath)) {
    return 3 * 1024 * 1024;
  }
  if (routeTextCommandPath.test(methodPath) || routeMergeCommandPath.test(methodPath)) {
    return 64 * 1024;
  }
  if (conversationSendPath.test(methodPath) || conversationSearchPath.test(methodPath)) {
    return 32 * 1024;
  }
  if (methodPath === aiDialogPost) {
    return 768 * 1024;
  }
  if (methodPath === aiRoadTripPost) {
    return 16 * 1024;
  }
  if ([aiConfirmationPost, aiRecalculatePost, aiAvoidBordersPost, aiPreviewPlacesPost].includes(methodPath)) {
    return 512 * 1024;
  }
  return routeReorderCommandPath.test(methodPath)
    || /^POST trips\/[^/]+\/publish$/.test(methodPath) || /^PUT (?:days\/[^/]+\/route|routes\/[^/]+)$/.test(methodPath)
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

function boundedMediaUpload(event: Event, maxBytes: number) {
  let bytes = 0;
  let exceeded = false;
  const request = event.node.req;
  const input = request.iterator({ destroyOnReturn: false });
  async function drain() {
    try {
      await input.return?.();
    }
    finally {
      request.resume();
    }
  }
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await input.next();
      if (done) {
        controller.close();
        return;
      }
      const chunk = Buffer.from(value);
      bytes += chunk.byteLength;
      if (bytes > maxBytes) {
        exceeded = true;
        controller.error(new Error('Recording exceeds upload limit'));
        await drain();
      }
      else {
        controller.enqueue(chunk);
      }
    },
    cancel: drain,
  });
  return { body, exceeded: () => exceeded };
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
      || !!poiAuthorSubscriptionReturnPath(location)
      || oauthPoiReportPath.test(location)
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
  const accountDeletion = accountDeletionRoutes.has(methodPath);
  const deletionStatus = methodPath === accountDeletionStatus;
  const oauthRedirect = methodPath.match(oauthRedirectPath);
  const oauth = Boolean(oauthRedirect || path === 'auth/oauth/registration');
  const draftRouteRead = draftRouteReadPath.test(methodPath);
  const placeSearchRead = placeSearchPath.test(methodPath);
  const routeFileRead = routeFileExportPath.test(methodPath);
  const routeFileWrite = routeFileWritePath.test(methodPath);
  const ai = path === 'ai' || path.startsWith('ai/');
  const aiRouting = [aiPreviewPost, aiRoadTripPost, aiAvoidBordersPost, aiRecalculatePost].includes(methodPath);
  const participation = methodPath === 'GET catalog/participation';
  const partnerVerification = partnerVerificationPaths.some(pattern => pattern.test(methodPath));
  const adminUsers = methodPath === 'GET admin/users';
  const poiDuplicateModeration = poiDuplicateModerationPath.test(methodPath);
  const poiReportPhoto = poiReportPhotoPath.test(methodPath);
  const poiReport = poiReportPhoto || poiReportPath.test(methodPath);
  const moderation = poiDuplicateModeration || poiReport || poiPublicationPath.test(methodPath) || /^admin\/(?:feed-(?:comment|entry)|poi-comment|trip-review)-reports(?:\/|$)/.test(path);
  const invitation = /^trips\/[^/]+\/invitation(?:\/|$)/.test(path) || path.startsWith('trip-invitations/')
    || friendInvitationPaths.some(pattern => pattern.test(methodPath));
  const social = /^me\/(?:friends(?:\/|$)|friend-requests\/|poi-author-subscriptions(?:\/|$))/.test(path);
  const routeMedia = /^routes\/[^/]+\/media(?:\/|$)/.test(path);
  const feed = path === 'feed' || path.startsWith('feed/');
  const tripCompletion = /^trips\/[^/]+\/completion$/.test(path);
  const tripReviews = /^(?:catalog\/trips\/[^/]+\/reviews(?:\/[^/]+\/replies)?|trips\/[^/]+\/(?:review|reviews\/[^/]+\/(?:reports|useful|replies(?:\/[^/]+\/reports)?)))$/.test(path);
  const notifications = path === 'notifications' || path.startsWith('notifications/');
  const conversations = path === 'conversations' || path.startsWith('conversations/');
  const organizationDepartures = /^organizations\/[^/]+\/templates\/[^/]+\/departures(?:\/|$)/u.test(path);
  const checkout = checkoutPaths.some(pattern => pattern.test(methodPath));
  const organizationProgress = organizationProgressPath.test(methodPath);
  const poiStatistics = poiStatisticsPath.test(methodPath);
  const poiRating = poiRatingPath.test(methodPath);
  const poiCollections = poiCollectionsPath.test(methodPath);
  const account = ai || checkout || feed || routeMedia || tripCompletion || tripReviews || notifications || conversations || organizationDepartures || organizationProgress || path === 'me/overview' || path === 'me/trips' || path.startsWith('me/visiting/') || path.startsWith('me/favorites/') || /^trips\/[^/]+\/roster(?:\/|$)/.test(path) || invitation || social;
  const privateResponse = account || accountDeletion || draftRouteRead || adminUsers || moderation || poiDiscussionPath.test(methodPath) || poiRating || poiSavesPath.test(methodPath) || poiCollections || poiViewsPath.test(methodPath) || poiStatistics || partnerVerification || placeSearchRead || routeFileRead || routeFileWrite;
  if (privateResponse) {
    setResponseHeader(event, 'cache-control', accountDeletion ? 'no-store' : 'private, no-store');
  }
  if (participation || privateResponse) {
    setResponseHeader(event, 'vary', 'Cookie');
  }
  if (ai || checkout || invitation || oauth || accountDeletion || adminUsers || moderation || notifications || conversations || organizationDepartures || organizationProgress || poiStatistics || partnerVerification) {
    setResponseHeader(event, 'referrer-policy', 'no-referrer');
  }
  const avatarImage = /^GET users\/[^/]+\/avatars\/[^/]+$/.test(methodPath);
  const publicProfile = /^GET users\/[^/]+(?:\/overview)?$/.test(methodPath);
  const publicOrganization = /^GET organizations\/[^/]+\/profile$/u.test(methodPath);
  const identity = identityRoutes.has(methodPath) || accountDeletion || !!oauthRedirect || avatarImage || publicProfile;
  const catalog = methodPath === 'GET catalog/filter-options' || catalogPath.test(methodPath) || publicOrganization;
  const publicRead = catalog || avatarImage || publicProfile || publicPoiAuthorPath.test(methodPath) || publicPoiCountPath.test(methodPath) || methodPath === 'GET auth/registration-documents';
  if (!identity && !catalog && !editorRoutes.has(methodPath) && !editorPaths.some(pattern => pattern.test(methodPath))) {
    return problem(event, requestId, 404, 'NOT_FOUND', 'Not found');
  }
  const upstreamPath = safePath(path);
  if (upstreamPath === null) {
    return problem(event, requestId, 400, 'INVALID_REQUEST', 'Invalid request');
  }

  const config = useRuntimeConfig(event);
  const media = avatarImage || conversationCoverPath.test(methodPath) || mediaPath.test(path) || privateMediaPath.test(path) || poiPublicationPhoto.test(methodPath) || poiReportPhoto;
  const readRecording = conversationMediaReadPath.test(methodPath);
  const uploadRecording = conversationMediaUploadPath.test(methodPath);
  const readAttachment = conversationAttachmentReadPath.test(methodPath);
  const uploadAttachment = conversationAttachmentUploadPath.test(methodPath);
  const binaryRead = readRecording || readAttachment;
  const binaryUpload = uploadRecording || uploadAttachment;
  const recordingTypes = ['audio/mp4', 'video/mp4'];
  const accept = (media ? imageTypes : readRecording ? recordingTypes : readAttachment ? attachmentTypes : ['application/json']).join(', ');
  const headers = new Headers({ 'accept': `${accept}, application/problem+json`, 'x-request-id': requestId });
  const allowedHeaders = publicRead || participation || placeSearchRead || routeFileRead || poiStatistics
    || ((invitation || notifications || conversations || poiDuplicateModeration || poiReport || poiPublicationPath.test(methodPath)
      || poiRating || poiCollections || poiAuthorSubscriptionsPath.test(methodPath)) && method === 'GET')
    ? []
    : ['content-type', 'origin', ...(!deletionStatus ? ['x-csrf-token'] : []),
        ...(methodPath === accountDeletionConfirmation || (!identity && !ai && !poiReportPhoto) ? ['idempotency-key'] : [])];
  for (const name of allowedHeaders) {
    const value = getRequestHeader(event, name);
    if (value) {
      headers.set(name, value);
    }
  }
  if (binaryRead) {
    const range = getRequestHeader(event, 'range');
    if (range) {
      headers.set('range', range);
    }
  }

  const cookieNames = publicRead || deletionStatus ? [] : oauth ? oauthCookies : identity ? identityCookies : editorCookies;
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

  let body: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array> | undefined;
  let exceeded = () => false;
  if (binaryUpload) {
    const kind = new URLSearchParams(rawQuery).get('kind');
    const mime = headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    const limits = uploadAttachment
      ? (kind === 'photo' || kind === 'pdf' || kind === 'video' ? attachmentUploads[kind] : null)
      : (kind === 'voice' || kind === 'video'
          ? {
              types: kind === 'voice' ? ['audio/mp4', 'audio/webm'] : ['video/mp4', 'video/webm'],
              size: (kind === 'voice' ? 16 : 48) * 1024 * 1024,
            }
          : null);
    const length = getRequestHeader(event, 'content-length');
    const name = uploadAttachment ? getRequestHeader(event, 'x-attachment-name') : undefined;
    if (!limits || !mime || !limits.types.some(type => type === mime)
      || (uploadAttachment && (!name || name.length > 3072))
      || (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limits.size))) {
      event.node.req.resume();
      return problem(event, requestId, 400, 'INVALID_REQUEST', 'Invalid media');
    }
    if (length !== undefined) {
      headers.set('content-length', length);
    }
    if (name) {
      headers.set('x-attachment-name', name);
    }
    ({ body, exceeded } = boundedMediaUpload(event, limits.size));
  }
  else if (method !== 'GET') {
    const input = await boundedBody(event, bodyLimit(methodPath)).catch(() => null);
    if (input === null) {
      return problem(event, requestId, 400, 'INVALID_REQUEST', 'Invalid request');
    }
    body = input;
  }

  const unavailable = () => problem(event, requestId, 503, 'DEPENDENCY_UNAVAILABLE', identity ? 'Identity unavailable' : 'Editor unavailable');
  const binaryTransfer = binaryRead || binaryUpload;
  const routeCalculation = routeReorderCommandPath.test(methodPath) || routeGapConnectionPath.test(methodPath)
    || routeElevationPath.test(methodPath) || draftCopyPath.test(methodPath) || poiReplacementPath.test(methodPath);
  const clientAbort = binaryTransfer || aiRouting || methodPath === aiDialogPost || methodPath === aiPreviewPlacesPost || routeCalculation || placeSearchRead || routeFileRead || routeFileWrite
    ? new AbortController()
    : undefined;
  const abortUpstream = () => clientAbort?.abort();
  if (clientAbort) {
    event.node.res.once('close', abortUpstream);
    if (event.node.res.destroyed) {
      abortUpstream();
    }
  }
  try {
    const url = new URL(`/api/v1/${upstreamPath}`, config.bffBaseUrl);
    if ((!identity || oauthRedirect || adminUsers) && rawQuery) {
      url.search = rawQuery;
    }
    const routeTimeout = [aiPreviewPost, aiRoadTripPost, aiAvoidBordersPost].includes(methodPath) ? 155_000 : aiRouting ? 90_000 : methodPath === aiConfirmationPost || routeCalculation ? 45_000 : undefined;
    const deadline = AbortSignal.timeout(routeTimeout ?? (binaryTransfer ? 180_000 : identity && !oauthRedirect && !accountDeletion ? 5000 : 20_000));
    const request: RequestInit & { duplex?: 'half' } = {
      method,
      headers,
      body,
      duplex: binaryUpload ? 'half' : undefined,
      redirect: oauthRedirect ? 'manual' : 'error',
      signal: clientAbort ? AbortSignal.any([deadline, clientAbort.signal]) : deadline,
    };
    const response = await fetch(url, request);
    const type = response.headers.get('content-type');
    const mime = type?.split(';', 1)[0]?.trim().toLowerCase();
    const location = response.headers.get('location');
    const oauthRedirectResponse = response.status === 303 && oauthRedirect && location
      && safeOAuthLocation(location, oauthRedirect[1]!, oauthRedirect[2]!);
    const rejectedRange = binaryRead && response.status === 416;
    if ((!response.ok && !oauthRedirectResponse && !rejectedRange && mime !== 'application/problem+json')
      || (ai && response.ok && mime !== 'application/json')) {
      await response.body?.cancel();
      return unavailable();
    }

    const image = media && response.ok;
    const binary = binaryRead && (response.status === 200 || response.status === 206);
    const disposition = readAttachment ? response.headers.get('content-disposition') : null;
    const forcedDownload = readAttachment && (mime === 'application/pdf' || new URLSearchParams(rawQuery).get('download') === '1');
    if ((image && (!mime || !imageTypes.includes(mime) || !response.body))
      || (binary && (!mime || !(readAttachment ? attachmentTypes : recordingTypes).includes(mime) || !response.body || response.headers.has('content-encoding')
        || (readAttachment && response.status === 206 && mime !== 'video/mp4')
        || (forcedDownload && !/^attachment(?:;|$)/i.test(disposition ?? ''))))) {
      await response.body?.cancel();
      return unavailable();
    }
    const payload = image || binary || oauthRedirectResponse || response.status === 204 || (identity && !accountDeletion && response.status === 202) ? null : await response.text();
    setResponseStatus(event, response.status);
    setResponseHeader(event, 'x-request-id', response.headers.get('x-request-id') ?? requestId);
    if (type) {
      setResponseHeader(event, 'content-type', type);
    }
    if (binary || rejectedRange) {
      for (const name of ['accept-ranges', 'content-range', ...(binary ? ['content-length'] : [])]) {
        const value = response.headers.get(name);
        if (value) {
          setResponseHeader(event, name, value);
        }
      }
    }
    if (binary && disposition && /^attachment(?:;|$)/i.test(disposition)) {
      setResponseHeader(event, 'content-disposition', disposition);
    }
    const departureStatusPrefix = `/api/v1/${upstreamPath.toLowerCase()}/`;
    const departureStatusLocation = departureChangeConfirmationPath.test(methodPath) && location?.startsWith(departureStatusPrefix)
      && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(location.slice(departureStatusPrefix.length));
    if (oauthRedirectResponse || (response.status === 202 && location
      && (departureStatusLocation || /^\/api\/v1\/trips\/[\da-f-]{36}\/publication-operations\/[\da-f-]{36}$/i.test(location)))) {
      setResponseHeader(event, 'location', location);
    }
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter && /^\d+$/.test(retryAfter)) {
      setResponseHeader(event, 'retry-after', Number(retryAfter));
    }

    if (identity && !publicRead && !accountDeletion) {
      const setCookies = oauth ? oauthResponseCookies : identityResponseCookies;
      for (const cookie of response.headers.getSetCookie()) {
        if (setCookies.some(name => cookie.startsWith(`${name}=`))) {
          appendResponseHeader(event, 'set-cookie', cookie);
        }
      }
    }
    if ((image || binary) && response.body) {
      setResponseHeader(event, 'x-content-type-options', 'nosniff');
      if (binary) {
        await pipeline(Readable.fromWeb(response.body as NodeReadableStream), event.node.res);
        return;
      }
      return sendStream(event, response.body);
    }
    if (payload === null) {
      return sendNoContent(event, response.status);
    }
    return send(event, payload);
  }
  catch {
    if (clientAbort && (event.node.res.headersSent || event.node.res.destroyed)) {
      return;
    }
    return exceeded() ? problem(event, requestId, 400, 'INVALID_REQUEST', 'Invalid media') : unavailable();
  }
  finally {
    if (clientAbort) {
      event.node.res.off('close', abortUpstream);
    }
  }
});
