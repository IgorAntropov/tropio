import {
  Body,
  Controller,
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
import { mutationSession } from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import {
  membershipEnabled,
  organizationUuid,
  partnerVerificationInput,
} from './organization-input.js';
import { PartnerVerifications } from './partner-verifications.js';

@Controller('admin')
export class PartnerVerificationsController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(PartnerVerifications) private readonly verifications: PartnerVerifications,
  ) {}

  private async actor(request: NodeRequest, platformOwner = false) {
    const token = mutationSession(request, this.settings.browserOrigin);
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

  @Put('partner-verifiers/:userId')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async setVerifier(@Req() request: NodeRequest, @Param('userId') userId: string, @Body() body: unknown) {
    const actor = await this.actor(request, true);
    requireJson(request);
    await this.verifications.setVerifier(
      organizationUuid(userId), organizationUuid(request.headers['idempotency-key']), membershipEnabled(body), actor,
    );
  }

  @Post('organizations/:organizationId/partner-verifications')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async record(@Req() request: NodeRequest, @Param('organizationId') organizationId: string, @Body() body: unknown) {
    const actor = await this.actor(request);
    requireJson(request);
    return this.verifications.record(
      organizationUuid(organizationId), organizationUuid(request.headers['idempotency-key']), partnerVerificationInput(body), actor,
    );
  }
}
