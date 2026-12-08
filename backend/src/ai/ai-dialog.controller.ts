import {
  Body,
  Controller,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type {
  NodeRequest,
  NodeResponse,
} from '@nestjs/platform-node';
import { requireJson } from '../http/json-request.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { identitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { mutationSession } from '../identity/identity-session.js';
import { withClientSignal } from './ai-client-signal.js';
import {
  AiDialogIntent,
  readAiDialogInput,
} from './ai-dialog-intent.js';
import { AiRoadTripDialog } from './ai-road-trip-dialog.js';

@Controller('ai/dialog')
export class AiDialogController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: ReturnType<typeof identitySettings>,
    @Inject(AiDialogIntent) private readonly dialog: AiDialogIntent,
    @Inject(AiRoadTripDialog) private readonly roadTrip: AiRoadTripDialog,
  ) {}

  @Post('interpret')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async interpret(@Req() request: NodeRequest, @Body() body: unknown, @Res({ passthrough: true }) response?: NodeResponse) {
    const ownerId = await this.identity.authenticate(mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    const input = readAiDialogInput(body);
    return withClientSignal(response, async (signal) => {
      const crossing = await this.roadTrip.interpretCrossing(ownerId, input, signal);
      if (crossing) {
        return crossing;
      }
      const roadTrip = await this.roadTrip.interpret(ownerId, input, signal);
      return roadTrip ?? this.dialog.interpretProgram(ownerId, input);
    });
  }
}
