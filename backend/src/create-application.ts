import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { NestApplicationOptions } from '@nestjs/common';
import { VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { NodeAdapter } from '@nestjs/platform-node';
import { AppModule } from './app.module.js';
import type { GeoOptions } from './geo/geo.config.js';
import { BffProblemFilter } from './http/bff-problem.js';
import type { IdentityOptions } from './identity/identity.config.js';
import { ConversationSocket } from './messaging/conversation-socket.js';
import type { NotificationOptions } from './notification/notification.module.js';
import type { LocalCheckoutOptions } from './publication/local-checkout-config.js';
import type { TravelOptions } from './travel/travel.config.js';

const friendInvitationPath = /^\/api\/v1\/(?:trips\/[^/]+\/(?:friend-invitation-candidates|friend-invitations(?:\/[^/]+)?)|trip-friend-invitations\/[^/]+(?:\/response)?)\/?$/u;
const checkoutPath = /^\/api\/v1\/(?:trips\/[^/]+\/orders?|orders)(?:\/|\?|$)/u;
const conversationPath = /^\/api\/v1\/conversations(?:\/|\?|$)/u;
const notificationPath = /^\/api\/v1\/notifications(?:\/|\?|$)/u;
const placeSearchPath = /^\/api\/v1\/trips\/[^/]+\/place-search(?:\/pois\/[^/]+)?\/?$/u;
const poiDuplicateModerationPath = /^\/api\/v1\/poi-duplicate-(?:reports|cases)(?:\/|\?|$)/u;
const poiReportPath = /^\/api\/v1\/(?:poi-reports\/[^/]+|poi-report-cases(?:\/[^/]+(?:\/decisions|\/evidence\/photos\/[^/]+\/view)?)?|pois\/[^/]+\/reports)\/?$/u;
const poiPublicationPath = /^\/api\/v1\/(?:poi-publications(?=\?|$)|pois\/[^/]+\/publication(?:\/|\?|$))/u;
const poiDiscussionPath = /^\/api\/v1\/(?:admin\/poi-comment-reports|pois\/[^/]+\/(?:discussion|like|comments))(?:\/|\?|$)/u;
const poiRatingPath = /^\/api\/v1\/(?:trips\/[^/]+\/)?pois\/[^/]+\/rating\/?$/iu;
const privatePoiListsPath = /^\/api\/v1\/me\/(?:saved-pois|poi-collections|poi-author-subscriptions)(?:\/|\?|$)/iu;
const poiViewsPath = /^\/api\/v1\/(?:me\/poi-view-counts|pois\/[^/]+\/views)(?:\/|\?|$)/u;
const poiStatisticsPath = /^\/api\/v1\/me\/pois\/[^/]+\/statistics\/?$/iu;
const poiDraftPhotoPath = /^\/api\/v1\/pois\/[^/]+\/publication\/draft-media$/u;
const routeFilePath = /^\/api\/v1\/(?:route-files\/preview|routes\/[^/]+\/file-(?:import|export))\/?$/u;
const routeFileWritePath = /^\/api\/v1\/(?:route-files\/preview|routes\/[^/]+\/file-import)$/u;

function jsonBodyKind(request: IncomingMessage): 'feed-image' | 'image' | 'route-file' | 'organization-template' | 'large' | 'ai-dialog' | 'ai-road-trip' | 'ai-preview-version' | 'route-text' | 'chat-text' | 'default' | undefined {
  const path = request.url?.split('?')[0]?.replace(/\/$/, '') ?? '';
  const contentType = request.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  if (contentType !== 'application/json') {
    return undefined;
  }

  const method = request.method;
  if ((method === 'POST' && /^\/api\/v1\/organizations\/[^/]+\/templates$/u.test(path))
    || (method === 'PATCH' && /^\/api\/v1\/organizations\/[^/]+\/templates\/[^/]+$/u.test(path))) {
    return 'organization-template';
  }
  if (method === 'POST' && path === '/api/v1/feed/media') {
    return 'feed-image';
  }
  if (method === 'POST' && routeFileWritePath.test(path)) {
    return 'route-file';
  }
  if ((method === 'POST' && (/^\/api\/v1\/routes\/[^/]+\/media$/.test(path) || poiDraftPhotoPath.test(path))) || (method === 'POST' && path === '/api/v1/trips')
    || (method === 'PATCH' && (path === '/api/v1/me' || /^\/api\/v1\/trips\/[^/]+$/.test(path)))) {
    return 'image';
  }

  if (method === 'POST' && path === '/api/v1/ai/dialog/interpret') {
    return 'ai-dialog';
  }
  if (method === 'POST' && path === '/api/v1/ai/preview/road-trip') {
    return 'ai-road-trip';
  }
  if (method === 'POST' && /^\/api\/v1\/ai\/preview\/(?:confirm|recalculate|avoid-borders|places)$/u.test(path)) {
    return 'ai-preview-version';
  }
  if ((method === 'POST' && /^\/api\/v1\/trips\/[^/]+\/(?:days|publish)$/.test(path))
    || (method === 'POST' && /^\/api\/v1\/routes\/[^/]+\/reorder(?:\/preview)?$/.test(path))
    || (method === 'PATCH' && /^\/api\/v1\/days\/[^/]+$/.test(path))
    || (method === 'PUT' && /^\/api\/v1\/(days\/[^/]+\/route|routes\/[^/]+)$/.test(path))) {
    return 'large';
  }

  if ((method === 'PATCH' && /^\/api\/v1\/routes\/[^/]+$/.test(path))
    || (method === 'PUT' && /^\/api\/v1\/pois\/[^/]+\/publication$/u.test(path))
    || (method === 'POST' && /^\/api\/v1\/routes\/[^/]+\/merge$/.test(path))) {
    return 'route-text';
  }
  if (method === 'POST' && /^\/api\/v1\/conversations\/[^/]+\/messages$/u.test(path)) {
    return 'chat-text';
  }

  if (method === 'PATCH' || method === 'PUT' || (method === 'DELETE' && /^\/api\/v1\/pois\/[^/]+(?:\/publication\/draft-media\/[^/]+)?$/u.test(path))
    || (method === 'POST' && path !== '/api/v1/auth/refresh' && path !== '/api/v1/auth/logout')) {
    return 'default';
  }
}

export async function createApplication(
  options: NestApplicationOptions = {},
  identity: IdentityOptions = {},
  travel: TravelOptions = {},
  geo: GeoOptions = {},
  socialUrl?: string,
  notification: NotificationOptions = {},
  messaging: { databaseUrl?: string; tripConversationIntakeWorker?: boolean } = {},
  checkout: LocalCheckoutOptions = {},
) {
  const adapter = new NodeAdapter();
  adapter.setOnRequestHook((request, response, done) => {
    response.setHeader('x-request-id', randomUUID());
    if (friendInvitationPath.test(request.path) || conversationPath.test(request.path)
      || checkoutPath.test(request.path) || placeSearchPath.test(request.path) || poiDuplicateModerationPath.test(request.path) || poiReportPath.test(request.path)
      || poiPublicationPath.test(request.path) || poiDiscussionPath.test(request.path) || privatePoiListsPath.test(request.path)
      || poiRatingPath.test(request.path) || poiViewsPath.test(request.path) || poiStatisticsPath.test(request.path)
      || notificationPath.test(request.path) || routeFilePath.test(request.path)) {
      response.setHeader('cache-control', 'private, no-store');
      response.setHeader('vary', 'Cookie');
    }
    else if (request.url?.startsWith('/api/')) {
      response.setHeader('cache-control', 'no-store');
    }
    done();
  });

  const app = await NestFactory.create<NestNodeApplication>(
    AppModule.configure(identity, travel, geo, socialUrl, notification, messaging.databaseUrl, messaging.tripConversationIntakeWorker, undefined, { checkout }),
    adapter,
    { ...options, bodyParser: false },
  );

  app.useBodyParser('json', {
    limit: '11mb',
    inflate: false,
    type: request => jsonBodyKind(request) === 'feed-image',
  });
  app.useBodyParser('json', {
    limit: '3mb',
    inflate: false,
    type: request => ['image', 'route-file'].includes(jsonBodyKind(request) ?? ''),
  });
  app.useBodyParser('json', {
    limit: '1mb',
    inflate: false,
    type: request => jsonBodyKind(request) === 'organization-template',
  });
  app.useBodyParser('json', {
    limit: '768kb',
    inflate: false,
    type: request => jsonBodyKind(request) === 'ai-dialog',
  });
  app.useBodyParser('json', {
    limit: '512kb',
    inflate: false,
    type: request => jsonBodyKind(request) === 'ai-preview-version',
  });
  app.useBodyParser('json', {
    limit: '256kb',
    inflate: false,
    type: request => jsonBodyKind(request) === 'large',
  });
  app.useBodyParser('json', {
    limit: '64kb',
    inflate: false,
    type: request => jsonBodyKind(request) === 'route-text',
  });
  app.useBodyParser('json', {
    limit: '32kb',
    inflate: false,
    type: request => jsonBodyKind(request) === 'chat-text',
  });
  app.useBodyParser('json', {
    limit: '16kb',
    inflate: false,
    type: request => jsonBodyKind(request) === 'ai-road-trip',
  });
  app.useBodyParser('json', {
    limit: '8kb',
    inflate: false,
    type: request => jsonBodyKind(request) === 'default',
  });
  app.useGlobalFilters(new BffProblemFilter());
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.get(ConversationSocket).attach(app.getHttpServer());
  return app;
}
