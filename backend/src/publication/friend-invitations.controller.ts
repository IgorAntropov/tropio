import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import {
  travelActor,
  travelCommandContext,
  travelReader,
} from '../travel/travel-command-context.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';
import { FriendInvitationCatalog } from './friend-invitation-catalog.js';

function searchInput(query: unknown) {
  const { q = '', cursor, limit = '24' } = fields(query, ['q', 'cursor', 'limit']);
  if (typeof q !== 'string' || Array.from(q).length > 100 || q.includes('\0') || /[\uD800-\uDFFF]/u.test(q)
    || (cursor !== undefined && (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 160))
    || typeof limit !== 'string' || !/^[1-9][0-9]?$/u.test(limit) || Number(limit) > 50) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { q, cursor, limit: Number(limit) };
}

@Controller()
export class FriendInvitationsController {
  constructor(
    @Inject(FriendInvitationCatalog) private readonly catalog: FriendInvitationCatalog,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  @Get('trips/:tripId/friend-invitation-candidates')
  async candidates(@Param('tripId') tripId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    const viewer = await travelReader(request, this.identity);
    return this.catalog.candidates(travelUuid(tripId), viewer, searchInput(query));
  }

  @Post('trips/:tripId/friend-invitations')
  @HttpCode(200)
  async send(@Param('tripId') tripId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    const { recipient_user_id, candidate_version } = fields(body, ['recipient_user_id', 'candidate_version']);
    if (typeof candidate_version !== 'string' || !/^[a-f0-9]{64}$/u.test(candidate_version)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.catalog.send(travelUuid(tripId), editor, { recipient_user_id: travelUuid(recipient_user_id), candidate_version, key });
  }

  @Delete('trips/:tripId/friend-invitations/:invitationId')
  @HttpCode(204)
  async revoke(@Param('tripId') tripId: string, @Param('invitationId') invitationId: string, @Req() request: NodeRequest) {
    const editor = await travelActor(request, this.identity, this.settings.browserOrigin);
    if (request.headers['transfer-encoding'] || Number(request.headers['content-length']) > 0) {
      throw new BffProblem('INVALID_REQUEST');
    }
    await this.catalog.revoke(travelUuid(tripId), travelUuid(invitationId), editor);
  }

  @Get('trip-friend-invitations/:invitationId')
  async read(@Param('invitationId') invitationId: string, @Req() request: NodeRequest) {
    const viewer = await travelReader(request, this.identity);
    return this.catalog.recipientState(travelUuid(invitationId), viewer);
  }

  @Post('trip-friend-invitations/:invitationId/response')
  @HttpCode(200)
  async respond(@Param('invitationId') invitationId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    const { action } = fields(body, ['action']);
    if (action !== 'apply' && action !== 'accept' && action !== 'decline') {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.catalog.respond(travelUuid(invitationId), editor, { action, key });
  }
}
