import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import { uuid } from '../identity/identity-input.js';
import {
  mutationSession,
  requireSession,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { fields } from '../travel/travel-input.js';
import { ApplicationEmails } from './application-emails.js';
import { ChatEmails } from './chat-emails.js';
import { ChatPush } from './chat-push.js';
import {
  notificationPageInput,
  notificationReadInput,
  pushCategoryInput,
} from './notification-input.js';
import { NotificationPush } from './notification-push.js';
import { Notifications } from './notifications.js';
import { PoiActivityInbox } from './poi-activity-inbox.js';
import { pushSubscriptionInput } from './web-push.js';

@Controller('notifications')
export class NotificationController {
  constructor(
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(Notifications) private readonly notifications: Notifications,
    @Inject(NotificationPush) private readonly push: NotificationPush,
    @Inject(ApplicationEmails) private readonly email: ApplicationEmails,
    @Inject(ChatEmails) private readonly chatEmail: ChatEmails,
    @Inject(ChatPush) private readonly chatPush: ChatPush,
    @Inject(PoiActivityInbox) private readonly poiActivity: PoiActivityInbox,
  ) {}

  @Get()
  @Header('Vary', 'Cookie')
  @Header('Cache-Control', 'private, no-store')
  async list(@Req() request: NodeRequest, @Query() query: unknown) {
    const token = requireSession(request);
    const viewer_id = await this.identity.authenticate(token);
    const list = await this.notifications.list(viewer_id, notificationPageInput(query));
    await this.identity.authenticate(token);
    return { viewer_id, ...list };
  }

  @Get('poi-activity/preferences')
  @Header('Vary', 'Cookie')
  @Header('Cache-Control', 'private, no-store')
  async poiActivityPreferences(@Req() request: NodeRequest) {
    const token = requireSession(request);
    const userId = await this.identity.authenticate(token);
    const preferences = await this.poiActivity.preferences(userId);
    await this.identity.authenticate(token);
    return preferences;
  }

  @Get('poi-author-subscriptions/preferences')
  @Header('Vary', 'Cookie')
  @Header('Cache-Control', 'private, no-store')
  async poiAuthorSubscriptionPreferences(@Req() request: NodeRequest, @Query() query: unknown) {
    const token = requireSession(request);
    const userId = await this.identity.authenticate(token);
    fields(query, []);
    const preferences = await this.poiActivity.authorSubscriptionPreferences(userId);
    await this.identity.authenticate(token);
    return preferences;
  }

  @Put('poi-author-subscriptions/preferences')
  @Header('Vary', 'Cookie')
  @Header('Cache-Control', 'private, no-store')
  async updatePoiAuthorSubscriptionPreferences(@Req() request: NodeRequest, @Query() query: unknown, @Body() body: unknown) {
    const token = mutationSession(request, this.settings.browserOrigin);
    const userId = await this.identity.authenticate(token);
    requireJson(request);
    fields(query, []);
    const { enabled } = fields(body, ['enabled']);
    if (typeof enabled !== 'boolean') {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.poiActivity.updateAuthorSubscriptionPreferences(userId, enabled, () => this.identity.authenticate(token));
  }

  @Put('poi-activity/preferences')
  @Header('Vary', 'Cookie')
  @Header('Cache-Control', 'private, no-store')
  async updatePoiActivityPreferences(@Req() request: NodeRequest, @Body() body: unknown) {
    const token = mutationSession(request, this.settings.browserOrigin);
    const userId = await this.identity.authenticate(token);
    const { enabled } = fields(body, ['enabled']);
    if (typeof enabled !== 'boolean') {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.poiActivity.updatePreferences(userId, enabled, () => this.identity.authenticate(token));
  }

  @Get('email/preferences')
  @Header('Vary', 'Cookie')
  @Header('Cache-Control', 'private, no-store')
  async emailPreferences(@Req() request: NodeRequest) {
    const token = requireSession(request);
    const userId = await this.identity.authenticate(token);
    const preferences = await this.email.preferences(userId);
    await this.identity.authenticate(token);
    return preferences;
  }

  @Put('email/preferences')
  @Header('Vary', 'Cookie')
  @Header('Cache-Control', 'private, no-store')
  async updateEmailPreferences(@Req() request: NodeRequest, @Body() body: unknown) {
    const token = mutationSession(request, this.settings.browserOrigin);
    const userId = await this.identity.authenticate(token);
    const { application_requests } = fields(body, ['application_requests']);
    if (typeof application_requests !== 'boolean') {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.email.updatePreferences(userId, application_requests, () => this.identity.authenticate(token));
  }

  @Get('chat-email/preferences')
  @Header('Vary', 'Cookie')
  @Header('Cache-Control', 'private, no-store')
  async chatEmailPreferences(@Req() request: NodeRequest) {
    const token = requireSession(request);
    const userId = await this.identity.authenticate(token);
    const preferences = await this.chatEmail.preferences(userId);
    await this.identity.authenticate(token);
    return preferences;
  }

  @Put('chat-email/preferences')
  @Header('Vary', 'Cookie')
  @Header('Cache-Control', 'private, no-store')
  async updateChatEmailPreferences(@Req() request: NodeRequest, @Body() body: unknown) {
    const token = mutationSession(request, this.settings.browserOrigin);
    const userId = await this.identity.authenticate(token);
    const { enabled } = fields(body, ['enabled']);
    if (typeof enabled !== 'boolean') {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.chatEmail.updatePreferences(userId, enabled, () => this.identity.authenticate(token));
  }

  @Get('push')
  @Header('Vary', 'Cookie')
  @Header('Cache-Control', 'private, no-store')
  async pushConfiguration(@Req() request: NodeRequest) {
    await this.identity.authenticate(requireSession(request));
    return { public_key: this.push.publicKey };
  }

  @Get('push/subscriptions/:subscriptionId')
  @Header('Vary', 'Cookie')
  @Header('Cache-Control', 'private, no-store')
  async pushStatus(@Req() request: NodeRequest, @Param('subscriptionId') id: string, @Query() query: unknown) {
    const session = await this.identity.authenticatePushSession(requireSession(request));
    return { enabled: await this.push.enabled(session, uuid(id), pushCategoryInput(query)) };
  }

  @Put('push/subscriptions/:subscriptionId')
  @HttpCode(204)
  async subscribePush(@Req() request: NodeRequest, @Param('subscriptionId') id: string, @Body() body: unknown, @Query() query: unknown) {
    const session = await this.identity.authenticatePushSession(mutationSession(request, this.settings.browserOrigin));
    await this.push.subscribe(session, uuid(id), pushSubscriptionInput(body), pushCategoryInput(query));
  }

  @Delete('push/subscriptions/:subscriptionId')
  @HttpCode(204)
  async unsubscribePush(@Req() request: NodeRequest, @Param('subscriptionId') id: string, @Query() query: unknown) {
    const session = await this.identity.authenticatePushSession(mutationSession(request, this.settings.browserOrigin));
    await this.push.unsubscribe(session, uuid(id), pushCategoryInput(query));
  }

  @Get('push/chat-messages/:notificationId/:subscriptionId')
  @Header('Vary', 'Cookie')
  @Header('Cache-Control', 'private, no-store')
  async resolveChatPush(@Req() request: NodeRequest, @Param('notificationId') id: string, @Param('subscriptionId') subscription: string) {
    const token = requireSession(request);
    const session = await this.identity.authenticatePushSession(token);
    let notificationId: string;
    let subscriptionId: string;
    try {
      notificationId = uuid(id);
      subscriptionId = uuid(subscription);
    }
    catch {
      throw new BffProblem('NOT_FOUND');
    }
    return this.chatPush.resolve(session, notificationId, subscriptionId, () => this.identity.authenticatePushSession(token));
  }

  @Patch('read')
  @HttpCode(204)
  readAll(@Req() request: NodeRequest, @Body() body: unknown, @Query() query: unknown) {
    return this.markRead(request, body, query, null);
  }

  @Patch(':notificationId/read')
  @HttpCode(204)
  readOne(@Req() request: NodeRequest, @Param('notificationId') id: string, @Body() body: unknown, @Query() query: unknown) {
    return this.markRead(request, body, query, id);
  }

  private async markRead(request: NodeRequest, body: unknown, query: unknown, id: string | null) {
    const token = mutationSession(request, this.settings.browserOrigin);
    const viewerId = await this.identity.authenticate(token);
    fields(body, []);
    await this.notifications.markRead(viewerId, id === null ? null : uuid(id), notificationReadInput(query, id !== null), () => this.identity.authenticate(token));
  }
}
