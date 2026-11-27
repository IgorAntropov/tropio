import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { uuid } from '../identity/identity-input.js';
import {
  mutationSession,
  requireSession,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { fields } from '../travel/travel-input.js';
import { notificationPageInput } from './notification-input.js';
import { Notifications } from './notifications.js';

@Controller('notifications')
export class NotificationController {
  constructor(
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(Notifications) private readonly notifications: Notifications,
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

  @Patch('read')
  @HttpCode(204)
  readAll(@Req() request: NodeRequest, @Body() body: unknown) {
    return this.markRead(request, body, null);
  }

  @Patch(':notificationId/read')
  @HttpCode(204)
  readOne(@Req() request: NodeRequest, @Param('notificationId') id: string, @Body() body: unknown) {
    return this.markRead(request, body, id);
  }

  private async markRead(request: NodeRequest, body: unknown, id: string | null) {
    const token = mutationSession(request, this.settings.browserOrigin);
    const viewerId = await this.identity.authenticate(token);
    fields(body, []);
    await this.notifications.markRead(viewerId, id === null ? null : uuid(id), () => this.identity.authenticate(token));
  }
}
