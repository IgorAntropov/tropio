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
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { identitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { mutationSession } from '../identity/identity-session.js';
import { AiPreviewPlanner } from './ai-preview-planner.js';
import type { AiInterest } from './preview-providers.js';

const allowedInterests: readonly AiInterest[] = ['culture', 'city_walks'];

function readInterests(body: unknown): readonly AiInterest[] {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some(key => !['city', 'days', 'transport_mode', 'interests'].includes(key))
    || input.city !== 'Томск' || input.days !== 3 || input.transport_mode !== 'foot') {
    throw new BffProblem('INVALID_REQUEST');
  }
  if (input.interests === undefined) {
    return allowedInterests;
  }
  if (!Array.isArray(input.interests) || input.interests.length < 1 || input.interests.length > allowedInterests.length
    || !input.interests.every(value => allowedInterests.includes(value as AiInterest))
    || new Set(input.interests).size !== input.interests.length) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return input.interests as AiInterest[];
}

@Controller('ai')
export class AiPreviewController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: ReturnType<typeof identitySettings>,
    @Inject(AiPreviewPlanner) private readonly planner: AiPreviewPlanner,
  ) {}

  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async preview(
    @Req() request: NodeRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    await this.identity.authenticate(mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    const interests = readInterests(body);
    const client = new AbortController();
    const onClose = () => client.abort();
    if (response.destroyed) {
      onClose();
    }
    response.once('close', onClose);
    try {
      return await this.planner.preview(interests, client.signal);
    }
    finally {
      response.off('close', onClose);
    }
  }
}
