import {
  Body,
  Controller,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { requireJson } from '../http/json-request.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { identitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { mutationSession } from '../identity/identity-session.js';
import { AiDialogIntent } from './ai-dialog-intent.js';

@Controller('ai/dialog')
export class AiDialogController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: ReturnType<typeof identitySettings>,
    @Inject(AiDialogIntent) private readonly dialog: AiDialogIntent,
  ) {}

  @Post('interpret')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async interpret(@Req() request: NodeRequest, @Body() body: unknown) {
    const ownerId = await this.identity.authenticate(mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    return this.dialog.interpret(ownerId, body);
  }
}
