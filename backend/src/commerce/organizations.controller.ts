import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import {
  mutationSession,
  requireSession,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import {
  membershipEnabled,
  organizationInput,
  organizationUuid,
} from './organization-input.js';
import { Organizations } from './organizations.js';
import type { OrganizationActor } from './organizations.js';

@Controller()
export class OrganizationsController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(Organizations) private readonly organizations: Organizations,
  ) {}

  private async actor(token: string, platformOwner = false): Promise<OrganizationActor> {
    const authenticate = () => platformOwner ? this.identity.requireOwner(token) : this.identity.authenticate(token);
    const userId = await authenticate();
    return {
      userId,
      async confirmSession() {
        if (await authenticate() !== userId) {
          throw new BffProblem('SESSION_REQUIRED');
        }
      },
    };
  }

  @Get('organizations')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async list(@Req() request: NodeRequest) {
    const actor = await this.actor(requireSession(request));
    const result = await this.organizations.list(actor.userId);
    await actor.confirmSession();
    return result;
  }

  @Post('admin/organizations')
  @HttpCode(201)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async create(@Req() request: NodeRequest, @Body() body: unknown) {
    const actor = await this.actor(mutationSession(request, this.settings.browserOrigin), true);
    requireJson(request);
    return this.organizations.create(actor, organizationUuid(request.headers['idempotency-key']), organizationInput(body));
  }

  @Get('organizations/:organizationId/members')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async members(@Req() request: NodeRequest, @Param('organizationId') organizationId: string) {
    const actor = await this.actor(requireSession(request));
    return this.organizations.listMembers(actor, organizationUuid(organizationId));
  }

  @Put('organizations/:organizationId/members/:userId')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async setMember(
    @Req() request: NodeRequest,
    @Param('organizationId') organizationId: string,
    @Param('userId') userId: string,
    @Body() body: unknown,
  ) {
    const actor = await this.actor(mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    return this.organizations.setMember(actor, organizationUuid(organizationId), organizationUuid(userId), membershipEnabled(body));
  }
}
