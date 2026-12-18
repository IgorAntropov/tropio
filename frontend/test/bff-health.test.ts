import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  fetch,
  setup,
  startServer,
} from '@nuxt/test-utils/e2e';
import {
  afterAll,
  expect,
  it,
  vi,
} from 'vitest';
import demoAccount from '../../fixtures/demo-account.json';
import type {
  PublicTrip,
  PublicTripSummary,
} from '../src/shared/api';

let upstreamStatus = 200;
let identityDisconnected = false;
let forwarded: Record<string, string | string[] | undefined> = {};
let forwardedBody = '';
let forwardedRouteView = '';
let invitationForwards = 0;
let adminUserListReads = 0;
let interruptedPlayback = false;
let waitForAiPreviewAbort = false;
let aiPreviewStarted = false;
let aiPreviewInterrupted = false;
let waitForPlaceSearchAbort = false;
let placeSearchStarted = false;
let placeSearchInterrupted = false;
let elevationCalculationStarted = false;
let elevationCalculationInterrupted = false;
const requestId = 'baf65e50-9760-4ca7-9d3f-09f71db01b05';
const routeId = '6933c278-1263-4f4e-a23e-d49572b0bc4d';
const dayId = '1b3f80cd-f580-4164-9d3c-71e5e058ba95';
const revision = 'a927c255-8f67-4f16-b9b7-5d3922350956';
const deletionPreviewPath = '/api/v1/me/deletion-preview';
const deletionConfirmationPath = '/api/v1/me/deletion';
const deletionStatusPath = '/api/v1/account-deletion/status';
const departureChangesPath = `/api/v1/organizations/${routeId}/templates/${dayId}/departures/${revision}/changes`;
const departureChangeStatusPath = `${departureChangesPath}/${requestId}`;
const invitationId = 'f265915d-92ff-42a0-92d9-d739b442afb8';
const invitationManagementPath = `/api/v1/trips/${routeId}/invitation`;
const invitationReadPath = `/api/v1/trip-invitations/${invitationId}`;
const friendInvitationCandidates = `/api/v1/trips/${routeId}/friend-invitation-candidates`;
const friendInvitationManagement = `/api/v1/trips/${routeId}/friend-invitations`;
const friendInvitationRead = `/api/v1/trip-friend-invitations/${invitationId}`;
const applicationEmailPath = '/api/v1/notifications/email/preferences';
const chatEmailPath = '/api/v1/notifications/chat-email/preferences';
const poiActivityPreferencesPath = '/api/v1/notifications/poi-activity/preferences';
const aiPreviewPath = '/api/v1/ai/preview';
const aiRoadTripPath = '/api/v1/ai/preview/road-trip';
const aiConfirmPath = '/api/v1/ai/preview/confirm';
const aiDialogPath = '/api/v1/ai/dialog/interpret';
const pushConfigPath = '/api/v1/notifications/push';
const pushSubscriptionPath = `${pushConfigPath}/subscriptions/${invitationId}`;
const chatPushPath = `${pushConfigPath}/chat-messages/${routeId}/${invitationId}`;
const reorderPreviewPath = `/api/v1/routes/${routeId}/reorder/preview`;
const elevationCalculationPath = `/api/v1/routes/${routeId}/recalculate-elevation`;
const unavailableConnection = { start_point_id: dayId, end_point_id: invitationId, reason: 'unavailable' };
const catalogTripPath = `/api/v1/catalog/trips/${routeId}`;
const routeContext = `publication_id=${revision}&route_revision_id=${dayId}`;
const routeViewReads = [
  `${catalogTripPath}/route-view`,
  `${catalogTripPath}/routes/${routeId}/scheme?${routeContext}`,
  `${catalogTripPath}/routes/${routeId}/geometry?${routeContext}&bbox=84.9%2C56.4%2C85%2C56.5&zoom=16&cursor=YQ`,
  `${catalogTripPath}/routes/${routeId}/tracks/${dayId}?${routeContext}`,
];
const draftRouteReads = [
  `/api/v1/routes/${routeId}/route-view`,
  `/api/v1/routes/${routeId}/scheme?route_revision_id=${revision}`,
  `/api/v1/routes/${routeId}/geometry?route_revision_id=${revision}&bbox=84.9%2C56.4%2C85%2C56.5&zoom=16&cursor=YQ`,
];
const placeSearchPath = `/api/v1/trips/${routeId}/place-search?q=%D0%93%D0%BE%D1%80%D0%B0+%D0%AD%D0%BB%D1%8C%D0%B1%D1%80%D1%83%D1%81&near=42.4%2C43.3`;
const placeSelectionPath = `/api/v1/trips/${routeId}/place-search/pois/${dayId}?scope=mine`;
const duplicateReportPath = '/api/v1/poi-duplicate-reports';
const duplicateCasePath = `/api/v1/poi-duplicate-cases/${dayId}`;
const duplicateModerationRequests = new Map([
  [`POST ${duplicateReportPath}`, 201],
  [`GET ${duplicateReportPath}/${routeId}`, 200],
  ['GET /api/v1/poi-duplicate-cases?state=needs_review&limit=2', 200],
  [`GET ${duplicateCasePath}?reports_limit=2`, 200],
  [`POST ${duplicateCasePath}/decisions`, 201],
]);
const poiReportStatusPath = `/api/v1/poi-reports/${routeId}`;
const poiReportCasePath = `/api/v1/poi-report-cases/${dayId}`;
const poiReportPhotoViewPath = `${poiReportCasePath}/evidence/photos/${revision}/view`;
const poiReportRequests = new Map([
  [`POST /api/v1/pois/${dayId}/reports`, 201],
  [`GET ${poiReportStatusPath}`, 200],
  ['GET /api/v1/poi-report-cases?priority=true&limit=2', 200],
  [`GET ${poiReportCasePath}?reports_limit=2`, 200],
  [`POST ${poiReportCasePath}/decisions`, 200],
]);
const publicationPath = `/api/v1/pois/${dayId}/publication`;
const publicationPhotoPath = `${publicationPath}/draft-media/${revision}`;
const publicAuthorPoisPath = `/api/v1/poi-publications/author/${routeId}?limit=2`;
const unavailableAuthorPoisPath = `/api/v1/poi-publications/author/${dayId}?limit=2&cursor=next`;
const publicAuthorPois = {
  items: [{
    poi_id: dayId,
    name: 'Смотровая у тропы',
    category_id: routeId,
    cover: { media_id: revision, href: `/api/v1/pois/${dayId}/media/${revision}` },
  }],
  total: 4,
  next_cursor: 'next',
};
const poiSavesPath = '/api/v1/me/saved-pois';
const poiSavePath = `${poiSavesPath}/${dayId}`;
const poiCollectionsPath = '/api/v1/me/poi-collections';
const poiCollectionPath = `${poiCollectionsPath}/${revision}`;
const poiCollectionPlacesPath = `${poiCollectionPath}/places`;
const poiCollectionPlacePath = `${poiCollectionPlacesPath}/${dayId}`;
const poiCollectionRoutes = new Map([
  [`GET ${poiCollectionsPath}?limit=2`, 200],
  [`POST ${poiCollectionsPath}`, 201],
  [`PATCH ${poiCollectionPath}`, 200],
  [`DELETE ${poiCollectionPath}`, 204],
  [`GET ${poiCollectionPlacesPath}?cursor=next`, 200],
  [`PUT ${poiCollectionPlacePath}`, 204],
  [`DELETE ${poiCollectionPlacePath}`, 204],
]);
const poiSaveConfirmation = { code: 'POI_SAVE_COLLECTIONS_CHANGED', collection_count: 2, removal_confirmation: 'a'.repeat(64) };
const poiAuthorSubscriptionsPath = '/api/v1/me/poi-author-subscriptions';
const poiAuthorSubscriptionPath = `${poiAuthorSubscriptionsPath}/${revision}`;
const poiAuthorSubscriptionPreferencesPath = '/api/v1/notifications/poi-author-subscriptions/preferences';
const poiAuthorSubscriptionRoutes = new Set([
  `GET ${poiAuthorSubscriptionsPath}?limit=2`,
  `GET ${poiAuthorSubscriptionPath}`,
  `PUT ${poiAuthorSubscriptionPath}`,
  `GET ${poiAuthorSubscriptionPreferencesPath}`,
  `PUT ${poiAuthorSubscriptionPreferencesPath}`,
]);
const poiRatingPath = `/api/v1/pois/${dayId}/rating`;
const tripPoiRatingPath = `/api/v1/trips/${routeId}/pois/${dayId}/rating`;
const poiViewsPath = `/api/v1/pois/${dayId}/views`;
const poiOwnViewCountsPath = `/api/v1/me/poi-view-counts?poi_ids=${dayId},${revision}`;
const poiOwnStatisticsPath = `/api/v1/me/pois/${dayId}/statistics`;
const poiOwnStatistics = {
  poi_id: dayId,
  views: 3,
  likes: 1,
  comments: 2,
  saves: 7,
  trip_use_count_floor: null,
};
const poiCountCases = [
  { route: 'save-count', body: { saved_count_floor: 10 } },
  { route: 'trip-use-count', body: { trip_use_count_floor: 25 } },
].map(item => ({ ...item, path: `/api/v1/pois/${dayId}/${item.route}`, missingPath: `/api/v1/pois/${revision}/${item.route}` }));
const poiDiscussionPath = `/api/v1/pois/${dayId}/discussion?limit=2`;
const poiCommentPath = `/api/v1/pois/${dayId}/comments/${routeId}`;
const poiDiscussionRevision = `?position_revision_id=${revision}`;
const poiReportPath = `/api/v1/admin/poi-comment-reports/${routeId}`;
const poiDiscussionRequests = new Map([
  [`GET ${poiDiscussionPath}`, 200],
  [`GET ${poiCommentPath}`, 200],
  [`PUT /api/v1/pois/${dayId}/like${poiDiscussionRevision}`, 200],
  [`DELETE /api/v1/pois/${dayId}/like${poiDiscussionRevision}`, 200],
  [`POST /api/v1/pois/${dayId}/comments${poiDiscussionRevision}`, 201],
  [`PATCH ${poiCommentPath}${poiDiscussionRevision}`, 200],
  [`DELETE ${poiCommentPath}${poiDiscussionRevision}`, 204],
  [`POST ${poiCommentPath}/reports${poiDiscussionRevision}`, 201],
  ['GET /api/v1/admin/poi-comment-reports?status=pending', 200],
  [`GET ${poiReportPath}`, 200],
  [`POST ${poiReportPath}/decision`, 200],
]);
const routeFilePreviewPath = '/api/v1/route-files/preview';
const routeFileImportPath = `/api/v1/routes/${routeId}/file-import`;
const routeFileExportPath = `/api/v1/routes/${routeId}/file-export?format=gpx&route_revision_id=${revision}`;
const picture = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const ownerProof = 'v'.repeat(43);

const catalogSummary = {
  trip_id: routeId,
  cover_id: dayId,
  publication_id: revision,
  organizer: { id: dayId, display_name: 'Анна', avatar: null },
  title: 'Тропа от лагеря до смотровой',
  description: 'Лесной маршрут',
  start: { lon: 84.96, lat: 56.46 },
  start_date: '2026-12-05',
  end_date: null,
  day_count: 1,
  route_count: 1,
  total_distance_m: 2190,
  difficulty: null,
  free_capacity: 3,
  trip_type: 'foot',
  lifecycle: 'planned',
  admission_mode: 'request',
  confirmed_participants: 1,
  applications_open: true,
} satisfies PublicTripSummary;
const catalogDetail = {
  ...catalogSummary,
  equipment: [{ label: 'Карта тропы', required: false }],
  days: [{
    position: 1,
    local_date: catalogSummary.start_date,
    description: null,
    lines: [{ type: 'LineString', coordinates: [[84.96, 56.46], [84.99, 56.47]] }],
    legs: [{
      name: 'По лесной тропе',
      start_name: 'Лагерь',
      end_name: 'Смотровая',
      distance_m: 2190,
      transport_mode: 'foot',
    }],
  }],
  pois: [],
} satisfies PublicTrip;
let catalogStatus = 200;
let catalogDates: Pick<PublicTripSummary, 'start_date' | 'end_date'> | undefined;

const upstream = createServer(async (request, response) => {
  if (request.method === 'POST' && request.url
    && [deletionPreviewPath, deletionConfirmationPath, deletionStatusPath].includes(request.url)) {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    const body = request.url === deletionPreviewPath
      ? {
          operation_id: revision,
          published_place_count: 2,
          expires_at: '2026-12-17T11:15:00Z',
          status_token: ownerProof,
        }
      : { operation_id: revision, state: request.url === deletionConfirmationPath ? 'processing' : 'completed' };
    response.writeHead(request.url === deletionConfirmationPath ? 202 : 200, {
      'content-type': 'application/json',
      'cache-control': 'public, max-age=60',
      'set-cookie': 'tropio_session=; Max-Age=0; Path=/',
    }).end(JSON.stringify(body));
    return;
  }
  if (request.url === poiOwnStatisticsPath) {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    if (!request.headers.cookie?.includes('tropio_session=')) {
      response.writeHead(401, { 'content-type': 'application/problem+json' }).end(JSON.stringify({ code: 'SESSION_REQUIRED' }));
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(poiOwnStatistics));
    return;
  }
  if ([poiViewsPath, poiOwnViewCountsPath].includes(request.url ?? '')) {
    forwarded = request.headers;
    forwardedRouteView = request.url!;
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    if (request.method === 'POST') {
      response.writeHead(204).end();
    }
    else {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        items: [{ poi_id: dayId, views: 1 }, { poi_id: revision, views: null }],
      }));
    }
    return;
  }
  const poiCount = poiCountCases.find(item => request.url === item.path || request.url === item.missingPath);
  if (poiCount) {
    forwarded = request.headers;
    forwardedRouteView = request.url!;
    if (request.url === poiCount.path) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(poiCount.body));
    }
    else {
      response.writeHead(404, { 'content-type': 'application/problem+json' }).end(JSON.stringify({
        type: 'about:blank',
        title: 'Not found',
        status: 404,
        code: 'NOT_FOUND',
        request_id: request.headers['x-request-id'],
      }));
    }
    return;
  }
  if ([`${poiSavesPath}?limit=2`, poiSavePath].includes(request.url ?? '')) {
    forwarded = request.headers;
    forwardedRouteView = request.url!;
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    if (!request.headers.cookie) {
      response.writeHead(401, { 'content-type': 'application/problem+json' }).end(JSON.stringify({
        type: 'about:blank',
        title: 'Session required',
        status: 401,
        code: 'SESSION_REQUIRED',
        request_id: request.headers['x-request-id'],
      }));
      return;
    }
    if (forwardedBody === '{"saved":false}') {
      response.writeHead(409, { 'content-type': 'application/problem+json' }).end(JSON.stringify(poiSaveConfirmation));
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    return;
  }
  const poiCollectionStatus = poiCollectionRoutes.get(`${request.method} ${request.url}`);
  if (poiCollectionStatus && request.url) {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    if (poiCollectionStatus === 204) {
      response.writeHead(poiCollectionStatus).end();
    }
    else {
      response.writeHead(poiCollectionStatus, { 'content-type': 'application/json' }).end('{}');
    }
    return;
  }
  if (request.url && poiAuthorSubscriptionRoutes.has(`${request.method} ${request.url}`)) {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    if (!request.headers.cookie) {
      response.writeHead(401, { 'content-type': 'application/problem+json' }).end('{"code":"SESSION_REQUIRED"}');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    return;
  }
  if (request.url === poiRatingPath || request.url === tripPoiRatingPath) {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    forwardedBody = (await Array.fromAsync(request)).map(chunk => chunk.toString()).join('');
    const onlyPersonal = request.url === tripPoiRatingPath;
    const session = request.headers.cookie;
    if ((onlyPersonal || request.method === 'PUT') && !session) {
      response.writeHead(401, { 'content-type': 'application/problem+json' }).end('{"code":"SESSION_REQUIRED"}');
      return;
    }
    if (session === 'tropio_session=outside') {
      response.writeHead(404, { 'content-type': 'application/problem+json' }).end('{"code":"NOT_FOUND"}');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      position_revision_id: revision,
      public_epoch: onlyPersonal ? null : invitationId,
      summary: onlyPersonal ? null : { average: null, count: 0 },
      my_rating: session ? { score: 3, visibility: 'private', revision_id: routeId } : null,
      can_rate: Boolean(session),
    }));
    return;
  }
  const discussionStatus = poiDiscussionRequests.get(`${request.method} ${request.url}`);
  if (discussionStatus) {
    forwarded = request.headers;
    forwardedRouteView = request.url!;
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    response.writeHead(discussionStatus, { 'content-type': 'application/json' }).end(discussionStatus === 204 ? undefined : '{}');
    return;
  }
  if ([publicationPhotoPath, publicationPath, publicAuthorPoisPath, unavailableAuthorPoisPath].includes(request.url ?? '')) {
    forwarded = request.headers;
    forwardedRouteView = request.url!;
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    if (request.url === publicationPhotoPath) {
      response.writeHead(200, { 'content-type': 'image/png' }).end(picture);
      return;
    }
    if (request.url === unavailableAuthorPoisPath) {
      response.writeHead(404, { 'content-type': 'application/problem+json' }).end('{"code":"NOT_FOUND"}');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' })
      .end(request.url === publicAuthorPoisPath ? JSON.stringify(publicAuthorPois) : '{}');
    return;
  }
  const poiModerationCommand = `${request.method} ${request.url}`;
  const moderationStatus = duplicateModerationRequests.get(poiModerationCommand) ?? poiReportRequests.get(poiModerationCommand);
  if (moderationStatus || poiModerationCommand === `POST ${poiReportPhotoViewPath}`) {
    forwarded = request.headers;
    forwardedRouteView = request.url!;
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    if (!request.headers.cookie) {
      response.writeHead(401, { 'content-type': 'application/problem+json' }).end('{"code":"SESSION_REQUIRED"}');
      return;
    }
    if (request.method === 'POST' && request.headers['x-csrf-token'] !== 'csrf') {
      response.writeHead(403, { 'content-type': 'application/problem+json' }).end('{"code":"CSRF_REJECTED"}');
      return;
    }
    if (request.url === poiReportPhotoViewPath) {
      response.writeHead(200, { 'content-type': 'image/png' }).end(picture);
      return;
    }
    response.writeHead(moderationStatus!, { 'content-type': 'application/json' }).end('{}');
    return;
  }
  if (request.method === 'POST' && [aiPreviewPath, aiRoadTripPath, aiConfirmPath, aiDialogPath].some(path => request.url === path)) {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    if (request.url === aiPreviewPath && waitForAiPreviewAbort) {
      const timer = setTimeout(() => response.end('{}'), 4000);
      response.once('close', () => {
        aiPreviewInterrupted = !response.writableFinished;
        clearTimeout(timer);
      });
      aiPreviewStarted = true;
      return;
    }
    if (request.headers['x-csrf-token'] !== 'csrf') {
      response.writeHead(403, { 'content-type': 'application/problem+json' }).end('{"code":"CSRF_REJECTED"}');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    return;
  }
  if (request.url?.startsWith('/api/v1/auth/oauth/yandex/')) {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    const callback = request.url.includes('/callback?');
    const state = new URL(request.url, 'http://localhost').searchParams.get('state');
    const callbackDestinations = new Map([
      ['place-subscription', `/pois/${dayId}#poi-author-subscription`],
      ['author-subscription', `/organizers/${dayId}#poi-author-subscription`],
      ['unsafe-subscription', `//other.test/organizers/${dayId}#poi-author-subscription`],
      ['place-report', `/pois/${dayId}#report-place`],
      ['photo-report', `/pois/${dayId}#report-photo-${revision}`],
      ['report-status', `/poi-reports/${dayId}`],
      ['unsafe-report', `/pois/${dayId}#report-photo-unsafe`],
    ]);
    const location = callback
      ? callbackDestinations.get(state ?? '') ?? '/register?oauth=confirm'
      : request.url.includes('untrusted')
        ? 'https://other.example/authorize'
        : 'https://oauth.yandex.ru/authorize?response_type=code';
    response.writeHead(303, {
      location,
      'set-cookie': [
        `${callback ? 'tropio_oauth_registration' : 'tropio_oauth'}=test-proof; Path=/api/v1/auth/oauth; HttpOnly`,
        'unrelated=test; Path=/',
      ],
    }).end();
    return;
  }
  if (request.url === '/api/v1/admin/access') {
    if (request.headers.cookie === `tropio_session=${ownerProof}`) {
      response.writeHead(204).end();
    }
    else {
      response.writeHead(404, { 'content-type': 'application/problem+json' })
        .end(JSON.stringify({ code: 'NOT_FOUND', status: 404 }));
    }
    return;
  }
  if (request.url?.startsWith('/api/v1/admin/users')) {
    adminUserListReads++;
    forwarded = request.headers;
    forwardedRouteView = request.url;
    if (!request.headers.cookie) {
      response.writeHead(401, { 'content-type': 'application/problem+json' }).end('{"code":"SESSION_REQUIRED"}');
      return;
    }
    if (request.headers.cookie !== `tropio_session=${ownerProof}`) {
      response.writeHead(404, { 'content-type': 'application/problem+json' }).end('{"code":"NOT_FOUND"}');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end('{"items":[],"has_more":false}');
    return;
  }
  if (request.url?.startsWith('/api/v1/admin/feed-comment-reports')
    || request.url?.startsWith('/api/v1/admin/feed-entry-reports')
    || request.url?.startsWith('/api/v1/admin/trip-review-reports')
    || request.url === `/api/v1/feed/entries/post/${routeId}/comments/${dayId}/reports`
    || request.url === `/api/v1/feed/entries/post/${routeId}/reports`
    || request.url === `/api/v1/trips/${routeId}/reviews/${dayId}/reports`
    || request.url === `/api/v1/trips/${routeId}/reviews/${dayId}/replies/${routeId}/reports`) {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    forwardedBody = (await Array.fromAsync(request)).map(chunk => chunk.toString()).join('');
    if (!request.url.startsWith('/api/v1/admin/')) {
      response.writeHead(204).end();
    }
    else {
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"items":[],"next_cursor":null,"counts":{"pending":0,"resolved":0}}');
    }
    return;
  }
  if (request.url?.startsWith(`/api/v1/catalog/trips/${routeId}/reviews`)
    || request.url === `/api/v1/trips/${routeId}/review`
    || request.url === `/api/v1/trips/${routeId}/reviews/${dayId}/replies`
    || request.url === `/api/v1/trips/${routeId}/reviews/${dayId}/useful`) {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    forwardedBody = (await Array.fromAsync(request)).map(chunk => chunk.toString()).join('');
    response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    return;
  }
  if (request.url?.startsWith('/api/v1/conversations')) {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    forwardedBody = (await Array.fromAsync(request)).map(chunk => chunk.toString()).join('');
    if (request.url === `/api/v1/conversations/${routeId}/media/${dayId}?kind=voice`) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: dayId, kind: 'voice', duration_ms: 1000 }));
    }
    else if (request.url === `/api/v1/conversations/${routeId}/attachments/${dayId}?kind=pdf`) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: dayId, kind: 'pdf' }));
    }
    else if (request.url === `/api/v1/conversations/${routeId}/messages/${dayId}/attachments/${invitationId}?download=1`) {
      response.writeHead(200, {
        'content-type': 'application/pdf',
        'content-length': '4',
        'content-disposition': 'attachment; filename="route.pdf"',
      }).end('%PDF');
    }
    else if (request.url === `/api/v1/conversations/${routeId}/messages/${dayId}/attachments/${invitationId}`) {
      response.writeHead(200, { 'content-type': 'application/pdf', 'content-length': '4' }).end('%PDF');
    }
    else if (request.url === `/api/v1/conversations/${routeId}/messages/${dayId}/media/${invitationId}`) {
      if (request.headers.range === 'bytes=100-') {
        response.writeHead(416, { 'content-range': 'bytes */4' }).end();
      }
      else if (request.headers.range === 'bytes=1-2') {
        response.writeHead(206, {
          'content-type': 'audio/mp4',
          'content-range': 'bytes 1-2/4',
          'accept-ranges': 'bytes',
          'content-length': '2',
        }).end('AV');
      }
      else if (request.headers.range === 'bytes=8-11') {
        response.writeHead(206, {
          'content-type': 'audio/mp4',
          'content-range': 'bytes 8-11/16',
          'accept-ranges': 'bytes',
          'content-length': '4',
        });
        response.write('A');
        const timer = setTimeout(() => response.end('BCD'), 4000);
        response.once('close', () => {
          interruptedPlayback = !response.writableFinished;
          clearTimeout(timer);
        });
      }
      else {
        response.writeHead(200, { 'content-type': 'audio/mp4', 'accept-ranges': 'bytes', 'content-length': '4' }).end('WAVE');
      }
    }
    else if (request.url === `/api/v1/conversations/${routeId}/cover/${dayId}`) {
      response.writeHead(200, { 'content-type': 'image/png' }).end(picture);
    }
    else if (request.url === '/api/v1/conversations/unread-count') {
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"unread_count":56}');
    }
    else if (request.url === `/api/v1/conversations/${routeId}/delivered`) {
      response.writeHead(204).end();
    }
    else {
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"items":[],"next_cursor":null}');
    }
    return;
  }
  if (request.url?.startsWith('/api/v1/notifications')) {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    forwardedBody = (await Array.fromAsync(request)).map(chunk => chunk.toString()).join('');
    if (request.url === applicationEmailPath) {
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ available: true, application_requests: request.method === 'PUT' }));
    }
    else if (request.url === chatEmailPath) {
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ available: true, enabled: request.method === 'PUT' }));
    }
    else if (request.url === poiActivityPreferencesPath) {
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ enabled: request.method === 'GET' }));
    }
    else if (request.url === chatPushPath) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ conversation_id: dayId }));
    }
    else if (request.method === 'PATCH' || request.method === 'PUT' || request.method === 'DELETE') {
      response.writeHead(204).end();
    }
    else if (request.url === pushConfigPath || request.url === pushSubscriptionPath || request.url === pushSubscriptionPath + '?category=chat') {
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify(request.url === pushConfigPath ? { public_key: 'key' } : { enabled: true }));
    }
    else {
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({
          viewer_id: dayId,
          items: [],
          next_cursor: null,
          unread_count: 0,
        }));
    }
    return;
  }
  if ([friendInvitationCandidates, friendInvitationManagement, friendInvitationRead].some(path => request.url?.startsWith(path))) {
    forwarded = request.headers;
    forwardedRouteView = request.url!;
    forwardedBody = (await Array.fromAsync(request)).map(chunk => chunk.toString()).join('');
    if (request.method === 'DELETE') {
      response.writeHead(204).end();
    }
    else {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ viewer_id: dayId }));
    }
    return;
  }
  if (request.url?.startsWith(invitationManagementPath) || request.url?.startsWith(invitationReadPath)) {
    invitationForwards++;
    forwarded = request.headers;
    forwardedBody = (await Array.fromAsync(request)).map(chunk => chunk.toString()).join('');
    const requestTarget = `${request.method} ${request.url}`;
    if (requestTarget === `GET ${invitationReadPath}`) {
      const member = request.headers.cookie === 'tropio_session=workspace-active';
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        trip_id: routeId,
        title: catalogSummary.title,
        start_date: catalogSummary.start_date,
        end_date: null,
        cover_id: dayId,
        trip_type: 'foot',
        organizer: catalogSummary.organizer,
        available_seats: 1,
        admission_mode: 'request',
        viewer_id: member ? dayId : null,
        participation_status: member ? 'pending' : null,
      }));
    }
    else if (requestTarget === `GET ${invitationManagementPath}` || requestTarget === `POST ${invitationManagementPath}`) {
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ viewer_id: dayId, invitation_id: invitationId, can_create: true }));
    }
    else if (requestTarget === `POST ${invitationReadPath}/participation`) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'pending' }));
    }
    else if (requestTarget === `DELETE ${invitationManagementPath}/${invitationId}`) {
      response.writeHead(204).end();
    }
    else {
      response.writeHead(404).end();
    }
    return;
  }
  if (request.url === '/api/v1/catalog/filter-options') {
    forwarded = request.headers;
    response.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ regions: [{ value: 'RU-TOM', label: 'Томская область' }], difficulties: [{ value: 'easy', label: 'Лёгкая' }] }));
    return;
  }
  if (routeViewReads.includes(request.url ?? '') && request.method === 'GET') {
    forwarded = request.headers;
    forwardedRouteView = request.url!;
    const detail = request.url === routeViewReads[0];
    if (catalogStatus !== 200) {
      response.writeHead(catalogStatus, { 'content-type': 'application/problem+json' })
        .end(JSON.stringify({ status: catalogStatus, code: catalogStatus === 404 ? 'NOT_FOUND' : 'DEPENDENCY_UNAVAILABLE' }));
    }
    else {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(detail
        ? { mode: 'complete', trip: { ...catalogDetail, ...catalogDates } }
        : { publication_id: revision, route_revision_id: dayId }));
    }
    return;
  }
  if (draftRouteReads.includes(request.url ?? '') && request.method === 'GET') {
    forwarded = request.headers;
    forwardedRouteView = request.url!;
    if (request.headers.cookie !== 'tropio_session=active') {
      response.writeHead(401, { 'content-type': 'application/problem+json' })
        .end(JSON.stringify({ status: 401, code: 'SESSION_REQUIRED' }));
    }
    else {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        route_id: routeId,
        route_revision_id: revision,
      }));
    }
    return;
  }
  if ((request.url === placeSearchPath || request.url === placeSelectionPath) && request.method === 'GET') {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    if (request.headers.cookie !== 'tropio_session=active') {
      response.writeHead(401, { 'content-type': 'application/problem+json' }).end('{"code":"SESSION_REQUIRED"}');
      return;
    }
    if (waitForPlaceSearchAbort) {
      const timer = setTimeout(() => response.end('{}'), 4000);
      response.once('close', () => {
        placeSearchInterrupted = !response.writableFinished;
        clearTimeout(timer);
      });
      placeSearchStarted = true;
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(request.url === placeSearchPath
      ? '{"items":[],"external_status":"ready"}'
      : JSON.stringify({ poi_id: dayId, position: { lon: 42.4, lat: 43.3 }, in_trip: false }));
    return;
  }
  if (request.url === `/api/v1/trips/${routeId}/place-search?q=limited` && request.method === 'GET') {
    response.writeHead(429, { 'content-type': 'application/problem+json', 'retry-after': '5' }).end('{"code":"RATE_LIMITED"}');
    return;
  }
  if (request.url === elevationCalculationPath && request.method === 'POST') {
    request.resume();
    const timer = setTimeout(() => response.end('{}'), 4000);
    response.once('close', () => {
      elevationCalculationInterrupted = !response.writableFinished;
      clearTimeout(timer);
    });
    elevationCalculationStarted = true;
    return;
  }
  if ((request.method === 'POST' && (request.url === routeFilePreviewPath || request.url === routeFileImportPath))
    || (request.method === 'GET' && request.url === routeFileExportPath)) {
    forwarded = request.headers;
    forwardedRouteView = request.url;
    if (request.headers.cookie !== 'tropio_session=active') {
      response.writeHead(401, { 'content-type': 'application/problem+json' }).end('{"code":"SESSION_REQUIRED"}');
      return;
    }
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    response.writeHead(200, { 'content-type': 'application/json' }).end(request.method === 'GET'
      ? JSON.stringify({ contents: '<gpx version="1.1"/>' })
      : '{"accepted":true}');
    return;
  }
  if (request.url?.split('?')[0] === '/api/v1/catalog/trips' || request.url === `/api/v1/catalog/trips/${routeId}`) {
    forwarded = request.headers;
    const list = request.url.split('?')[0] === '/api/v1/catalog/trips';
    if (catalogStatus !== 200 && !list) {
      response.writeHead(catalogStatus, { 'content-type': 'application/problem+json' })
        .end(JSON.stringify({ status: catalogStatus, code: catalogStatus === 404 ? 'NOT_FOUND' : 'DEPENDENCY_UNAVAILABLE' }));
    }
    else {
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify(list
          ? { items: catalogStatus === 200 ? [catalogSummary] : [], next_cursor: null }
          : { ...catalogDetail, ...catalogDates }));
    }
    return;
  }
  if (request.url === `/api/v1/catalog/participation?trip_ids=${routeId}` && request.method === 'GET') {
    forwarded = request.headers;
    const member = request.headers.cookie === 'tropio_session=workspace-active';
    response.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({
        viewer_id: member ? dayId : null,
        trip_ids: [],
        joined_trip_ids: member ? [routeId] : [],
        saved_trip_ids: member ? [routeId] : [],
        owned_trip_ids: [],
      }));
    return;
  }
  if (request.url === `/api/v1/trips/${routeId}/roster` && request.method === 'GET') {
    forwarded = request.headers;
    response.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({
        viewer_id: dayId,
        items: [],
        occupied_slots: 0,
        capacity: 2,
        can_accept: true,
        can_manage: true,
      }));
    return;
  }
  if (request.url === `/api/v1/trips/${routeId}/roster/${dayId}` && request.method === 'PUT') {
    forwarded = request.headers;
    forwardedBody = (await Array.fromAsync(request)).map(chunk => chunk.toString()).join('');
    response.writeHead(204).end();
    return;
  }
  if (request.method === 'GET' && (request.url === '/api/v1/me/overview' || request.url === `/api/v1/me/visiting/${routeId}`)) {
    forwarded = request.headers;
    response.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ viewer_id: dayId }));
    return;
  }
  if (request.url === '/api/v1/feed?audience=world&limit=12&cursor=next-page' && request.method === 'GET') {
    forwarded = request.headers;
    response.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ viewer_id: dayId, items: [], next_cursor: null }));
    return;
  }
  if (request.url === '/api/v1/me/trips?collection=favorites&query=river' || request.url === `/api/v1/me/favorites/${routeId}`) {
    forwarded = request.headers;
    forwardedBody = (await Array.fromAsync(request)).map(chunk => chunk.toString()).join('');
    response.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify(request.url.includes('/trips?')
        ? { viewer_id: dayId, items: [], next_cursor: null }
        : { viewer_id: dayId, saved: true }));
    return;
  }
  if (request.url === `/api/v1/trips/${routeId}/applications` && request.method === 'POST') {
    forwarded = request.headers;
    forwardedBody = (await Array.fromAsync(request)).map(chunk => chunk.toString()).join('');
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'joined' }));
    return;
  }
  if (request.method === 'POST' && (request.url === departureChangesPath || request.url === `${departureChangesPath}/preview`)) {
    forwarded = request.headers;
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    if (request.url === departureChangesPath && JSON.parse(forwardedBody).preview_token === dayId) {
      response.writeHead(202, { 'content-type': 'application/json', 'location': departureChangeStatusPath })
        .end(JSON.stringify({ operation_id: requestId, status: 'pending' }));
      return;
    }
    const body = request.url.endsWith('/preview') ? { preview_token: revision } : { lifecycle: 'cancelled' };
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    return;
  }
  if (request.method === 'GET' && request.url === departureChangeStatusPath) {
    forwarded = request.headers;
    response.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ operation_id: requestId, status: 'succeeded' }));
    return;
  }
  if (request.url === `/api/v1/trips/${routeId}/archive` && request.method === 'POST') {
    forwarded = request.headers;
    request.resume();
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ trip_revision_id: revision, publication_id: null }));
    return;
  }
  if (request.url === '/api/v1/trips?cursor=a&limit=20') {
    forwarded = request.headers;
    response.writeHead(200, { 'content-type': 'application/json', 'x-request-id': requestId })
      .end(JSON.stringify({ items: [], next_cursor: null }));
    return;
  }
  if (request.url === `/api/v1/routes/${routeId}` && request.method === 'PUT') {
    forwarded = request.headers;
    forwardedBody = (await Array.fromAsync(request)).map(chunk => chunk.toString()).join('');
    response.writeHead(409, { 'content-type': 'application/problem+json; charset=utf-8', 'x-request-id': requestId })
      .end(JSON.stringify({
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'ROUTE_REVISION_CONFLICT',
        request_id: requestId,
        current_route_revision_id: revision,
      }));
    return;
  }
  if (request.url === `/api/v1/routes/${routeId}` && request.method === 'PATCH') {
    forwarded = request.headers;
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    const { target, changes } = JSON.parse(forwardedBody);
    response.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({
        route_id: routeId,
        route_revision_id: revision,
        target,
        changes,
      }));
    return;
  }
  if (request.url === reorderPreviewPath && request.method === 'POST') {
    forwarded = request.headers;
    forwardedBody = Buffer.concat(await Array.fromAsync(request)).toString();
    response.writeHead(422, { 'content-type': 'application/problem+json', 'x-request-id': requestId }).end(JSON.stringify({
      code: 'ROUTE_REORDER_CONNECTION_UNAVAILABLE',
      status: 422,
      route_connection: unavailableConnection,
    }));
    return;
  }
  if (request.url === `/api/v1/days/${dayId}/route`) {
    request.socket.destroy();
    return;
  }
  if (request.url === `/api/v1/pois/${routeId}/media/${revision}`
    || request.url === `/api/v1/users/${routeId}/avatars/${dayId}`
    || request.url === `/api/v1/catalog/trips/${routeId}/covers/${dayId}`
    || request.url === `/api/v1/trips/${routeId}/covers/${dayId}`) {
    forwarded = request.headers;
    response.writeHead(200, { 'content-type': 'image/png', 'x-request-id': requestId }).end(picture);
    return;
  }
  if (request.url === '/api/v1/auth/register') {
    forwarded = request.headers;
    request.resume();
    response.writeHead(202, {
      'set-cookie': [
        'tropio_registration=register-session; HttpOnly; SameSite=Strict; Path=/',
        'tropio_session=current-session; HttpOnly; SameSite=Lax; Path=/',
        'unrelated=hidden; HttpOnly; Path=/',
      ],
      'x-request-id': request.headers['x-request-id'] ?? requestId,
    }).end();
    return;
  }
  if (request.url === '/api/v1/auth/logout') {
    response.writeHead(204, {
      'set-cookie': 'tropio_session=; Max-Age=0; HttpOnly; Path=/',
    }).end();
    return;
  }
  if (request.url === '/api/v1/me' && identityDisconnected) {
    request.socket.destroy();
    return;
  }
  if (request.url === '/api/v1/me' && request.headers.cookie === 'tropio_session=workspace-active') {
    if (request.method === 'PATCH') {
      forwardedBody = (await Array.fromAsync(request)).map(chunk => chunk.toString()).join('');
    }
    response.writeHead(200, { 'content-type': 'application/json', 'x-request-id': requestId })
      .end(JSON.stringify({
        id: routeId,
        display_name: 'Путешественник',
        bio: null,
        avatar: null,
        csrf_token: 'workspace-csrf-fixture',
      }));
    return;
  }
  if (request.url?.startsWith('/api/v1/users/') || request.url === '/api/v1/me') {
    forwarded = request.headers;
    if (request.url === `/api/v1/users/${routeId}` || request.url === `/api/v1/users/${routeId}/overview`) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(request.url.endsWith('/overview')
        ? {
            rating: { average: null, count: 0 },
            trips: null,
            level: null,
            achievements: [],
          }
        : {
            id: routeId,
            display_name: 'Организатор ленты',
            bio: null,
            avatar: null,
          }));
      return;
    }
    const publicProfile = request.url.startsWith('/api/v1/users/');
    const status = publicProfile ? 400 : 401;
    const id = request.headers['x-request-id'] ?? requestId;
    response.writeHead(status, {
      'content-type': 'application/problem+json',
      'x-request-id': id,
    }).end(JSON.stringify({
      type: 'about:blank',
      title: publicProfile ? 'Invalid request' : 'Session required',
      status,
      code: publicProfile ? 'INVALID_REQUEST' : 'SESSION_REQUIRED',
      request_id: id,
    }));
    return;
  }
  if (request.method !== 'GET' || request.url !== '/api/v1/health') {
    response.writeHead(404).end();
    return;
  }

  response.writeHead(upstreamStatus, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ status: upstreamStatus === 200 ? 'ok' : 'unavailable' }));
});

afterAll(async () => {
  if (upstream.listening) {
    upstream.close();
    await once(upstream, 'close');
  }
});

await once(upstream.listen(0, '127.0.0.1'), 'listening');
const address = upstream.address();

if (!address || typeof address === 'string') {
  throw new Error('The BFF test server did not bind to an HTTP port');
}

await setup({
  rootDir: fileURLToPath(new URL('..', import.meta.url)),
  browser: false,
  server: true,
  build: true,
  env: {
    NUXT_BFF_BASE_URL: `http://127.0.0.1:${address.port}`,
    NUXT_BFF_PROXY_SECRET: 'identity-proxy-test-only',
    NUXT_LOCAL_DEMO_LOGIN: '1',
  },
});

it('prefills the fixed test account on the locally built login page', async () => {
  const response = await fetch('/api/dev/login-prefill');
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ email: demoAccount.email, password: demoAccount.password });
});

it('keeps the local prefill endpoint same-origin', async () => {
  const response = await fetch('/api/dev/login-prefill', { headers: { origin: 'https://other.example' } });
  expect(response.status).toBe(404);
});

it('preserves OAuth browser redirects and scopes the temporary cookies', async () => {
  const start = await fetch('/api/v1/auth/oauth/yandex/start?returnTo=%2Fprofile', { redirect: 'manual' });
  expect(start.status).toBe(303);
  expect(start.headers.get('location')).toBe('https://oauth.yandex.ru/authorize?response_type=code');
  expect(start.headers.get('referrer-policy')).toBe('no-referrer');
  expect(start.headers.getSetCookie()).toEqual(['tropio_oauth=test-proof; Path=/api/v1/auth/oauth; HttpOnly']);
  expect(forwardedRouteView).toBe('/api/v1/auth/oauth/yandex/start?returnTo=%2Fprofile');

  const callback = await fetch('/api/v1/auth/oauth/yandex/callback?code=test-code&state=test-state', {
    redirect: 'manual',
    headers: { cookie: 'tropio_oauth=test-proof; unrelated=test' },
  });
  expect(callback.status).toBe(303);
  expect(callback.headers.get('location')).toBe('/register?oauth=confirm');
  expect(forwarded.cookie).toBe('tropio_oauth=test-proof');
  expect(forwardedRouteView).toBe('/api/v1/auth/oauth/yandex/callback?code=test-code&state=test-state');
  for (const [state, resource] of [['place-subscription', 'pois'], ['author-subscription', 'organizers']]) {
    const response = await fetch(`/api/v1/auth/oauth/yandex/callback?code=test-code&state=${state}`, { redirect: 'manual' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`/${resource}/${dayId}#poi-author-subscription`);
  }
  for (const [state, path] of [
    ['place-report', `/pois/${dayId}#report-place`],
    ['photo-report', `/pois/${dayId}#report-photo-${revision}`],
    ['report-status', `/poi-reports/${dayId}`],
  ]) {
    const response = await fetch(`/api/v1/auth/oauth/yandex/callback?code=test-code&state=${state}`, { redirect: 'manual' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(path);
  }
  const invalidReport = await fetch('/api/v1/auth/oauth/yandex/callback?code=test-code&state=unsafe-report', { redirect: 'manual' });
  expect(invalidReport.status).toBe(503);
  expect(invalidReport.headers.get('location')).toBeNull();
  const unsafe = await fetch('/api/v1/auth/oauth/yandex/callback?code=test-code&state=unsafe-subscription', { redirect: 'manual' });
  expect(unsafe.status).toBe(503);
  expect(unsafe.headers.get('location')).toBeNull();
  const unexpected = await fetch('/api/v1/auth/oauth/yandex/start?returnTo=untrusted', { redirect: 'manual' });
  expect(unexpected.status).toBe(503);
  expect(unexpected.headers.get('location')).toBeNull();
});

it('requires server-side owner access before serving the admin page', async () => {
  const guest = await fetch('/admin');
  expect(guest.status).toBe(404);
  const invalid = await fetch('/admin', { headers: { cookie: `tropio_owner=${'f'.repeat(43)}` } });
  expect(invalid.status).toBe(404);
  const listReads = adminUserListReads;
  const owner = await fetch('/admin', { headers: { cookie: `tropio_owner=${ownerProof}` } });
  expect(owner.status).toBe(200);
  expect(owner.headers.get('x-robots-tag')).toContain('noindex');
  const html = await owner.text();
  expect(html).toContain('Имя или почта');
  expect(html).toContain('href="/admin/handbook/index.html"');
  expect(html).toContain('Документация, новая вкладка');
  expect(html).not.toContain('Доступ владельца подтверждён');
  expect(html).not.toContain('Демонстрационные данные');
  expect(html).not.toContain(ownerProof);
  expect(adminUserListReads).toBe(listReads);
});

it('requires owner access for both the handbook and its document bundle', async () => {
  for (const file of ['index.html', 'generated/documents.js']) {
    const url = `/admin/handbook/${file}`;
    const guest = await fetch(url);
    expect(guest.status).toBe(404);
    expect(guest.headers.get('cache-control')).toBe('private, no-store');
    expect(guest.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(guest.headers.get('vary')).toContain('Cookie');
    const member = await fetch(url, { headers: { cookie: `tropio_owner=${'f'.repeat(43)}` } });
    expect(member.status).toBe(404);
    expect(member.headers.get('x-robots-tag')).toContain('noindex');
  }
});

it('forwards owner user searches privately with the API session cookie', async () => {
  const url = '/api/v1/admin/users?q=%D0%9A%D0%B8%D0%BC&status=active&page=2';
  const response = await fetch(url, {
    headers: { cookie: `tropio_session=${ownerProof}; tropio_owner=irrelevant; unrelated=test` },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toContain('Cookie');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(forwardedRouteView).toBe(url);
  expect(forwarded.cookie).toBe(`tropio_session=${ownerProof}`);
  expect(await response.json()).toEqual({ items: [], has_more: false });
  expect((await fetch(url)).status).toBe(401);
  expect((await fetch(url, { headers: { cookie: 'tropio_session=member' } })).status).toBe(404);
});

it('returns the BFF health response through the Nuxt origin', async () => {
  const response = await fetch('/api/v1/health');

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

it.each([
  ['feed-comment', `/api/v1/feed/entries/post/${routeId}/comments/${dayId}/reports`, { action: 'hide', basis: 'Проверено' }],
  ['feed-entry', `/api/v1/feed/entries/post/${routeId}/reports`, { action: 'hide', basis: 'Проверено' }],
  ['trip-review', `/api/v1/trips/${routeId}/reviews/${dayId}/reports`, { action: 'hide', basis: 'Проверено', review_version: 'a'.repeat(64) }],
] as const)('forwards %s reports and moderation through private scoped routes', async (kind, report, decision) => {
  const queue = `/api/v1/admin/${kind}-reports`;
  const url = `${queue}?q=%D1%82%D1%80%D0%BE%D0%BF%D0%B0&status=pending&limit=2`;
  const headers = { cookie: `tropio_session=${ownerProof}; tropio_owner=irrelevant; unrelated=test` };
  const response = await fetch(url, { headers });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toContain('Cookie');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(forwardedRouteView).toBe(url);
  expect(forwarded.cookie).toBe(`tropio_session=${ownerProof}`);

  expect((await fetch(`${queue}/${dayId}`, { headers })).status).toBe(200);
  const mutation = { ...headers, 'content-type': 'application/json', 'x-csrf-token': ownerProof };
  expect((await fetch(`${queue}/${dayId}/decision`, {
    method: 'POST',
    headers: mutation,
    body: JSON.stringify(decision),
  })).status).toBe(200);
  expect(forwarded['x-csrf-token']).toBe(ownerProof);
  expect(JSON.parse(forwardedBody)).toEqual(decision);

  const submitted = await fetch(report, {
    method: 'POST',
    headers: mutation,
    body: JSON.stringify({ reason: 'На проверку' }),
  });
  expect(submitted.status).toBe(204);
  expect(submitted.headers.get('cache-control')).toBe('private, no-store');
  expect(forwardedRouteView).toBe(report);
  expect(JSON.parse(forwardedBody)).toEqual({ reason: 'На проверку' });
  expect((await fetch(`${queue}/${dayId}/decision`, { method: 'GET', headers })).status).toBe(404);
});

it('forwards guest and signed-in review reads and protects the review write', async () => {
  const list = `/api/v1/catalog/trips/${routeId}/reviews?cursor=next`;
  const write = `/api/v1/trips/${routeId}/review`;
  const response = await fetch(list);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toContain('Cookie');
  expect(forwardedRouteView).toBe(list);
  expect(forwarded.cookie).toBeUndefined();
  const headers = { cookie: `tropio_session=${ownerProof}; unrelated=test` };
  expect((await fetch(list, { headers })).status).toBe(200);
  expect(forwarded.cookie).toBe(`tropio_session=${ownerProof}`);
  const body = { stars: 4, text: '' };
  expect((await fetch(write, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json', 'x-csrf-token': ownerProof },
    body: JSON.stringify(body),
  })).status).toBe(200);
  expect(forwarded['x-csrf-token']).toBe(ownerProof);
  expect(JSON.parse(forwardedBody)).toEqual(body);
  expect((await fetch(write, { headers })).status).toBe(404);
  expect((await fetch(list, { method: 'PUT', headers })).status).toBe(404);
});

it('proxies review threads and mutations with private cache headers and scoped credentials', async () => {
  const replies = `/api/v1/catalog/trips/${routeId}/reviews/${dayId}/replies?cursor=next`;
  const write = `/api/v1/trips/${routeId}/reviews/${dayId}`;
  const session = { cookie: `tropio_session=${ownerProof}; unrelated=test` };
  const read = await fetch(replies);
  expect(read.status).toBe(200);
  expect(read.headers.get('cache-control')).toBe('private, no-store');
  expect(read.headers.get('vary')).toContain('Cookie');
  expect(forwardedRouteView).toBe(replies);
  expect(forwarded.cookie).toBeUndefined();
  expect((await fetch(replies, { headers: session })).status).toBe(200);
  expect(forwarded.cookie).toBe(`tropio_session=${ownerProof}`);
  const headers = { ...session, 'content-type': 'application/json', 'x-csrf-token': ownerProof };
  const mutations = [
    {
      path: '/replies',
      method: 'POST',
      body: { text: 'Спасибо за отзыв.', client_request_id: routeId },
      status: 200,
    },
    {
      path: '/useful',
      method: 'PUT',
      body: { useful: true },
      status: 200,
    },
    {
      path: `/replies/${routeId}/reports`,
      method: 'POST',
      body: { reason: 'Проверить ответ.' },
      status: 204,
    },
  ];
  for (const { path, method, body, status } of mutations) {
    const response = await fetch(write + path, { method, headers, body: JSON.stringify(body) });
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(forwardedRouteView).toBe(write + path);
    expect(forwarded['x-csrf-token']).toBe(ownerProof);
    expect(JSON.parse(forwardedBody)).toEqual(body);
  }
  expect((await fetch(write + '/useful', { headers: session })).status).toBe(404);
});

it.each(['/', '/login', '/feed', '/chats', '/trips', '/map', '/profile'])('renders the shared session splash in SSR at %s without the API-scoped cookie', async (path) => {
  const response = await fetch(path);
  const html = await response.text();

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const splash = html.match(/<div\b[^>]*class="session-splash"[^>]*>[\s\S]*?<\/div>/)?.[0] ?? '';
  expect(splash).toMatch(/<source\b[^>]*media="\(prefers-reduced-motion: reduce\)"[^>]*srcset="[^"]+\.png"/);
  expect(splash).toMatch(/<img\b[^>]*src="[^"]+\.gif"/);
  expect(splash).toMatch(/<span\b[^>]*role="status"[^>]*>Проверяем сессию/);
  expect(html).not.toContain('<h1>Вход по почте</h1>');
  expect(html).not.toContain('<nav aria-label="Основная навигация"');
});

it('renders the Russian document language and product title at the entry route', async () => {
  const response = await fetch('/');
  const html = await response.text();

  expect(response.status).toBe(200);
  expect(html).toMatch(/<html\b[^>]*\blang="ru"/);
  expect(html).toContain('<title>Тру-ла-ла</title>');
});

it('uses the public product name in the app installation manifest', async () => {
  const response = await fetch('/manifest.webmanifest');

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ name: 'Тру-ла-ла', short_name: 'Тру-ла-ла' });
});

it.each(['/', '/login'])('sends an SSR request with a verified session at %s to the feed', async (path) => {
  const response = await fetch(path, {
    headers: { cookie: 'tropio_session=workspace-active' },
    redirect: 'manual',
  });

  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe('/feed');
  expect(response.headers.get('cache-control')).toBe('no-store');
});

it('preserves the participation destination on the sign-in link below registration', async () => {
  const destination = `/catalog/${routeId}#participation`;
  const response = await fetch('/register?' + new URLSearchParams({ returnTo: destination }));
  const html = await response.text();
  expect(response.status).toBe(200);
  expect(html).toContain('Уже есть аккаунт?');
  const signIn = html.match(/<a\b[^>]*href="([^"]+)"[^>]*>\s*Войти\s*<\/a>/);
  expect(signIn).toBeTruthy();
  const target = new URL(signIn![1]!, 'http://localhost');
  expect(target.pathname).toBe('/login');
  expect(target.searchParams.get('returnTo')).toBe(destination);
  expect(html).toMatch(/<a\b(?=[^>]*class="account-brand")(?=[^>]*href="\/catalog")[^>]*>/);
});

it.each([
  ['/feed', 'Лента', 'Загружаем ленту…'],
  ['/chats', 'Беседы', 'Загружаем беседы'],
  [`/chats/${routeId}`, 'Беседы', 'Загружаем переписку'],
])('renders the private start state and navigation at %s with an active session', async (path, label, content) => {
  const response = await fetch(path, { headers: { cookie: 'tropio_session=workspace-active' } });
  const html = await response.text();

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(html).toContain('>' + content + '</');
  expect(html).toContain(`<title>${label} · Тру-ла-ла</title>`);
  const navigation = html.match(/<nav\b[^>]*aria-label="Основная навигация"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '';
  expect([...navigation.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(link => link[1]))
    .toEqual(['/feed', '/catalog', '/trips', '/chats']);
  expect(html).not.toContain('workspace-csrf-fixture');
  expect(html).not.toContain('workspace-active');
});

it.each([
  ['/', '/catalog', null],
  ['/map', '/login', '/map'],
  ['/chats', '/login', '/chats'],
  [`/chats/${routeId}`, '/login', `/chats/${routeId}`],
])('sends an expired SSR session at %s to %s', async (path, destination, returnTo) => {
  const response = await fetch(path, {
    headers: { cookie: 'tropio_session=workspace-expired' },
    redirect: 'manual',
  });
  const location = new URL(response.headers.get('location') ?? '/', 'http://localhost');

  expect(response.status).toBe(302);
  expect(location.pathname).toBe(destination);
  expect(location.searchParams.get('returnTo')).toBe(returnTo);
});

it.each(['/', '/login', '/feed', '/chats'])('returns 503 at %s when session verification is unavailable', async (path) => {
  identityDisconnected = true;
  try {
    const response = await fetch(path, {
      headers: { cookie: 'tropio_session=workspace-active' },
      redirect: 'manual',
    });

    expect(response.status).toBe(503);
    expect(response.headers.get('location')).toBeNull();
  }
  finally {
    identityDisconnected = false;
  }
});

it('returns a gateway error when the BFF health check fails', async () => {
  upstreamStatus = 503;

  try {
    const response = await fetch('/api/v1/health');

    expect(response.status).toBe(502);
  }
  finally {
    upstreamStatus = 200;
  }
});

it('forwards Identity cookies and Origin through the Nuxt proxy with an empty 202 response', async () => {
  const response = await fetch('/api/v1/auth/register', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'cookie': 'tropio_registration=previous; ignored=secret; tropio_session=active',
      'origin': 'http://127.0.0.1:3000',
      'x-request-id': requestId,
      'x-forwarded-for': '203.0.113.10',
      'x-tropio-client-ip': '203.0.113.11',
      'x-tropio-proxy-secret': 'forged',
    },
    body: JSON.stringify({ email: 'local@example.test', password: 'long-local-password', accepted_terms: true }),
  });
  expect(response.status).toBe(202);
  expect(await response.text()).toBe('');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('x-request-id')).toBe(requestId);
  expect(response.headers.getSetCookie()).toEqual([
    'tropio_registration=register-session; HttpOnly; SameSite=Strict; Path=/',
    'tropio_session=current-session; HttpOnly; SameSite=Lax; Path=/',
  ]);
  expect(forwarded.cookie).toBe('tropio_session=active; tropio_registration=previous');
  expect(forwarded.origin).toBe('http://127.0.0.1:3000');
  expect(forwarded['x-request-id']).toBe(requestId);
  expect(forwarded['x-forwarded-for']).toBeUndefined();
  expect(forwarded['x-tropio-client-ip']).toMatch(/^(?:::ffff:)?127\.0\.0\.1$/);
  expect(forwarded['x-tropio-proxy-secret']).toBe('identity-proxy-test-only');
});

it('forwards departure cancellation preview and confirmation with private session and command headers', async () => {
  const origin = 'http://127.0.0.1:3000';
  const headers = {
    'content-type': 'application/json',
    'origin': origin,
    'cookie': 'tropio_session=active; ignored=secret',
    'x-csrf-token': 'local-token',
  };
  const preview = await fetch(`${departureChangesPath}/preview`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'cancel' }),
  });
  expect(preview.status).toBe(200);
  expect(await preview.json()).toEqual({ preview_token: revision });
  expect(preview.headers.get('cache-control')).toBe('private, no-store');
  expect(preview.headers.get('vary')).toBe('Cookie');
  expect(JSON.parse(forwardedBody)).toEqual({ action: 'cancel' });
  expect(forwarded.cookie).toBe('tropio_session=active');
  expect(forwarded.origin).toBe(origin);
  expect(forwarded['x-csrf-token']).toBe('local-token');

  const confirmation = await fetch(departureChangesPath, {
    method: 'POST',
    headers: { ...headers, 'idempotency-key': requestId },
    body: JSON.stringify({ preview_token: revision }),
  });
  expect(confirmation.status).toBe(200);
  expect(await confirmation.json()).toEqual({ lifecycle: 'cancelled' });
  expect(confirmation.headers.get('cache-control')).toBe('private, no-store');
  expect(JSON.parse(forwardedBody)).toEqual({ preview_token: revision });
  expect(forwarded['idempotency-key']).toBe(requestId);
  expect((await fetch(departureChangesPath, { headers })).status).toBe(404);
});

it('preserves the accepted departure reschedule status location through the private proxy', async () => {
  const headers = { cookie: 'tropio_session=active; ignored=secret' };
  const confirmation = await fetch(departureChangesPath, {
    method: 'POST',
    headers: { ...headers, 'idempotency-key': requestId, 'content-type': 'application/json' },
    body: JSON.stringify({ preview_token: dayId }),
  });
  expect(confirmation.status).toBe(202);
  expect(await confirmation.json()).toEqual({ operation_id: requestId, status: 'pending' });
  expect(confirmation.headers.get('location')).toBe(departureChangeStatusPath);
  const status = await fetch(departureChangeStatusPath, { headers });
  expect(status.status).toBe(200);
  expect(await status.json()).toEqual({ operation_id: requestId, status: 'succeeded' });
  expect(status.headers.get('cache-control')).toBe('private, no-store');
  expect(status.headers.get('vary')).toBe('Cookie');
  expect(forwarded.cookie).toBe('tropio_session=active');
});

it('preserves account deletion responses while isolating the receipt from browser credentials', async () => {
  const origin = 'http://127.0.0.1:3000';
  const headers = {
    'content-type': 'application/json',
    'origin': origin,
    'cookie': 'tropio_session=active; ignored=secret',
    'x-csrf-token': 'local-token',
    'idempotency-key': requestId,
  };
  const post = (path: string, body: object) => fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });

  const preview = await post(deletionPreviewPath, {});
  expect(preview.status).toBe(200);
  expect(await preview.json()).toMatchObject({ operation_id: revision, published_place_count: 2, status_token: ownerProof });
  expect(preview.headers.get('cache-control')).toBe('no-store');
  expect(preview.headers.getSetCookie()).toEqual([]);

  const command = { operation_id: revision, password: 'current-test-password' };
  const accepted = await post(deletionConfirmationPath, command);
  expect(accepted.status).toBe(202);
  expect(await accepted.json()).toEqual({ operation_id: revision, state: 'processing' });
  expect(accepted.headers.get('cache-control')).toBe('no-store');
  expect(accepted.headers.getSetCookie()).toEqual([]);
  expect(JSON.parse(forwardedBody)).toEqual(command);
  expect(forwarded['idempotency-key']).toBe(requestId);
  expect(forwarded['x-csrf-token']).toBe('local-token');
  expect(forwarded.cookie).toBe('tropio_session=active');

  const proof = { operation_id: revision, status_token: ownerProof };
  const status = await post(deletionStatusPath, proof);
  expect(status.status).toBe(200);
  expect(await status.json()).toEqual({ operation_id: revision, state: 'completed' });
  expect(status.headers.get('cache-control')).toBe('no-store');
  expect(status.headers.getSetCookie()).toEqual([]);
  expect(forwardedRouteView).toBe(deletionStatusPath);
  expect(JSON.parse(forwardedBody)).toEqual(proof);
  expect(forwarded.origin).toBe(origin);
  expect(forwarded.cookie).toBeUndefined();
  expect(forwarded['x-csrf-token']).toBeUndefined();
  expect(forwarded['idempotency-key']).toBeUndefined();
});

it('preserves an empty 204 response and the expired session cookie', async () => {
  const response = await fetch('/api/v1/auth/logout', {
    method: 'POST',
    headers: { 'x-csrf-token': 'local-token', 'origin': 'http://127.0.0.1:3000' },
  });
  expect(response.status).toBe(204);
  expect(await response.text()).toBe('');
  expect(response.headers.getSetCookie()).toEqual(['tropio_session=; Max-Age=0; HttpOnly; Path=/']);
});

it.each([
  ['/api/v1/me', 401, 'SESSION_REQUIRED'],
  ['/api/v1/users/%3Fbad-id', 400, 'INVALID_REQUEST'],
])('preserves BFF problem details through Nuxt for %s', async (url, status, code) => {
  const response = await fetch(url, { headers: { 'x-request-id': requestId } });
  const payload = await response.text();
  expect(response.status, payload).toBe(status);
  expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  expect(response.headers.get('x-request-id')).toBe(requestId);
  expect(JSON.parse(payload)).toMatchObject({ status, code, request_id: requestId });
});

it('maps an unavailable Identity upstream to a correlated 503 Problem', async () => {
  identityDisconnected = true;
  try {
    const response = await fetch('/api/v1/me', { headers: { 'x-request-id': requestId } });
    expect(response.status).toBe(503);
    expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json/);
    expect(response.headers.get('x-request-id')).toBe(requestId);
    expect(await response.json()).toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE', request_id: requestId });
  }
  finally {
    identityDisconnected = false;
  }
});

it('keeps the visitor overview independent of the signed-in viewer', async () => {
  const response = await fetch('/api/v1/users/%3Fbad-id/overview', {
    headers: { 'cookie': 'tropio_session=workspace-active', 'x-csrf-token': 'local-token' },
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  expect(forwarded.cookie).toBeUndefined();
  expect(forwarded['x-csrf-token']).toBeUndefined();
});

it('passes Travel pagination and only the session cookie', async () => {
  const response = await fetch('/api/v1/trips?cursor=a&limit=20', {
    headers: { cookie: 'tropio_session=current; tropio_registration=pending; ignored=value' },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ items: [], next_cursor: null });
  expect(forwarded.cookie).toBe('tropio_session=current');
});

it('relays the Geo conflict and preserves the write body, CSRF, Origin and command key', async () => {
  const body = JSON.stringify({
    route_revision_id: null,
    points: [],
    tracks: [],
    padding: 'a'.repeat(16_000),
  });
  const response = await fetch(`/api/v1/routes/${routeId}`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': 'csrf',
      'idempotency-key': revision,
      'origin': 'http://127.0.0.1:3000',
      'cookie': 'tropio_session=active',
    },
    body,
  });
  expect(response.status).toBe(409);
  expect(response.headers.get('x-request-id')).toBe(requestId);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toMatchObject({ code: 'ROUTE_REVISION_CONFLICT', current_route_revision_id: revision, request_id: requestId });
  expect(forwarded).toMatchObject({
    'content-type': 'application/json',
    'x-csrf-token': 'csrf',
    'idempotency-key': revision,
    'origin': 'http://127.0.0.1:3000',
    'cookie': 'tropio_session=active',
  });
  expect(forwardedBody).toBe(body);
});

it('forwards a Unicode route edit with its session and idempotency key', async () => {
  const target = { kind: 'track', id: dayId };
  const changes = { description: '🧭'.repeat(4_000) };
  const body = JSON.stringify({ route_revision_id: dayId, target, changes });
  const response = await fetch(`/api/v1/routes/${routeId}`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': 'csrf',
      'idempotency-key': revision,
      'origin': 'http://127.0.0.1:3000',
      'cookie': 'tropio_session=active',
    },
    body,
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    route_id: routeId,
    route_revision_id: revision,
    target,
    changes,
  });
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(forwarded).toMatchObject({
    'x-csrf-token': 'csrf',
    'idempotency-key': revision,
    'origin': 'http://127.0.0.1:3000',
    'cookie': 'tropio_session=active',
  });
  expect(forwardedBody).toBe(body);
});

it('rejects a route text edit above the 64 KiB proxy limit before forwarding', async () => {
  const previousBody = forwardedBody;
  const response = await fetch(`/api/v1/routes/${routeId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ changes: { description: 'а'.repeat(32_768) } }),
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  expect(forwardedBody).toBe(previousBody);
});

it('forwards a large route reorder preview with session and preserves the failing pair', async () => {
  const body = JSON.stringify({
    route_revision_id: revision,
    point_ids: Array.from({ length: 250 }, (_, index) => `6933c278-1263-4f4e-a23e-${String(index).padStart(12, '0')}`),
    connections: [{
      start_point_id: dayId,
      end_point_id: invitationId,
      build_mode: 'automatic',
      transport_mode: 'foot',
    }],
  });
  const response = await fetch(reorderPreviewPath, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': 'csrf',
      'origin': 'http://127.0.0.1:3000',
      'cookie': 'tropio_session=active; tropio_registration=temporary',
    },
    body,
  });
  expect(response.status).toBe(422);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toMatchObject({
    code: 'ROUTE_REORDER_CONNECTION_UNAVAILABLE',
    route_connection: unavailableConnection,
  });
  expect(forwarded).toMatchObject({
    'x-csrf-token': 'csrf',
    'origin': 'http://127.0.0.1:3000',
    'cookie': 'tropio_session=active',
  });
  expect(forwarded['idempotency-key']).toBeUndefined();
  expect(forwardedBody).toBe(body);
});

it('proxies only the allowed AI preview operations with session, origin and CSRF headers', async () => {
  const headers = {
    'content-type': 'application/json',
    'cookie': 'tropio_session=active; tropio_registration=temporary; ignored=hidden',
    'origin': 'http://127.0.0.1:3000',
    'x-csrf-token': 'csrf',
    'x-request-id': requestId,
    'x-other-secret': 'unrelated',
    'idempotency-key': revision,
  };
  for (const [url, body] of [
    [aiPreviewPath, JSON.stringify({
      city: 'Томск',
      days: 3,
      transport_mode: 'foot',
      interests: ['culture'],
    })],
    [aiRoadTripPath, JSON.stringify({ road_trip_token: 'a'.repeat(15_996) + '.sig' })],
    [aiConfirmPath, JSON.stringify({ version_token: 'a'.repeat(499_996) + '.sig' })],
    [aiDialogPath, JSON.stringify({
      messages: Array.from({ length: 50 }, () => ({ role: 'user', text: 'а'.repeat(500) })),
      version_token: 'a'.repeat(499_996) + '.sig',
    })],
  ] as const) {
    const response = await fetch(url, { method: 'POST', headers, body });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Cookie');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(forwardedRouteView).toBe(url);
    expect(forwarded).toMatchObject({
      'cookie': 'tropio_session=active',
      'origin': 'http://127.0.0.1:3000',
      'x-csrf-token': 'csrf',
    });
    expect(forwarded['x-other-secret']).toBeUndefined();
    expect(forwarded['idempotency-key']).toBeUndefined();
    expect(forwardedBody).toBe(body);
  }
  const confirmedBody = forwardedBody;
  for (const [url, method, status, body] of [
    [aiConfirmPath, 'POST', 400, JSON.stringify({ version_token: 'a'.repeat(512 * 1024) })],
    [aiPreviewPath, 'POST', 400, JSON.stringify({ unexpected: 'a'.repeat(8192) })],
    [aiRoadTripPath, 'POST', 400, JSON.stringify({ road_trip_token: 'a'.repeat(16 * 1024) })],
    [aiConfirmPath, 'GET', 404, undefined],
    [aiPreviewPath, 'GET', 404, undefined],
    [aiRoadTripPath, 'GET', 404, undefined],
    [aiConfirmPath + '/extra', 'POST', 404, '{}'],
  ] as const) {
    const response = await fetch(url, { method, headers, body });
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Cookie');
    expect(forwardedBody).toBe(confirmedBody);
  }
  const denied = await fetch(aiPreviewPath, { method: 'POST', headers: { ...headers, 'x-csrf-token': 'expired' }, body: '{}' });
  expect(denied.status).toBe(403);
  expect(denied.headers.get('cache-control')).toBe('private, no-store');
  expect(denied.headers.get('vary')).toBe('Cookie');
  expect(await denied.json()).toMatchObject({ code: 'CSRF_REJECTED' });
});

it('interrupts AI preview work at the upstream when the client leaves', async () => {
  waitForAiPreviewAbort = true;
  aiPreviewStarted = false;
  aiPreviewInterrupted = false;
  const controller = new AbortController();
  const pending = fetch(aiPreviewPath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': 'csrf' },
    body: '{}',
    signal: controller.signal,
  }).catch((error: unknown) => error);
  try {
    await vi.waitFor(() => expect(aiPreviewStarted).toBe(true), { timeout: 2000 });
    controller.abort();
    await expect(pending).resolves.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(aiPreviewInterrupted).toBe(true), { timeout: 2000 });
  }
  finally {
    waitForAiPreviewAbort = false;
    controller.abort();
  }
});

it('serves POI images without modifying the bytes or enabling caching', async () => {
  const response = await fetch(`/api/v1/pois/${routeId}/media/${revision}`);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/png');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(picture);
});

it.each([
  [`/api/v1/users/${routeId}/avatars/${dayId}`, undefined],
  [`/api/v1/catalog/trips/${routeId}/covers/${dayId}`, undefined],
  [`/api/v1/trips/${routeId}/covers/${dayId}`, 'tropio_session=active'],
])('proxies image bytes and scopes credentials at %s', async (path, cookie) => {
  const response = await fetch(path!, { headers: { cookie: 'tropio_session=active; ignored=other' } });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(response.headers.get('content-type')).toBe('image/png');
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(picture);
  expect(forwarded.cookie).toBe(cookie);
});

it('forwards an avatar upload with profile edits above the ordinary form size', async () => {
  const body = JSON.stringify({ display_name: 'Анна', avatar: { content_type: 'image/png', data_base64: 'a'.repeat(16 * 1024) } });
  const response = await fetch('/api/v1/me', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'cookie': 'tropio_session=workspace-active', 'x-csrf-token': 'workspace-csrf-fixture' },
    body,
  });
  expect(response.status).toBe(200);
  expect(forwardedBody).toBe(body);
});

it('rejects undeclared editor operations and encoded route separators', async () => {
  const unexpected = await fetch(`/api/v1/routes/${routeId}`, { method: 'DELETE' });
  const invalid = await fetch('/api/v1/routes/%2Fshadow');
  expect(unexpected.status).toBe(404);
  expect(await unexpected.json()).toMatchObject({ code: 'NOT_FOUND' });
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toMatchObject({ code: 'INVALID_REQUEST' });
});

it.each(routeViewReads)('forwards only public GET requests without credentials at %s', async (path) => {
  const response = await fetch(path, { headers: {
    'cookie': 'tropio_session=active',
    'origin': 'http://127.0.0.1:3000',
    'x-csrf-token': 'ignored',
    'x-request-id': requestId,
  } });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(forwardedRouteView).toBe(path);
  expect(forwarded['x-request-id']).toBe(requestId);
  expect(forwarded.cookie).toBeUndefined();
  expect(forwarded.origin).toBeUndefined();
  expect(forwarded['x-csrf-token']).toBeUndefined();
  expect((await fetch(path, { method: 'PUT' })).status).toBe(404);
});

it.each(draftRouteReads)('proxies private route reads with the session cookie and no caching at %s', async (path) => {
  const guest = await fetch(path);
  expect(guest.status).toBe(401);
  expect(await guest.json()).toMatchObject({ code: 'SESSION_REQUIRED' });
  const owner = await fetch(path, { headers: {
    'cookie': 'tropio_session=active; irrelevant=ignored',
    'x-request-id': requestId,
  } });
  expect(owner.status).toBe(200);
  expect(owner.headers.get('cache-control')).toBe('private, no-store');
  expect(forwardedRouteView).toBe(path);
  expect(forwarded.cookie).toBe('tropio_session=active');
  expect(forwarded['x-request-id']).toBe(requestId);
  expect((await fetch(path, { method: 'PUT' })).status).toBe(404);
});

it.each([placeSearchPath, placeSelectionPath])('proxies private place search reads at %s', async (path) => {
  const guest = await fetch(path);
  expect(guest.status).toBe(401);
  expect(await guest.json()).toMatchObject({ code: 'SESSION_REQUIRED' });
  const response = await fetch(path, { headers: {
    'cookie': 'tropio_session=active; irrelevant=ignored',
    'origin': 'https://other.example',
    'x-csrf-token': 'ignored',
    'idempotency-key': requestId,
    'x-request-id': requestId,
  } });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Cookie');
  expect(forwardedRouteView).toBe(path);
  expect(forwarded.cookie).toBe('tropio_session=active');
  expect(forwarded['x-request-id']).toBe(requestId);
  expect(forwarded.origin).toBeUndefined();
  expect(forwarded['x-csrf-token']).toBeUndefined();
  expect(forwarded['idempotency-key']).toBeUndefined();
  expect((await fetch(path, { method: 'PUT' })).status).toBe(404);
});

it.each([
  {
    requests: duplicateModerationRequests,
    name: 'POI duplicates',
    statusPath: `${duplicateReportPath}/${routeId}`,
    casePath: duplicateCasePath,
  },
  {
    requests: poiReportRequests,
    name: 'POI reports',
    statusPath: poiReportStatusPath,
    casePath: poiReportCasePath,
  },
])('proxies $name with a private response and only the permitted headers', async ({ requests, statusPath, casePath }) => {
  for (const [command, status] of requests) {
    const [method, path] = command.split(' ') as [string, string];
    const headers = {
      'cookie': 'tropio_session=active; unrelated=hidden',
      'origin': 'http://127.0.0.1:3000',
      'x-csrf-token': 'csrf',
      'idempotency-key': requestId,
      'x-request-id': requestId,
    };
    const body = method === 'POST' ? JSON.stringify({ reason: 'Проверка места' }) : undefined;
    const response = await fetch(path, { method, headers: body ? { ...headers, 'content-type': 'application/json' } : headers, body });
    expect(response.status, command).toBe(status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Cookie');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(forwardedRouteView).toBe(path);
    expect(forwarded.cookie).toBe('tropio_session=active');
    expect(forwarded['x-request-id']).toBe(requestId);
    expect(forwarded['x-csrf-token']).toBe(body ? 'csrf' : undefined);
    expect(forwarded['idempotency-key']).toBe(body ? requestId : undefined);
    expect(forwarded.origin).toBe(body ? headers.origin : undefined);
    expect(forwardedBody).toBe(body ?? '');
  }
  const guest = await fetch(statusPath);
  expect(guest.status).toBe(401);
  expect(await guest.json()).toMatchObject({ code: 'SESSION_REQUIRED' });
  const rejected = await fetch(`${casePath}/decisions`, {
    method: 'POST',
    headers: { 'cookie': 'tropio_session=active', 'content-type': 'application/json' },
    body: '{}',
  });
  expect(rejected.status).toBe(403);
  expect(await rejected.json()).toMatchObject({ code: 'CSRF_REJECTED' });
  expect((await fetch(`${casePath}/decisions`)).status).toBe(404);
  expect((await fetch(`${casePath}/history`)).status).toBe(404);
  expect((await fetch(`${casePath}/evidence/photos/${revision}/view`)).status).toBe(404);
});

it('proxies each POI report photo view as a private and auditable POST', async () => {
  const body = JSON.stringify({ case_revision_id: revision, variant: 'original', basis: 'Проверка скрытого фото' });
  const headers = {
    'cookie': 'tropio_session=active; unrelated=hidden',
    'origin': 'http://127.0.0.1:3000',
    'x-csrf-token': 'csrf',
    'idempotency-key': requestId,
    'content-type': 'application/json',
  };
  const response = await fetch(poiReportPhotoViewPath, { method: 'POST', headers, body });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Cookie');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(picture);
  expect(forwardedRouteView).toBe(poiReportPhotoViewPath);
  expect(forwarded.cookie).toBe('tropio_session=active');
  expect(forwarded.origin).toBe(headers.origin);
  expect(forwarded['x-csrf-token']).toBe('csrf');
  expect(forwarded['idempotency-key']).toBeUndefined();
  expect(forwardedBody).toBe(body);
  const guest = await fetch(poiReportPhotoViewPath, { method: 'POST', body });
  expect(guest.status).toBe(401);
  expect(guest.headers.get('cache-control')).toBe('private, no-store');
  expect((await fetch(duplicateCasePath + `/evidence/photos/${revision}/view`, { method: 'POST', headers, body })).status).toBe(404);
});

it('keeps POI publication drafts private and reads author listings as a guest', async () => {
  const headers = {
    'cookie': 'tropio_session=active; unrelated=hidden',
    'origin': 'http://127.0.0.1:3000',
    'x-csrf-token': 'csrf',
    'idempotency-key': requestId,
    'content-type': 'application/json',
  };
  const draft = await fetch(publicationPath, { headers });
  expect(draft.status).toBe(200);
  expect(draft.headers.get('cache-control')).toBe('private, no-store');
  expect(forwarded.cookie).toBe('tropio_session=active');
  expect(forwarded.origin).toBeUndefined();
  const body = JSON.stringify({ workflow_revision_id: revision });
  expect((await fetch(publicationPath, { method: 'PUT', headers, body })).status).toBe(200);
  expect(forwardedBody).toBe(body);
  expect(forwarded['x-csrf-token']).toBe('csrf');
  expect(forwarded['idempotency-key']).toBe(requestId);
  const photo = await fetch(publicationPhotoPath, { headers });
  expect(photo.headers.get('cache-control')).toBe('private, no-store');
  expect(photo.headers.get('content-type')).toBe('image/png');
  expect(new Uint8Array(await photo.arrayBuffer())).toEqual(picture);
  const showcase = await fetch(publicAuthorPoisPath, { headers });
  expect(showcase.status).toBe(200);
  expect(showcase.headers.get('cache-control')).toBe('no-store');
  expect(await showcase.json()).toEqual(publicAuthorPois);
  expect(forwardedRouteView).toBe(publicAuthorPoisPath);
  expect(forwarded.cookie).toBeUndefined();
  const unavailable = await fetch(unavailableAuthorPoisPath, { headers });
  expect(unavailable.status).toBe(404);
  expect(unavailable.headers.get('cache-control')).toBe('no-store');
  expect(await unavailable.json()).toMatchObject({ code: 'NOT_FOUND' });
  expect(forwardedRouteView).toBe(unavailableAuthorPoisPath);
  expect(forwarded.cookie).toBeUndefined();
});

it('preserves the place search rate limit response', async () => {
  const response = await fetch(`/api/v1/trips/${routeId}/place-search?q=limited`, {
    headers: { cookie: 'tropio_session=active' },
  });
  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBe('5');
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Cookie');
  expect(await response.json()).toMatchObject({ code: 'RATE_LIMITED' });
});

it.each([routeFilePreviewPath, routeFileImportPath])('proxies private route file commands at %s', async (path) => {
  const body = JSON.stringify({ format: 'gpx', contents: `<?xml version="1.0"?><gpx>${' '.repeat(16_384)}</gpx>` });
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'cookie': 'tropio_session=active; unrelated=ignored',
      'origin': 'https://tropio.test',
      'x-csrf-token': 'verify',
      'idempotency-key': requestId,
    },
    body,
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Cookie');
  expect(forwardedRouteView).toBe(path);
  expect(forwardedBody).toBe(body);
  expect(forwarded.cookie).toBe('tropio_session=active');
  expect(forwarded['x-csrf-token']).toBe('verify');
  expect(forwarded['idempotency-key']).toBe(requestId);
});

it('proxies a private route file export with its revision and format', async () => {
  const response = await fetch(routeFileExportPath, { headers: { cookie: 'tropio_session=active' } });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Cookie');
  expect(forwardedRouteView).toBe(routeFileExportPath);
  expect(await response.json()).toEqual({ contents: '<gpx version="1.1"/>' });
});

it.each([placeSearchPath, placeSelectionPath])('interrupts the upstream place search read %s when the client leaves', async (path) => {
  waitForPlaceSearchAbort = true;
  placeSearchStarted = false;
  placeSearchInterrupted = false;
  const controller = new AbortController();
  const pending = fetch(path, {
    headers: { cookie: 'tropio_session=active' },
    signal: controller.signal,
  }).catch((error: unknown) => error);
  try {
    await vi.waitFor(() => expect(placeSearchStarted).toBe(true), { timeout: 2000 });
    controller.abort();
    await expect(pending).resolves.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(placeSearchInterrupted).toBe(true), { timeout: 2000 });
  }
  finally {
    waitForPlaceSearchAbort = false;
    controller.abort();
  }
});

it('interrupts the upstream day elevation calculation when the client leaves', async () => {
  const controller = new AbortController();
  const pending = fetch(elevationCalculationPath, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'cookie': 'tropio_session=active',
      'idempotency-key': requestId,
      'x-csrf-token': ownerProof,
    },
    body: JSON.stringify({ route_revision_id: revision }),
    signal: controller.signal,
  }).catch((error: unknown) => error);
  try {
    await vi.waitFor(() => expect(elevationCalculationStarted).toBe(true), { timeout: 2000 });
    controller.abort();
    await expect(pending).resolves.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(elevationCalculationInterrupted).toBe(true), { timeout: 2000 });
  }
  finally {
    controller.abort();
  }
});

it('maps an editor dependency disconnect to a correlated 503 Problem', async () => {
  const response = await fetch(`/api/v1/days/${dayId}/route`, {
    method: 'PUT',
    headers: { 'x-request-id': requestId },
  });
  expect(response.status).toBe(503);
  expect(response.headers.get('x-request-id')).toBe(requestId);
  expect(await response.json()).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE', request_id: requestId });
});

it.each(['/catalog', `/catalog/${routeId}`])('renders the guest and workspace shells around the same public content at %s', async (path) => {
  const guest = await fetch(path);
  expect(guest.status).toBe(200);
  const guestHtml = await guest.text();
  expect(guestHtml).toContain(catalogSummary.title);
  expect(guestHtml).toMatch(/<div class="catalog-frame catalog-frame--checking"/);
  expect(guestHtml).toMatch(/<div[^>]*class="[^"]*catalog-session-splash[^"]*"[^>]*>/);
  expect(guestHtml).toContain('prefers-reduced-motion: reduce');
  expect(guestHtml).toMatch(/<a\b[^>]*class="catalog-session-fallback"[^>]*href="#catalog-content"/);
  expect(guestHtml).not.toMatch(/class="[^"]*\bworkspace-page-panel\b[^"]*"/);
  const login = guestHtml.match(/<a\b[^>]*href="\/login"[^>]*>([\s\S]*?)<\/a>/)?.[1];
  expect(login?.replace(/<[^>]+>/g, '').trim()).toBe('Войти');

  const member = await fetch(path, { headers: { cookie: 'tropio_session=workspace-active' } });
  expect(member.status).toBe(200);
  const memberHtml = await member.text();
  expect(memberHtml).toContain(catalogSummary.title);
  expect(memberHtml).toContain(`/api/v1/catalog/trips/${routeId}/covers/${dayId}`);
  if (path !== '/catalog') {
    expect(memberHtml).toContain('Карта тропы');
  }
  expect(memberHtml).toContain('id="workspace-sidebar"');
  expect(memberHtml).toMatch(/<main\b[^>]*class="catalog-workspace-content workspace-page"/);
  expect(memberHtml).toMatch(/class="[^"]*\bworkspace-page-panel\b[^"]*"/);
  expect(memberHtml).not.toContain('class="catalog-bar"');
  expect(memberHtml).not.toMatch(/<div[^>]*class="[^"]*catalog-session-splash[^"]*"[^>]*>/);
  expect(memberHtml).not.toContain('workspace-csrf-fixture');
});

it.each(['/feed', '/chats', '/trips', `/trips/${routeId}`, '/profile'])('renders a single shared workspace panel at %s', async (path) => {
  const response = await fetch(path, { headers: { cookie: 'tropio_session=workspace-active' } });
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain('id="workspace-sidebar"');
  expect(html.match(/<main\b/g)).toHaveLength(1);
  expect(html.match(/class="[^"]*\bworkspace-page-panel\b[^"]*"/g)).toHaveLength(1);
});

it('serves the catalog with guest navigation when identity verification fails', async () => {
  identityDisconnected = true;
  try {
    const response = await fetch('/catalog', { headers: { cookie: 'tropio_session=workspace-active' } });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(catalogSummary.title);
    expect(html).toContain('class="catalog-bar"');
    expect(html).toMatch(/<div class="catalog-frame"[^>]*>/);
  }
  finally {
    identityDisconnected = false;
  }
});

function expectReliefLanding(html: string, canonical: string, appOrigin: string, robots: string) {
  expect(html).toMatch(/<h1\b[^>]*>Твой путь(?:\s|<br\b[^>]*>)+начинается здесь<\/h1>/);
  for (const section of ['demo', 'roles', 'chat', 'tasks', 'achievements']) {
    expect(html).toContain(`id="${section}"`);
  }
  for (const path of ['/catalog', '/login', '/trips']) {
    expect(html).toContain(`href="${appOrigin}${path}"`);
  }
  const walkLink = html.match(/<a\b[^>]*href="([^"]*\?story=tomsk#days)"[^>]*>/)?.[1];
  expect(walkLink).toBeDefined();
  expect(new URL(walkLink!, canonical).href).toBe(new URL('?story=tomsk#days', canonical).href);
  expect(html).toContain('src="/landing/relief/terrain.webp"');
  expect(html).toContain('srcset="/landing/relief/terrain-mobile.webp"');
  const links = html.match(/<link\b[^>]*>/g) ?? [];
  expect(links.some(link => link.includes('rel="canonical"') && link.includes(`href="${canonical}"`))).toBe(true);
  expect(html).toContain(`property="og:url" content="${canonical}"`);
  expect(html).toContain(`property="og:image" content="${new URL('/landing/relief/terrain.webp', canonical).href}"`);
  expect(html).toContain(`name="robots" content="${robots}"`);
  for (const [image, media] of [['terrain', '(min-width: 701px)'], ['terrain-mobile', '(max-width: 700px)']]) {
    const preload = links.find(link => link.includes('rel="preload"') && link.includes(`href="/landing/relief/${image}.webp"`));
    expect(preload).toContain('as="image"');
    expect(preload).toContain(`media="${media}"`);
  }
}

it('serves the relief landing in SSR and advertises its clean address', async () => {
  const sitemap = await fetch('/sitemap.xml');
  expect(sitemap.status).toBe(200);
  const locations = [...(await sitemap.text()).matchAll(/<loc>(https?:\/\/[^<]+\/welcome[^<]*)<\/loc>/g)];
  expect(locations).toHaveLength(1);
  const canonical = locations[0]![1]!;
  expect(new URL(canonical).pathname).toBe('/welcome');
  expect(new URL(canonical).search).toBe('');

  for (const [path, robots] of [
    ['/welcome', 'index,follow'],
    ['/welcome?utm_source=shared', 'noindex,follow'],
  ] as const) {
    const response = await fetch(path, { redirect: 'manual' });
    expect(response.status).toBe(200);
    expectReliefLanding(await response.text(), canonical, '', robots);
  }
});

it('keeps the existing Tomsk walk SSR at its story and day links', async () => {
  const sitemap = await fetch('/sitemap.xml');
  const canonical = (await sitemap.text()).match(/<loc>(https?:\/\/[^<]+\/welcome)<\/loc>/)?.[1];
  expect(canonical).toBeDefined();

  for (const [path, robots, day, place, meeting] of [
    ['/welcome?story=tomsk', 'noindex,follow', 'Университетский квартал', 'Университетская роща', 'Новособорная площадь'],
    ['/welcome?story=tomsk&utm_source=shared', 'noindex,follow', 'Университетский квартал', 'Университетская роща', 'Новособорная площадь'],
    ['/welcome?day=2', 'noindex,follow', 'Набережная Томи', 'Памятник Чехову', 'Театральный сквер'],
    ['/welcome?day=3', 'noindex,follow', 'Белое озеро', 'Южный берег озера', 'Памятник Рукавишникову'],
  ] as const) {
    const response = await fetch(path, { redirect: 'manual' });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('<h1');
    expect(html).toContain('href="/catalog"');
    expect(html).toContain('href="/login"');
    expect(html.match(/<h[23]\b[^>]*id="day-title"[^>]*>(.*?)<\/h[23]>/)?.[1]).toBe(day);
    expect(html).toMatch(/<path\b[^>]*data-route="active"/);
    expect(html).toContain('id="places"');
    expect(html.match(/<button\b[^>]*id="place-marker"[^>]*>[\s\S]*?<\/button>/)?.[0]).toContain(place);
    expect(html.match(/<a\b[^>]*id="place-day"[^>]*>/)?.[0]?.replaceAll('&amp;', '&')).toContain(`href="${path}#days"`);
    expect(html.match(/<[^>]*\bid="together-day-label"[^>]*>(.*?)<\//)?.[1]).toContain(day);
    const walkSummary = html.match(/<p\b[^>]*id="group-walk-summary"[^>]*>(.*?)<\/p>/)?.[1];
    expect(walkSummary).toContain(place);
    expect(walkSummary).toContain(meeting);
    expect(html.match(/<button\b[^>]*id="together-apply"[^>]*>[\s\S]*?<\/button>/)?.[0]).toContain('Отправить запрос на участие');
    expect(html).toMatch(/<[^>]+\bid="together-count"[^>]*>0<\//);
    const mapScene = html.slice(html.indexOf('class="map-scene"'), html.indexOf('</main>'));
    const feed = mapScene.match(/<section\b[^>]*\bid="feed"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
    expect(feed.match(/<span\b[^>]*\bid="feed-day-name"[^>]*>(.*?)<\/span>/)?.[1]).toBe(day);
    expect(feed).toContain('id="feed-map-frame"');
    expect(feed).toContain('href="#offline-routes"');
    expect(feed.match(/href="https:\/\/www\.openstreetmap\.org\/copyright"/g)).toHaveLength(1);
    for (const detail of ['award', 'host']) {
      const trigger = feed.match(new RegExp(`<button\\b[^>]*\\bid="feed-${detail}-open"[^>]*>`))?.[0];
      expect(trigger).toContain('disabled');
      expect(trigger).toContain(`aria-controls="feed-${detail}-dialog"`);
    }
    const chat = mapScene.match(/<section\b[^>]*\bid="chat"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
    expect(chat).toContain('Чат поездки');
    expect(chat.match(/<span\b[^>]*\bid="chat-day-name"[^>]*>(.*?)<\/span>/)?.[1]).toBe(day);
    expect(chat).toContain('id="chat-map-frame"');
    expect(chat).toContain('href="#offline-routes"');
    expect(chat.match(/href="https:\/\/www\.openstreetmap\.org\/copyright"/g)).toHaveLength(1);
    expect(chat).toContain('А давайте на выходные в Кемерово?');
    expect(chat.match(/<button\b[^>]*\bid="chat-send"[^>]*>/)?.[0]).toContain('disabled');
    const assistant = html.slice(html.indexOf('id="assistant"'), html.indexOf('id="finale-transition"'));
    expect(assistant.match(/<fieldset\b[^>]*\bdisabled\b[^>]*>/g)).toHaveLength(2);
    expect(assistant).toContain('Выходные в Кемерове');
    expect(assistant).toContain('Больше природы');
    expect(assistant).toContain('Больше музеев');
    expect(assistant).toContain('Суббота');
    expect(assistant).toContain('Воскресенье');
    expect(assistant).toContain('Завтра, Кать!');
    expect(assistant).toContain('href="https://tomorrowkate.ru/"');
    expect(assistant).toContain('Ночлег');
    const finale = html.match(/<section\b[^>]*\bid="finale"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
    expect(finale).toContain('Куда дальше?');
    expect(finale).toContain('src="/default-trip-cover.webp"');
    const actions = [...finale.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)];
    expect(actions).toHaveLength(2);
    for (const [index, [href, label]] of [['/catalog', 'Найти путешествие'], ['/trips', 'Организовать поездку']].entries()) {
      const [, attributes, content] = actions[index]!;
      expect(attributes).toContain(`href="${href}"`);
      expect(attributes).toContain('target="_blank"');
      expect(content).toContain(label);
    }
    const credits = mapScene.match(/<div\b[^>]*id="map-attribution"[^>]*>([\s\S]*?)<\/div>/)?.[1];
    expect(credits).toContain('href="https://commons.wikimedia.org/wiki/File:');
    expect(credits).toContain('href="https://creativecommons.org/licenses/by-sa/');
    expect(credits).toContain('href="https://www.openstreetmap.org/copyright"');
    expect(mapScene.replace(feed, '').replace(chat, '').match(/href="https:\/\/www\.openstreetmap\.org\/copyright"/g)).toHaveLength(1);
    expect(mapScene.match(/href="https:\/\/commons\.wikimedia\.org\/wiki\/File:/g)).toHaveLength(2);
    expect(html).toContain(`rel="canonical" href="${canonical}"`);
    expect(html).toContain(`property="og:url" content="${canonical}"`);
    expect(html).toContain(`name="robots" content="${robots}"`);
  }
});

it('renders public trips without forwarding credentials and drops revoked SSR metadata', async () => {
  const headers = { 'cookie': 'tropio_session=workspace-active', 'x-csrf-token': 'ignore-on-public-read' };
  try {
    const catalog = await fetch('/catalog', { headers });
    expect(catalog.status).toBe(200);
    const publicHtml = await catalog.text();
    expect(publicHtml).toContain(catalogSummary.title);
    const details = await fetch(`/catalog/${routeId}`, { headers });
    expect(details.status).toBe(200);
    expect(details.headers.get('cache-control')).toContain('no-store');
    expect(await details.text()).toContain(catalogSummary.title);
    expect(forwarded.cookie).toBeUndefined();
    expect(forwarded['x-csrf-token']).toBeUndefined();
    for (const [status, illustration] of [[403, 'gate'], [404, 'map'], [410, 'map'], [500, 'lantern'], [503, 'lantern']] as const) {
      catalogStatus = status;
      const hidden = await fetch(`/catalog/${routeId}`, { headers });
      expect(hidden.status).toBe(status);
      expect(hidden.headers.get('cache-control')).toContain('no-store');
      const body = await hidden.text();
      expect(body).not.toContain(catalogSummary.title);
      expect(body).toContain(`system-pages/${illustration}.webp`);
      expect(body).toContain('noindex,nofollow');
    }
    const list = await fetch('/catalog', { headers });
    expect(await list.text()).not.toContain(catalogSummary.title);
    expect(await (await fetch('/sitemap.xml')).text()).not.toContain(routeId);
  }
  finally {
    catalogStatus = 200;
  }
});

it.each(['/organizers/not-an-id', '/trips/not-an-id', `/trips/${routeId}/days/not-an-id/route`])(
  'renders an illustrated 404 for an invalid resource address at %s', async (path) => {
    const response = await fetch(path, { headers: { accept: 'text/html' }, redirect: 'manual' });
    expect(response.status).toBe(404);
    const html = await response.text();
    expect(html).toContain('system-pages/map.webp');
    expect(html).toContain('noindex');
  },
);

it.each([
  ['/feed?audience=world', 'tropio_session=workspace-active', '/feed?audience=world'],
  ['https://outside.example/feed?audience=world', 'tropio_session=workspace-active', '/catalog'],
  ['/feed?audience=world', 'tropio_session=workspace-expired', '/catalog'],
])('uses a local verified feed return path from an organizer profile for %s with %s', async (returnTo, cookie, destination) => {
  const response = await fetch(`/organizers/${routeId}?` + new URLSearchParams({ returnTo }), { headers: { cookie } });
  expect(response.status).toBe(200);
  const html = await response.text();
  const footer = html.match(/<footer\b[^>]*class="public-profile-footer"[^>]*>([\s\S]*?)<\/footer>/)?.[1];
  expect(footer).toContain(`href="${destination}"`);
});

it.each([
  ['2026-03-01', null, '1 мар. 2026 г.'],
  ['2026-12-26', '2026-12-28', '26–28 дек. 2026 г.'],
  ['2026-03-01', '2026-03-03', '1–3 мар. 2026 г.'],
  ['2026-03-31', '2026-04-02', '31 мар. – 2 апр. 2026 г.'],
  ['2026-12-31', '2027-01-02', '31 дек. 2026 г. – 2 янв. 2027 г.'],
] as const)('renders the localized public trip period from %s to %s', async (start, end, expected) => {
  catalogDates = { start_date: start, end_date: end };
  try {
    const response = await fetch(`/catalog/${routeId}?screen=route&day=1`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(expected);
  }
  finally {
    catalogDates = undefined;
  }
});

it('serves the public catalog dictionaries without forwarding account credentials', async () => {
  const response = await fetch('/api/v1/catalog/filter-options', {
    headers: { 'cookie': 'tropio_session=workspace-active', 'x-csrf-token': 'unused' },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({ regions: [{ value: 'RU-TOM', label: 'Томская область' }], difficulties: [{ value: 'easy', label: 'Лёгкая' }] });
  expect(forwarded.cookie).toBeUndefined();
  expect(forwarded['x-csrf-token']).toBeUndefined();
});

it.each([
  {
    cookie: 'tropio_registration=pending',
    session: undefined,
    viewer: null,
    joined: [],
  },
  {
    cookie: 'tropio_registration=pending; tropio_session=workspace-active',
    session: 'tropio_session=workspace-active',
    viewer: dayId,
    joined: [routeId],
  },
])('varies participation by session and disables caching for viewer $viewer', async ({ cookie, session, viewer, joined }) => {
  const response = await fetch(`/api/v1/catalog/participation?trip_ids=${routeId}`, {
    headers: { cookie, 'x-csrf-token': 'unused-on-read' },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('vary')?.toLowerCase().split(/,\s*/)).toContain('cookie');
  expect(await response.json()).toEqual({
    viewer_id: viewer,
    trip_ids: [],
    joined_trip_ids: joined,
    saved_trip_ids: joined,
    owned_trip_ids: [],
  });
  expect(forwarded.cookie).toBe(session);
  expect(forwarded['x-csrf-token']).toBeUndefined();
});

it('relays the admission mode, session, CSRF and origin when joining a trip', async () => {
  const body = JSON.stringify({ admission_mode: 'open' });
  const response = await fetch(`/api/v1/trips/${routeId}/applications`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'cookie': 'tropio_registration=pending; tropio_session=workspace-active',
      'origin': 'http://127.0.0.1:3000',
      'x-csrf-token': 'workspace-csrf-fixture',
    },
    body,
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ status: 'joined' });
  expect(forwarded).toMatchObject({
    'content-type': 'application/json',
    'cookie': 'tropio_session=workspace-active',
    'origin': 'http://127.0.0.1:3000',
    'x-csrf-token': 'workspace-csrf-fixture',
  });
  expect(forwardedBody).toBe(body);
});

it('forwards the archive command through the public Nuxt origin', async () => {
  const result = await fetch(`/api/v1/trips/${routeId}/archive`, {
    method: 'POST',
    headers: {
      'cookie': 'tropio_session=workspace-active',
      'x-csrf-token': 'csrf',
      'idempotency-key': requestId,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ trip_revision_id: revision }),
  });
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ trip_revision_id: revision, publication_id: null });
  expect(forwarded.cookie).toBe('tropio_session=workspace-active');
  expect(forwarded['idempotency-key']).toBe(requestId);
});

it.each(['/api/v1/me/overview', `/api/v1/me/visiting/${routeId}`])('forwards only the session cookie for %s', async (path) => {
  const response = await fetch(path, {
    headers: { cookie: 'tropio_session=current; tropio_registration=other; ignored=ignored' },
  });
  expect(response.status).toBe(200);
  expect((await response.json()).viewer_id).toBe(dayId);
  expect(response.headers.get('cache-control')).toContain('private, no-store');
  expect(response.headers.get('vary')?.toLowerCase()).toContain('cookie');
  expect(forwarded.cookie).toBe('tropio_session=current');
});

it('forwards the session and cursor of a feed read without shared caching', async () => {
  const response = await fetch('/api/v1/feed?audience=world&limit=12&cursor=next-page', {
    headers: { cookie: 'tropio_session=current; tropio_registration=ignored; unrelated=ignored' },
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ viewer_id: dayId, items: [], next_cursor: null });
  expect(response.headers.get('cache-control')).toContain('private, no-store');
  expect(response.headers.get('vary')?.toLowerCase()).toContain('cookie');
  expect(forwarded.cookie).toBe('tropio_session=current');
});

it('proxies personal trip searches and favorite reads and writes without shared caching', async () => {
  const headers = { 'cookie': 'tropio_session=current; ignored=ignored', 'origin': 'https://trulala.test', 'x-csrf-token': 'token' };
  const path = `/api/v1/me/favorites/${routeId}`;
  for (const url of ['/api/v1/me/trips?collection=favorites&query=river', path]) {
    const response = await fetch(url, { headers });
    expect(response.status).toBe(200);
    expect((await response.json()).viewer_id).toBe(dayId);
    expect(response.headers.get('cache-control')).toContain('private, no-store');
    expect(response.headers.get('vary')?.toLowerCase()).toContain('cookie');
    expect(forwarded.cookie).toBe('tropio_session=current');
  }
  const response = await fetch(path, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ saved: true }),
  });
  expect(response.status).toBe(200);
  expect(JSON.parse(forwardedBody)).toEqual({ saved: true });
  expect(forwarded.origin).toBe(headers.origin);
  expect(forwarded['x-csrf-token']).toBe(headers['x-csrf-token']);
  expect(forwarded.cookie).toBe('tropio_session=current');
});

it('proxies the private roster and its organizer decisions', async () => {
  const path = `/api/v1/trips/${routeId}/roster`;
  const headers = { 'cookie': 'tropio_session=current; ignored=ignored', 'origin': 'https://trulala.test', 'x-csrf-token': 'token' };
  const read = await fetch(path, { headers });
  expect(read.status).toBe(200);
  expect((await read.json()).viewer_id).toBe(dayId);
  expect(read.headers.get('cache-control')).toContain('private, no-store');
  expect(read.headers.get('vary')?.toLowerCase()).toContain('cookie');
  const write = await fetch(`${path}/${dayId}`, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'accept' }),
  });
  expect(write.status).toBe(204);
  expect(forwarded.cookie).toBe('tropio_session=current');
  expect(forwarded.origin).toBe(headers.origin);
  expect(forwarded['x-csrf-token']).toBe(headers['x-csrf-token']);
  expect(JSON.parse(forwardedBody)).toEqual({ action: 'accept' });
});

it.each([
  ['tropio_registration=pending; unrelated=ignored', undefined, null, null],
  ['tropio_registration=pending; tropio_session=workspace-active; unrelated=ignored', 'tropio_session=workspace-active', dayId, 'pending'],
] as const)('proxies invitation preview as a private optional-session read for %s', async (cookie, session, viewer, participation) => {
  const response = await fetch(invitationReadPath, { headers: {
    'cookie': cookie,
    'origin': 'https://trulala.test',
    'content-type': 'application/json',
    'idempotency-key': revision,
    'x-csrf-token': 'unused-on-read',
  } });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('private, no-store');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(response.headers.get('vary')?.toLowerCase().split(/,\s*/)).toContain('cookie');
  expect(await response.json()).toMatchObject({
    trip_id: routeId,
    viewer_id: viewer,
    participation_status: participation,
  });
  expect(forwarded.cookie).toBe(session);
  for (const name of ['origin', 'content-type', 'idempotency-key', 'x-csrf-token']) {
    expect(forwarded[name]).toBeUndefined();
  }
  expect(forwardedBody).toBe('');
});

it('keeps public discussion, authenticated mutations and the POI report queue private through the BFF proxy', async () => {
  const guest = await fetch(poiDiscussionPath);
  expect(guest.status).toBe(200);
  expect(forwarded.cookie).toBeUndefined();
  expect(guest.headers.get('cache-control')).toBe('private, no-store');

  const cookie = `tropio_session=${ownerProof}`;
  for (const [command, status] of poiDiscussionRequests) {
    const [method, path] = command.split(' ') as [string, string];
    const json = method === 'POST' || method === 'PATCH';
    const body = json ? JSON.stringify({ text: 'Комментарий к месту' }) : undefined;
    const response = await fetch(path, {
      method,
      headers: method === 'GET'
        ? { cookie }
        : {
            'cookie': cookie,
            'origin': 'http://localhost:3000',
            'x-csrf-token': 'csrf',
            'idempotency-key': revision,
            ...(json ? { 'content-type': 'application/json' } : {}),
          },
      body,
    });
    expect(response.status, command).toBe(status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toContain('Cookie');
    expect(forwardedRouteView).toBe(path);
    expect(forwarded.cookie).toBe(cookie);
    if (method !== 'GET') {
      expect(forwarded['x-csrf-token']).toBe('csrf');
      expect(forwarded['idempotency-key']).toBe(revision);
      expect(forwardedBody).toBe(body ?? '');
    }
  }
  expect((await fetch(`${poiCommentPath}/like${poiDiscussionRevision}`, { method: 'PUT', headers: { cookie } })).status).toBe(404);
  expect(forwardedRouteView).toBe(`${poiReportPath}/decision`);
});

it('proxies public and trip POI ratings with their sessions, write headers and private cache policy', async () => {
  const headers = {
    'content-type': 'application/json',
    'cookie': 'tropio_session=active; unrelated=ignored',
    'origin': 'https://tropio.test',
    'x-csrf-token': 'verify',
    'idempotency-key': requestId,
    'x-request-id': requestId,
  };
  const guest = await fetch(poiRatingPath, { headers: { 'x-request-id': requestId } });
  expect(guest.status).toBe(200);
  expect(await guest.json()).toMatchObject({ summary: { average: null, count: 0 }, my_rating: null });
  expect(forwarded.cookie).toBeUndefined();
  for (const path of [poiRatingPath, tripPoiRatingPath]) {
    const read = await fetch(path, { headers });
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ my_rating: { score: 3, visibility: 'private' } });
    expect(forwarded.cookie).toBe('tropio_session=active');
    expect(forwarded['x-csrf-token']).toBeUndefined();
    const body = JSON.stringify({
      score: 3,
      position_revision_id: revision,
      expected_rating_revision_id: routeId,
      ...(path === poiRatingPath ? { public_epoch: invitationId } : {}),
    });
    const write = await fetch(path, { method: 'PUT', body, headers });
    expect(write.status).toBe(200);
    expect(forwardedRouteView).toBe(path);
    expect(forwardedBody).toBe(body);
    expect(forwarded.cookie).toBe('tropio_session=active');
    expect(forwarded.origin).toBe(headers.origin);
    expect(forwarded['x-csrf-token']).toBe('verify');
    expect(forwarded['idempotency-key']).toBe(requestId);
    for (const response of [guest, read, write]) {
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('vary')).toBe('Cookie');
      expect(response.headers.get('x-request-id')).toBe(requestId);
    }
  }
  const unauthorized = await fetch(tripPoiRatingPath);
  expect(unauthorized.status).toBe(401);
  expect(unauthorized.headers.get('cache-control')).toBe('private, no-store');
  const hidden = await fetch(tripPoiRatingPath, { headers: { cookie: 'tropio_session=outside' } });
  expect(hidden.status).toBe(404);
  expect(hidden.headers.get('vary')).toBe('Cookie');
});

it.each(poiCountCases)('serves POI $route thresholds without forwarding session state or caching the value', async ({ path, missingPath, body }) => {
  const headers = {
    'cookie': `tropio_session=${ownerProof}`,
    'x-csrf-token': 'csrf',
    'origin': 'http://localhost:3000',
  };
  const response = await fetch(path, { headers });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('vary') ?? '').not.toMatch(/\bCookie\b/i);
  expect(await response.json()).toEqual(body);
  expect(forwardedRouteView).toBe(path);
  for (const name of ['cookie', 'origin', 'x-csrf-token']) {
    expect(forwarded[name]).toBeUndefined();
  }
  const revoked = await fetch(missingPath, { headers });
  expect(revoked.status).toBe(404);
  expect(revoked.headers.get('cache-control')).toBe('no-store');
  expect(await revoked.json()).toMatchObject({ code: 'NOT_FOUND' });
  expect((await fetch(path, { method: 'PUT', headers })).status).toBe(404);
});

it('keeps POI bookmarks private while forwarding session and write proof', async () => {
  const cookie = `tropio_session=${ownerProof}`;
  const guest = await fetch(`${poiSavesPath}?limit=2`);
  expect(guest.status).toBe(401);
  expect(guest.headers.get('cache-control')).toBe('private, no-store');
  expect(guest.headers.get('vary')).toContain('Cookie');
  for (const path of [`${poiSavesPath}?limit=2`, poiSavePath]) {
    const response = await fetch(path, { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toContain('Cookie');
    expect(forwardedRouteView).toBe(path);
    expect(forwarded.cookie).toBe(cookie);
  }
  const origin = 'http://localhost:3000';
  const body = JSON.stringify({ saved: true });
  const response = await fetch(poiSavePath, {
    method: 'PUT',
    headers: {
      'cookie': cookie,
      'origin': origin,
      'content-type': 'application/json',
      'x-csrf-token': 'csrf',
    },
    body,
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toContain('Cookie');
  expect(forwardedRouteView).toBe(poiSavePath);
  expect(forwarded.cookie).toBe(cookie);
  expect(forwarded.origin).toBe(origin);
  expect(forwarded['x-csrf-token']).toBe('csrf');
  expect(forwardedBody).toBe(body);
  expect((await fetch(poiSavePath, { method: 'DELETE', headers: { cookie } })).status).toBe(404);
});

it('forwards only the personal author subscription routes with a private cache policy', async () => {
  const headers = {
    'content-type': 'application/json',
    'cookie': 'tropio_session=active; unrelated=ignored',
    'origin': 'https://tropio.test',
    'x-csrf-token': 'verify',
    'x-request-id': requestId,
  };
  for (const route of poiAuthorSubscriptionRoutes) {
    const [method, path] = route.split(' ');
    const body = method === 'PUT' ? JSON.stringify(path === poiAuthorSubscriptionPath ? { subscribed: true } : { enabled: false }) : undefined;
    const response = await fetch(path, { method, headers, body });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Cookie');
    expect(forwardedRouteView).toBe(path);
    expect(forwarded.cookie).toBe('tropio_session=active');
    expect(forwardedBody).toBe(body ?? '');
    expect(forwarded['x-csrf-token']).toBe(method === 'PUT' ? headers['x-csrf-token'] : undefined);
    expect(forwarded.origin).toBe(method === 'PUT' ? headers.origin : undefined);
  }
  const guest = await fetch(poiAuthorSubscriptionPath);
  expect(guest.status).toBe(401);
  expect(guest.headers.get('cache-control')).toBe('private, no-store');
  expect((await fetch(`${poiAuthorSubscriptionPath}/members`, { headers })).status).toBe(404);
});

it('proxies all personal POI collection routes and forwards the bookmark removal warning', async () => {
  const headers = {
    'content-type': 'application/json',
    'cookie': 'tropio_session=active; unrelated=ignored',
    'origin': 'https://tropio.test',
    'x-csrf-token': 'verify',
    'idempotency-key': requestId,
    'x-request-id': requestId,
  };
  for (const [route, status] of poiCollectionRoutes) {
    const [method, path] = route.split(' ');
    const body = method === 'POST' || method === 'PATCH' ? '{"name":"Places"}' : undefined;
    const response = await fetch(path, { method, headers, body });
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Cookie');
    expect(response.headers.get('x-request-id')).toBe(requestId);
    expect(forwardedRouteView).toBe(path);
    expect(forwarded.cookie).toBe('tropio_session=active');
    expect(forwardedBody).toBe(body ?? '');
    expect(forwarded.origin).toBe(method === 'GET' ? undefined : headers.origin);
    expect(forwarded['x-csrf-token']).toBe(method === 'GET' ? undefined : headers['x-csrf-token']);
    expect(forwarded['idempotency-key']).toBe(method === 'GET' ? undefined : requestId);
  }
  const changed = await fetch(poiSavePath, { method: 'PUT', headers, body: '{"saved":false}' });
  expect(changed.status).toBe(409);
  expect(changed.headers.get('cache-control')).toBe('private, no-store');
  expect(await changed.json()).toEqual(poiSaveConfirmation);
});

it('keeps POI view recording and author statistics private through Nitro', async () => {
  const headers = {
    'cookie': `tropio_session=${ownerProof}`,
    'origin': 'http://localhost:3000',
    'x-csrf-token': 'csrf',
  };
  const recorded = await fetch(poiViewsPath, { method: 'POST', headers });
  expect(recorded.status).toBe(204);
  expect(recorded.headers.get('cache-control')).toBe('private, no-store');
  expect(recorded.headers.get('vary')).toContain('Cookie');
  expect(forwardedRouteView).toBe(poiViewsPath);
  expect(forwarded.cookie).toBe(headers.cookie);
  expect(forwarded.origin).toBe(headers.origin);
  expect(forwarded['x-csrf-token']).toBe(headers['x-csrf-token']);
  expect(forwardedBody).toBe('');

  const counts = await fetch(poiOwnViewCountsPath, { headers: { cookie: headers.cookie } });
  expect(counts.status).toBe(200);
  expect(counts.headers.get('cache-control')).toBe('private, no-store');
  expect(counts.headers.get('vary')).toContain('Cookie');
  expect(await counts.json()).toEqual({ items: [{ poi_id: dayId, views: 1 }, { poi_id: revision, views: null }] });
  expect(forwardedRouteView).toBe(poiOwnViewCountsPath);
  expect(forwarded.cookie).toBe(headers.cookie);
  expect((await fetch(poiViewsPath, { headers })).status).toBe(404);
});

it('proxies exact POI statistics only on the private owner read route', async () => {
  const guest = await fetch(poiOwnStatisticsPath);
  expect(guest.status).toBe(401);
  expect(guest.headers.get('cache-control')).toBe('private, no-store');
  expect(guest.headers.get('vary')).toBe('Cookie');

  const cookie = `tropio_registration=ignored; tropio_session=${ownerProof}`;
  const response = await fetch(poiOwnStatisticsPath, {
    headers: {
      'cookie': cookie,
      'origin': 'https://trulala.test',
      'x-csrf-token': 'workspace-csrf-fixture',
    },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Cookie');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(await response.json()).toEqual(poiOwnStatistics);
  expect(forwardedRouteView).toBe(poiOwnStatisticsPath);
  expect(forwarded.cookie).toBe(`tropio_session=${ownerProof}`);
  expect(forwarded.origin).toBeUndefined();
  expect(forwarded['x-csrf-token']).toBeUndefined();
  expect((await fetch(poiOwnStatisticsPath, { method: 'PUT', headers: { cookie } })).status).toBe(404);
  expect((await fetch(`${poiOwnStatisticsPath}/extra`, { headers: { cookie } })).status).toBe(404);
});

it('keeps all five addressed invitation operations private through the BFF proxy', async () => {
  const headers = {
    'cookie': 'tropio_session=current; tropio_registration=ignored',
    'origin': 'https://trulala.test',
    'content-type': 'application/json',
    'idempotency-key': revision,
    'x-csrf-token': 'workspace-csrf-fixture',
  };
  const send = { recipient_user_id: dayId, candidate_version: 'a'.repeat(64) };
  const respond = { action: 'decline' };
  for (const [method, path, status, body] of [
    ['GET', `${friendInvitationCandidates}?q=%D0%9C%D0%B0%D1%80%D0%B8%D1%8F&limit=2`, 200, undefined],
    ['POST', friendInvitationManagement, 200, send],
    ['DELETE', `${friendInvitationManagement}/${invitationId}`, 204, undefined],
    ['GET', friendInvitationRead, 200, undefined],
    ['POST', `${friendInvitationRead}/response`, 200, respond],
  ] as const) {
    const response = await fetch(path, { method, headers, body: body && JSON.stringify(body) });
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('vary')?.toLowerCase()).toContain('cookie');
    expect(forwardedRouteView).toBe(path);
    expect(forwarded.cookie).toBe('tropio_session=current');
    expect(forwarded['x-csrf-token']).toBe(method === 'GET' ? undefined : headers['x-csrf-token']);
    expect(forwarded.origin).toBe(method === 'GET' ? undefined : headers.origin);
    expect(forwardedBody).toBe(body ? JSON.stringify(body) : '');
    if (method === 'POST') {
      expect(forwarded['idempotency-key']).toBe(revision);
    }
  }
  expect((await fetch(`${friendInvitationRead}/response`, { headers })).status).toBe(404);
});

it('proxies conversation routes with private headers and accepts a fully escaped text message', async () => {
  const headers = { 'cookie': 'tropio_registration=pending; tropio_session=workspace-active', 'origin': 'https://trulala.test', 'x-csrf-token': 'workspace-csrf-fixture' };
  const root = '/api/v1/conversations';
  const path = root + '/' + invitationId;
  for (const target of [root + '?cursor=YWJj', root + '/unread-count', path, path + '/messages?cursor=YWJj']) {
    const reply = await fetch(target, { headers });
    expect(reply.status).toBe(200);
    expect(reply.headers.get('cache-control')).toBe('private, no-store');
    expect(reply.headers.get('vary')?.toLowerCase().split(/,\s*/)).toContain('cookie');
    expect(forwardedRouteView).toBe(target);
    expect(forwarded.cookie).toBe('tropio_session=workspace-active');
    expect(forwarded['x-csrf-token']).toBeUndefined();
  }
  const escaped = '\\ud83e\\udd7e'.repeat(2000);
  const sent = '{"client_message_id":"' + dayId + '","text":"' + escaped + '"}';
  for (const [method, target, body] of [
    ['POST', root + '/direct', JSON.stringify({ peer_id: dayId })],
    ['POST', root + '/trip', JSON.stringify({ trip_id: dayId })],
    ['POST', path + '/messages', sent],
    ['PUT', path + '/read', JSON.stringify({ through_message_id: dayId })],
  ] as const) {
    const reply = await fetch(target, { method, headers: { ...headers, 'content-type': 'application/json' }, body });
    expect(reply.status).toBe(200);
    expect(reply.headers.get('cache-control')).toBe('private, no-store');
    expect(forwardedRouteView).toBe(target);
    expect(forwarded).toMatchObject({ 'cookie': 'tropio_session=workspace-active', 'origin': headers.origin, 'x-csrf-token': headers['x-csrf-token'] });
    expect(forwardedBody).toBe(body);
  }
  expect((await fetch(path + '/messages', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: sent + ' '.repeat(33 * 1024),
  })).status).toBe(400);
  expect((await fetch(path + '/admin', { headers })).status).toBe(404);
  expect((await fetch(path, { method: 'DELETE', headers })).status).toBe(404);
});

it('proxies the authorized conversation cover as a private image', async () => {
  const path = `/api/v1/conversations/${routeId}/cover/${dayId}`;
  const response = await fetch(path, { headers: { cookie: 'tropio_session=active; ignored=other' } });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Cookie');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(response.headers.get('content-type')).toBe('image/png');
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(picture);
  expect(forwarded.cookie).toBe('tropio_session=active');
  expect((await fetch(path + '/extra')).status).toBe(404);
});

it('proxies conversation searches, history windows and details as private reads', async () => {
  const root = '/api/v1/conversations';
  const path = `${root}/${routeId}`;
  const headers = {
    'cookie': 'tropio_session=search-active; unrelated=other',
    'origin': 'https://trulala.test',
    'x-csrf-token': 'search-csrf',
    'content-type': 'application/json',
  };
  for (const [endpoint, body] of [
    [root + '/search', '{"q":"Томь","unread_only":true}'],
    [path + '/messages/search', '{"q":"' + '\\ud83e\\udd7e'.repeat(2000) + '","author_id":"' + dayId + '"}'],
  ] as const) {
    const reply = await fetch(endpoint, { method: 'POST', headers, body });
    expect(reply.status).toBe(200);
    expect(reply.headers.get('cache-control')).toBe('private, no-store');
    expect(reply.headers.get('referrer-policy')).toBe('no-referrer');
    expect(forwardedRouteView).toBe(endpoint);
    expect(forwardedBody).toBe(body);
    expect(forwarded).toMatchObject({ 'cookie': 'tropio_session=search-active', 'origin': headers.origin, 'x-csrf-token': headers['x-csrf-token'] });
  }
  for (const endpoint of [path + '/details', path + '/message-authors?cursor=YWJj', `${path}/messages/around/${dayId}?cursor=YWJj`]) {
    const reply = await fetch(endpoint, { headers });
    expect(reply.status).toBe(200);
    expect(reply.headers.get('cache-control')).toBe('private, no-store');
    expect(reply.headers.get('vary')).toBe('Cookie');
    expect(forwardedRouteView).toBe(endpoint);
    expect(forwarded.cookie).toBe('tropio_session=search-active');
    expect(forwarded['x-csrf-token']).toBeUndefined();
  }
  expect((await fetch(path + '/messages/search/extra', { method: 'POST', headers, body: '{}' })).status).toBe(404);
});

it('proxies reaction summaries, people and changes with the chat authorization headers', async () => {
  const path = `/api/v1/conversations/${routeId}`;
  const message = `${path}/messages/${dayId}`;
  const headers = {
    'cookie': 'tropio_session=chat-active; unrelated=other',
    'origin': 'https://trulala.test',
    'x-csrf-token': 'chat-csrf',
    'content-type': 'application/json',
  };
  for (const endpoint of [`${path}/reactions?message_ids=${dayId}`, message + '/reactions?cursor=a&emoji=%F0%9F%91%8D']) {
    const response = await fetch(endpoint, { headers });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Cookie');
    expect(forwardedRouteView).toBe(endpoint);
    expect(forwarded.cookie).toBe('tropio_session=chat-active');
    expect(forwarded['x-csrf-token']).toBeUndefined();
  }
  const body = JSON.stringify({ emoji: '👍🏽' });
  const reaction = await fetch(message + '/reaction', { method: 'PUT', headers, body });
  expect(reaction.status).toBe(200);
  expect(reaction.headers.get('cache-control')).toBe('private, no-store');
  expect(forwarded).toMatchObject({ 'cookie': 'tropio_session=chat-active', 'origin': headers.origin, 'x-csrf-token': headers['x-csrf-token'] });
  expect(forwardedBody).toBe(body);
  expect((await fetch(message + '/reaction/extra', { method: 'PUT', headers, body })).status).toBe(404);
});

it('keeps delivery acknowledgements and author receipt reads behind the private conversation routes', async () => {
  const root = `/api/v1/conversations/${routeId}`;
  const readers = `${root}/messages/${dayId}/readers`;
  const headers = {
    'cookie': 'tropio_session=chat-active; unrelated=other',
    'origin': 'https://trulala.test',
    'x-csrf-token': 'receipt-csrf',
    'content-type': 'application/json',
  };
  for (const endpoint of [`${root}/receipts?message_ids=${dayId}%2C${revision}`, `${readers}?cursor=YWJj`]) {
    const response = await fetch(endpoint, { headers });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Cookie');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(forwardedRouteView).toBe(endpoint);
    expect(forwarded.cookie).toBe('tropio_session=chat-active');
    expect(forwarded['x-csrf-token']).toBeUndefined();
  }
  const body = JSON.stringify({ message_ids: [dayId, revision] });
  const acknowledgement = await fetch(root + '/delivered', { method: 'POST', headers, body });
  expect(acknowledgement.status).toBe(204);
  expect(acknowledgement.headers.get('cache-control')).toBe('private, no-store');
  expect(forwarded).toMatchObject({ 'cookie': 'tropio_session=chat-active', 'origin': headers.origin, 'x-csrf-token': headers['x-csrf-token'] });
  expect(forwardedBody).toBe(body);
  expect((await fetch(readers, { method: 'POST', headers, body })).status).toBe(404);
  expect((await fetch(root + '/delivered', { headers })).status).toBe(404);
});

it('proxies only the approved binary upload and playback routes with private headers and byte ranges', async () => {
  const root = `/api/v1/conversations/${routeId}`;
  const upload = `${root}/media/${dayId}?kind=voice`;
  const playback = `${root}/messages/${dayId}/media/${invitationId}`;
  const headers = { 'cookie': 'tropio_session=chat-active; unrelated=other', 'origin': 'https://trulala.test', 'x-csrf-token': 'chat-csrf' };
  const written = await fetch(upload, { method: 'PUT', headers: { ...headers, 'content-type': 'audio/webm;codecs=opus' }, body: 'raw-recording' });
  expect(written.status).toBe(200);
  expect(await written.json()).toMatchObject({ id: dayId, kind: 'voice', duration_ms: 1000 });
  expect(forwardedRouteView).toBe(upload);
  expect(forwardedBody).toBe('raw-recording');
  expect(forwarded).toMatchObject({ 'cookie': 'tropio_session=chat-active', 'origin': headers.origin, 'x-csrf-token': headers['x-csrf-token'] });
  expect((await fetch(upload, { method: 'PUT', headers: { ...headers, 'content-type': 'text/html' }, body: 'incorrect' })).status).toBe(400);

  const partial = await fetch(playback, { headers: { ...headers, range: 'bytes=1-2' } });
  expect(partial.status).toBe(206);
  expect(partial.headers.get('cache-control')).toBe('private, no-store');
  expect(partial.headers.get('vary')).toBe('Cookie');
  expect(partial.headers.get('content-range')).toBe('bytes 1-2/4');
  expect(partial.headers.get('accept-ranges')).toBe('bytes');
  expect(partial.headers.get('x-content-type-options')).toBe('nosniff');
  expect(await partial.text()).toBe('AV');
  expect(forwarded.range).toBe('bytes=1-2');
  expect(forwarded['x-csrf-token']).toBeUndefined();
  const complete = await fetch(playback, { headers });
  expect(complete.status).toBe(200);
  expect(await complete.text()).toBe('WAVE');
  const range = await fetch(playback, { headers: { ...headers, range: 'bytes=100-' } });
  expect(range.status).toBe(416);
  expect(range.headers.get('content-range')).toBe('bytes */4');
  const listened = await fetch(`${root}/messages/${dayId}/listened`, { method: 'PUT', headers: { ...headers, 'content-type': 'application/json' }, body: '{}' });
  expect(listened.status).toBe(200);
  expect((await fetch(playback + '/extra', { headers })).status).toBe(404);
});

it('closes the upstream recording stream when the browser cancels playback', async () => {
  const playback = `/api/v1/conversations/${routeId}/messages/${dayId}/media/${invitationId}`;
  const controller = new AbortController();
  const response = await fetch(playback, { headers: { range: 'bytes=8-11' }, signal: controller.signal });
  expect(response.status).toBe(206);
  const reader = response.body!.getReader();
  try {
    expect(await reader.read()).toEqual({ value: new Uint8Array([65]), done: false });
  }
  finally {
    controller.abort();
  }
  await vi.waitFor(() => expect(interruptedPlayback).toBe(true), { timeout: 2000 });
});

it('proxies scoped chat attachments with a protected filename and private download response', async () => {
  const root = `/api/v1/conversations/${routeId}`;
  const upload = `${root}/attachments/${dayId}?kind=pdf`;
  const download = `${root}/messages/${dayId}/attachments/${invitationId}?download=1`;
  const headers = { 'cookie': 'tropio_session=chat-active; ignored=other', 'origin': 'https://trulala.test', 'x-csrf-token': 'chat-csrf' };
  const name = encodeURIComponent('Маршрут.pdf');
  const saved = await fetch(upload, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/pdf', 'x-attachment-name': name },
    body: '%PDF',
  });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ id: dayId, kind: 'pdf' });
  expect(forwardedRouteView).toBe(upload);
  expect(forwarded['x-attachment-name']).toBe(name);
  expect(forwarded.cookie).toBe('tropio_session=chat-active');
  expect(forwardedBody).toBe('%PDF');
  const file = await fetch(download, { headers });
  expect(file.status).toBe(200);
  expect(file.headers.get('content-disposition')).toBe('attachment; filename="route.pdf"');
  expect(file.headers.get('cache-control')).toBe('private, no-store');
  expect(file.headers.get('x-content-type-options')).toBe('nosniff');
  expect(forwarded['x-attachment-name']).toBeUndefined();
  expect(await file.text()).toBe('%PDF');
  const unexpectedInlinePdf = await fetch(download.replace('?download=1', ''), { headers });
  expect(unexpectedInlinePdf.status).toBe(503);
  expect(unexpectedInlinePdf.headers.get('content-type')).toContain('application/problem+json');
  const rejected = await fetch(upload, { method: 'PUT', headers: { ...headers, 'x-attachment-name': name, 'content-type': 'text/html' }, body: '<html>' });
  expect(rejected.status).toBe(400);
});

it('proxies notification reads and read commands without exposing adjacent routes', async () => {
  const kinds = 'include_applications=true&include_confirmations=true&include_declines=true&include_removals=true&include_poi_activity=true';
  const list = `/api/v1/notifications?${kinds}&unread_only=true&limit=20`;
  const headers = { 'cookie': 'tropio_registration=pending; tropio_session=workspace-active', 'origin': 'https://trulala.test', 'x-csrf-token': 'workspace-csrf-fixture' };
  const read = await fetch(list, { headers });
  expect(read.status).toBe(200);
  expect(read.headers.get('cache-control')).toContain('private, no-store');
  expect(read.headers.get('referrer-policy')).toBe('no-referrer');
  expect(read.headers.get('vary')?.toLowerCase().split(/,\s*/)).toContain('cookie');
  expect(await read.json()).toMatchObject({ viewer_id: dayId, unread_count: 0 });
  expect(forwardedRouteView).toBe(list);
  expect(forwarded.cookie).toBe('tropio_session=workspace-active');
  expect(forwarded['x-csrf-token']).toBeUndefined();
  for (const path of [`/api/v1/notifications/read?${kinds}`, `/api/v1/notifications/${invitationId}/read?${kinds}`]) {
    const response = await fetch(path, {
      method: 'PATCH',
      headers: { ...headers, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(response.status).toBe(204);
    expect(response.headers.get('cache-control')).toContain('private, no-store');
    expect(forwardedRouteView).toBe(path);
    expect(forwarded).toMatchObject({ 'cookie': 'tropio_session=workspace-active', 'origin': headers.origin, 'x-csrf-token': headers['x-csrf-token'] });
    expect(forwardedBody).toBe('{}');
  }
  expect((await fetch('/api/v1/notifications/other')).status).toBe(404);
  expect((await fetch('/api/v1/notifications/read', { method: 'PUT' })).status).toBe(404);
});

it('proxies private POI activity preferences with credentials only for the allowed methods', async () => {
  const headers = { 'cookie': 'tropio_registration=pending; tropio_session=workspace-active', 'origin': 'https://trulala.test', 'x-csrf-token': 'workspace-csrf-fixture' };
  for (const method of ['GET', 'PUT']) {
    const body = method === 'PUT' ? '{"enabled":false}' : undefined;
    const response = await fetch(poiActivityPreferencesPath, {
      method,
      headers: body ? { ...headers, 'content-type': 'application/json' } : headers,
      body,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Cookie');
    expect(await response.json()).toEqual({ enabled: method === 'GET' });
    expect(forwardedRouteView).toBe(poiActivityPreferencesPath);
    expect(forwarded.cookie).toBe('tropio_session=workspace-active');
    expect(forwarded['x-csrf-token']).toBe(body ? headers['x-csrf-token'] : undefined);
    expect(forwarded.origin).toBe(body ? headers.origin : undefined);
    expect(forwardedBody).toBe(body ?? '');
  }
  expect((await fetch(poiActivityPreferencesPath, { method: 'PATCH' })).status).toBe(404);
  expect((await fetch(poiActivityPreferencesPath + '/history')).status).toBe(404);
});

it('proxies device push configuration, subscription, and unsubscribe with private caching and session credentials', async () => {
  const headers = { 'cookie': 'tropio_registration=pending; tropio_session=workspace-active', 'origin': 'https://trulala.test', 'x-csrf-token': 'workspace-csrf-fixture' };
  function expectPrivate(response: Response) {
    expect(response.headers.get('cache-control')).toContain('private, no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('vary')?.toLowerCase().split(/,\s*/)).toContain('cookie');
    expect(forwarded.cookie).toBe('tropio_session=workspace-active');
  }
  for (const [path, data] of [[pushConfigPath, { public_key: 'key' }], [pushSubscriptionPath, { enabled: true }]] as const) {
    const response = await fetch(path, { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(data);
    expectPrivate(response);
    expect(forwardedRouteView).toBe(path);
    expect(forwarded.origin).toBeUndefined();
    expect(forwarded['x-csrf-token']).toBeUndefined();
  }
  const subscription = JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/device', keys: { p256dh: 'test-key', auth: 'test-auth' } });
  for (const [method, body] of [['PUT', subscription], ['DELETE', undefined]] as const) {
    const response = await fetch(pushSubscriptionPath, {
      method,
      headers: body ? { ...headers, 'content-type': 'application/json' } : headers,
      body,
    });
    expect(response.status).toBe(204);
    expectPrivate(response);
    expect(forwardedRouteView).toBe(pushSubscriptionPath);
    expect(forwarded.origin).toBe(headers.origin);
    expect(forwarded['x-csrf-token']).toBe(headers['x-csrf-token']);
    expect(forwardedBody).toBe(body ?? '');
  }
  expect((await fetch(`${pushConfigPath}/subscriptions`)).status).toBe(404);
  expect((await fetch(pushSubscriptionPath, { method: 'POST' })).status).toBe(404);
});

it('proxies application email preferences as private and forwards session and write credentials', async () => {
  const headers = { 'cookie': 'tropio_registration=pending; tropio_session=workspace-active', 'origin': 'https://trulala.test', 'x-csrf-token': 'workspace-csrf-fixture' };
  const read = await fetch(applicationEmailPath, { headers });
  expect(read.status).toBe(200);
  expect(read.headers.get('cache-control')).toContain('private, no-store');
  expect(read.headers.get('referrer-policy')).toBe('no-referrer');
  expect(read.headers.get('vary')?.toLowerCase().split(/,\s*/)).toContain('cookie');
  expect(await read.json()).toEqual({ available: true, application_requests: false });
  expect(forwardedRouteView).toBe(applicationEmailPath);
  expect(forwarded.cookie).toBe('tropio_session=workspace-active');
  expect(forwarded.origin).toBeUndefined();
  expect(forwarded['x-csrf-token']).toBeUndefined();

  const body = '{"application_requests":true}';
  const write = await fetch(applicationEmailPath, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body,
  });
  expect(write.status).toBe(200);
  expect(write.headers.get('cache-control')).toContain('private, no-store');
  expect(await write.json()).toEqual({ available: true, application_requests: true });
  expect(forwardedBody).toBe(body);
  expect(forwarded).toMatchObject({ 'cookie': 'tropio_session=workspace-active', 'origin': headers.origin, 'x-csrf-token': headers['x-csrf-token'] });
  expect((await fetch(applicationEmailPath, { method: 'PATCH' })).status).toBe(404);
  expect((await fetch('/api/v1/notifications/email')).status).toBe(404);
});

it('proxies private chat notification settings and validates the push route allowlist', async () => {
  const headers = { 'cookie': 'tropio_registration=pending; tropio_session=workspace-active', 'origin': 'https://trulala.test', 'x-csrf-token': 'workspace-csrf-fixture' };
  for (const [path, data] of [[chatEmailPath, { available: true, enabled: false }], [chatPushPath, { conversation_id: dayId }], [pushSubscriptionPath + '?category=chat', { enabled: true }]] as const) {
    const response = await fetch(path, { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(data);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Cookie');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(forwardedRouteView).toBe(path);
    expect(forwarded.cookie).toBe('tropio_session=workspace-active');
    expect(forwarded['x-csrf-token']).toBeUndefined();
  }
  const body = '{"enabled":true}';
  const changed = await fetch(chatEmailPath, { method: 'PUT', headers: { ...headers, 'content-type': 'application/json' }, body });
  expect(changed.status).toBe(200);
  expect(await changed.json()).toEqual({ available: true, enabled: true });
  expect(forwarded).toMatchObject({ 'cookie': 'tropio_session=workspace-active', 'origin': headers.origin, 'x-csrf-token': headers['x-csrf-token'] });
  expect(forwardedBody).toBe(body);
  expect((await fetch(chatPushPath, { method: 'PUT', headers })).status).toBe(404);
  expect((await fetch(chatPushPath + '/extra', { headers })).status).toBe(404);
});

it.each(['/chats', '/notifications#email', '/notifications#chat-email', `/trips/${routeId}#requests`])('keeps the emailed destination %s when already signed in', async (destination) => {
  const response = await fetch('/login?' + new URLSearchParams({ returnTo: destination }), {
    headers: { cookie: 'tropio_session=workspace-active' },
    redirect: 'manual',
  });
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe(destination);
});

it('renders stable email links before lazily opening the notification settings dialog', async () => {
  const response = await fetch('/notifications', { headers: { cookie: 'tropio_session=workspace-active' } });
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain('id="email"');
  expect(html).toContain('id="chat-email"');
  expect(html).toContain('aria-label="Настройки уведомлений"');
  expect(html).not.toContain('class="tk-dialog notification-settings-dialog"');
});

it('proxies invitation management and acceptance with session, origin and CSRF while keeping adjacent routes closed', async () => {
  const headers = { 'cookie': 'tropio_registration=pending; tropio_session=workspace-active', 'origin': 'https://trulala.test', 'x-csrf-token': 'workspace-csrf-fixture' };
  const read = await fetch(invitationManagementPath, { headers });
  expect(read.status).toBe(200);
  expect(read.headers.get('cache-control')).toContain('private, no-store');
  expect(read.headers.get('vary')?.toLowerCase().split(/,\s*/)).toContain('cookie');
  expect(await read.json()).toEqual({ viewer_id: dayId, invitation_id: invitationId, can_create: true });

  const operations = [
    {
      path: invitationManagementPath,
      method: 'POST',
      body: {},
      key: revision,
      status: 200,
    },
    {
      path: `${invitationReadPath}/participation`,
      method: 'POST',
      body: { admission_mode: 'request' },
      status: 200,
    },
    { path: `${invitationManagementPath}/${invitationId}`, method: 'DELETE', status: 204 },
  ] as const;
  for (const operation of operations) {
    const body = 'body' in operation ? JSON.stringify(operation.body) : undefined;
    const key = 'key' in operation ? operation.key : undefined;
    const response = await fetch(operation.path, { method: operation.method, headers: {
      ...headers,
      ...(key ? { 'idempotency-key': key } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    }, body });
    expect(response.status).toBe(operation.status);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(forwarded).toMatchObject({ 'cookie': 'tropio_session=workspace-active', 'origin': headers.origin, 'x-csrf-token': headers['x-csrf-token'] });
    expect(forwardedBody).toBe(body ?? '');
    expect(forwarded['idempotency-key']).toBe(key);
  }

  const priorForwards = invitationForwards;
  for (const [path, method] of [
    [invitationManagementPath, 'PUT'],
    [`${invitationReadPath}/participation`, 'GET'],
    [`${invitationManagementPath}/${invitationId}/accept`, 'POST'],
    [invitationReadPath, 'DELETE'],
  ] as const) {
    const response = await fetch(path, { method, headers });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'NOT_FOUND' });
  }
  expect(invitationForwards).toBe(priorForwards);
});

const deploymentOrigins = {
  NUXT_PUBLIC_APP_URL: 'https://app.tru-la-la.ru',
  NUXT_PUBLIC_LANDING_URL: 'https://tru-la-la.ru',
};

it('serves the landing root and its site metadata independently of the application', async () => {
  await startServer({ env: {
    ...deploymentOrigins,
    NUXT_BFF_BASE_URL: 'http://127.0.0.1:1',
    NUXT_PUBLIC_SITE_MODE: 'landing',
    NUXT_PUBLIC_SITE_URL: 'https://tru-la-la.ru',
  } });

  const home = await fetch('/', { redirect: 'manual' });
  expect(home.status).toBe(200);
  const html = await home.text();
  expectReliefLanding(html, `${deploymentOrigins.NUXT_PUBLIC_LANDING_URL}/`, deploymentOrigins.NUXT_PUBLIC_APP_URL, 'index,follow');
  expect(html).not.toContain('rel="manifest"');

  const caddy = await readFile(new URL('../../infra/deploy/Caddyfile', import.meta.url), 'utf8');
  const allowedPaths = caddy.match(/^[ \t]*@landing[ \t]+path[ \t]+(.+)$/m)?.[1]?.trim().split(/\s+/) ?? [];
  const imageTags = html.match(/<(?:img|source)\b[^>]*>/g) ?? [];
  const imagePaths = imageTags.flatMap(tag => [...tag.matchAll(/\s(?:src|srcset)="([^"]+)"/g)]
    .flatMap(match => match[1]!.split(',').map(reference => reference.trim().split(/\s+/)[0])));
  const isPublicImage = (path: string) => allowedPaths.some(pattern => pattern.endsWith('/*') ? path.startsWith(pattern.slice(0, -1)) : pattern === path);
  for (const path of imagePaths) {
    if (path?.startsWith('/') && !path.startsWith('//')) {
      expect(isPublicImage(path), path).toBe(true);
    }
  }
  for (const name of [
    'terrain.webp',
    'terrain-mobile.webp',
    'trulala-logo.svg',
    'trulya.svg',
    'equipment-kit.webp',
    'on_the_road_1-384.webp',
    'on_the_road_1-640.webp',
  ]) {
    const path = `/landing/relief/${name}`;
    expect(imagePaths).toContain(path);
    const image = await fetch(path, { redirect: 'manual' });
    expect(image.status, path).toBe(200);
    expect(image.headers.get('content-type')?.split(';')[0], path).toBe(name.endsWith('.svg') ? 'image/svg+xml' : 'image/webp');
    expect((await image.arrayBuffer()).byteLength, path).toBeGreaterThan(0);
  }

  const resourceHints = html.matchAll(/<link\b(?=[^>]*\brel="(?:prefetch|modulepreload)")(?=[^>]*\bhref="([^"]+)")[^>]*>/g);
  const entryScripts = html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g);
  const initialAssets = [...new Set([...resourceHints, ...entryScripts].map(match => match[1]!))];
  const initialScripts = await Promise.all(initialAssets.filter(path => path.endsWith('.js')).map(async (path) => {
    const response = await fetch(path);
    expect(response.status).toBe(200);
    return response.text();
  }));
  expect(initialScripts.some(source => source.includes('maplibregl-ctrl-logo'))).toBe(false);
  expect(initialAssets.some(path => /\/maplibre-adapter\..+\.css$/.test(path))).toBe(false);

  const secondDay = await fetch('/?day=2');
  const secondDayHtml = await secondDay.text();
  expect(secondDayHtml).toContain('Набережная Томи');
  expect(secondDayHtml).toMatch(/<meta\b(?=[^>]*name="robots")(?=[^>]*content="noindex,follow")[^>]*>/);

  const sitemap = await fetch('/sitemap.xml');
  expect(sitemap.status).toBe(200);
  expect((await sitemap.text()).match(/<loc>[^<]+<\/loc>/g)).toEqual(['<loc>https://tru-la-la.ru/</loc>']);
  expect(await (await fetch('/robots.txt')).text()).toContain('Sitemap: https://tru-la-la.ru/sitemap.xml');
  expect((await fetch('/manifest.webmanifest')).status).toBe(404);
  const legacyLanding = await fetch('/welcome?day=2', { redirect: 'manual' });
  expect(legacyLanding.status).toBe(308);
  expect(legacyLanding.headers.get('location')).toBe('https://tru-la-la.ru/?day=2');
});

it('keeps application navigation, installation and search metadata on the application origin', async () => {
  await startServer({ env: {
    ...deploymentOrigins,
    NUXT_PUBLIC_SITE_MODE: 'app',
    NUXT_PUBLIC_SITE_URL: 'https://app.tru-la-la.ru',
  } });

  const home = await fetch('/', { headers: { cookie: 'tropio_session=workspace-active' }, redirect: 'manual' });
  expect(home.status).toBe(302);
  expect(home.headers.get('location')).toBe('/feed');

  const catalog = await fetch('/catalog');
  expect(catalog.status).toBe(200);
  const html = await catalog.text();
  expect(html).toMatch(/<link\b(?=[^>]*rel="canonical")(?=[^>]*href="https:\/\/app\.tru-la-la\.ru\/catalog")[^>]*>/);
  expect(html).toContain('rel="manifest"');

  const manifest = await fetch('/manifest.webmanifest');
  expect(manifest.status).toBe(200);
  expect(await manifest.json()).toMatchObject({ scope: '/', start_url: '/' });
  const sitemap = await fetch('/sitemap.xml');
  expect(sitemap.status).toBe(200);
  const urls = await sitemap.text();
  expect(urls).toContain('<loc>https://app.tru-la-la.ru/catalog</loc>');
  expect(urls).not.toContain('/welcome');
  expect(urls).not.toContain('https://tru-la-la.ru/');
  expect(await (await fetch('/robots.txt')).text()).toContain('Sitemap: https://app.tru-la-la.ru/sitemap.xml');
  const legacyLanding = await fetch('/welcome?day=3', { redirect: 'manual' });
  expect(legacyLanding.status).toBe(308);
  expect(legacyLanding.headers.get('location')).toBe('https://tru-la-la.ru/?day=3');
});

it('forwards a single valid client address from an explicitly configured trusted ingress', async () => {
  await startServer({ env: { NUXT_BFF_TRUST_PROXY: 'true' } });

  for (const [address, expected] of [
    ['203.0.113.12', /^203\.0\.113\.12$/],
    ['2001:db8::12', /^2001:db8::12$/],
    ['203.0.113.12, 198.51.100.13', /^(?:::ffff:)?127\.0\.0\.1$/],
    ['invalid', /^(?:::ffff:)?127\.0\.0\.1$/],
  ] as const) {
    const response = await fetch('/api/v1/me', { headers: {
      'x-forwarded-for': address,
      'x-tropio-client-ip': '203.0.113.99',
      'x-tropio-proxy-secret': 'forged',
    } });
    expect(response.status).toBe(401);
    expect(forwarded['x-forwarded-for']).toBeUndefined();
    expect(forwarded['x-tropio-client-ip']).toMatch(expected);
    expect(forwarded['x-tropio-proxy-secret']).toBe('identity-proxy-test-only');
  }
});

it('shows the full Yandex sign-in button as the only OAuth alternative on both forms', async () => {
  await startServer({ env: { NUXT_PUBLIC_OAUTH_PROVIDERS: 'yandex,mail,vk' } });

  for (const path of ['/login', '/register']) {
    const response = await fetch(`${path}?returnTo=%2Fprofile`, { headers: { cookie: 'tropio_session=workspace-expired' } });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toMatch(/<img\b(?=[^>]*alt="Войти с Яндекс ID")(?=[^>]*width="260")(?=[^>]*height="56")[^>]*>/);
    expect(html).toContain('/api/v1/auth/oauth/yandex/start');
    expect(html).not.toContain('/api/v1/auth/oauth/mail/start');
    expect(html).not.toContain('/api/v1/auth/oauth/vk/start');
    expect(html).toContain('name="email"');
    expect(html).toContain('name="password"');
  }
});
