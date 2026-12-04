import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { organizationUuid } from '../commerce/organization-input.js';
import { BffProblem } from '../http/bff-problem.js';
import { requireSession } from '../identity/identity-session.js';
import { IdentityService } from '../identity/identity.service.js';
import { OrganizationProfileService } from './organization-profile.service.js';

@Controller('organizations/:organizationId')
export class OrganizationProfileController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(OrganizationProfileService) private readonly profile: OrganizationProfileService,
  ) {}

  @Get('profile')
  @Header('Cache-Control', 'no-store')
  publicProfile(@Param('organizationId') organizationId: string) {
    return this.profile.publicProfile(organizationUuid(organizationId));
  }

  @Get('achievement-progress')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async achievementProgress(@Req() request: NodeRequest, @Param('organizationId') organizationId: string) {
    const token = requireSession(request);
    const userId = await this.identity.authenticate(token);
    return this.profile.achievementProgress(organizationUuid(organizationId), {
      userId,
      confirmSession: async () => {
        if (await this.identity.authenticate(token) !== userId) {
          throw new BffProblem('SESSION_REQUIRED');
        }
      },
    });
  }
}
