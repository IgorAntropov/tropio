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
import { travelActor } from '../travel/travel-command-context.js';
import { aiCities } from './ai-destinations.js';
import type { AiCity } from './ai-destinations.js';
import { AiPreviewConfirmation } from './ai-preview-confirmation.js';
import { AiPreviewPlanner } from './ai-preview-planner.js';
import type { AiPreviewQuery } from './ai-preview-planner.js';
import { AiPreviewVersions } from './ai-preview-versions.js';
import type { AiPreviewSnapshot } from './ai-preview-versions.js';
import type {
  AiInterest,
  AiPlaceType,
} from './preview-providers.js';
import { summarizeWalkingSections } from './walking-order.js';

const allowedInterests: readonly AiInterest[] = ['culture', 'city_walks'];
const allowedPlaceTypes: readonly AiPlaceType[] = ['cafe', 'coffee_shop', 'hotel'];
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;

function readBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return body as Record<string, unknown>;
}

function readPreviewQuery(body: unknown): AiPreviewQuery {
  const input = readBody(body);
  if (Object.keys(input).some(key => !['city', 'days', 'transport_mode', 'interests', 'place_types'].includes(key))
    || !aiCities.includes(input.city as AiCity) || input.days !== 3 || input.transport_mode !== 'foot') {
    throw new BffProblem('INVALID_REQUEST');
  }
  if (input.interests !== undefined && (!Array.isArray(input.interests) || input.interests.length < 1 || input.interests.length > allowedInterests.length
    || !input.interests.every(value => allowedInterests.includes(value as AiInterest))
    || new Set(input.interests).size !== input.interests.length)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  if (input.place_types !== undefined && (!Array.isArray(input.place_types) || input.place_types.length > allowedPlaceTypes.length
    || !input.place_types.every(value => allowedPlaceTypes.includes(value as AiPlaceType))
    || new Set(input.place_types).size !== input.place_types.length)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    city: input.city as AiCity,
    interests: (input.interests ?? allowedInterests) as readonly AiInterest[],
    placeTypes: (input.place_types ?? []) as readonly AiPlaceType[],
  };
}

function readVersionToken(body: unknown): string {
  const input = readBody(body);
  const { version_token: token } = input;
  if (Object.keys(input).length !== 1 || typeof token !== 'string') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return token;
}

function readRecalculation(body: unknown) {
  const input = readBody(body);
  const { version_token, day, place_id } = input;
  if (Object.keys(input).length !== 3 || typeof version_token !== 'string'
    || (day !== 1 && day !== 2 && day !== 3) || typeof place_id !== 'string' || !uuid.test(place_id)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { version_token, day, place_id };
}

@Controller('ai')
export class AiPreviewController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: ReturnType<typeof identitySettings>,
    @Inject(AiPreviewPlanner) private readonly planner: AiPreviewPlanner,
    @Inject(AiPreviewVersions) private readonly versions: AiPreviewVersions,
    @Inject(AiPreviewConfirmation) private readonly confirmation: AiPreviewConfirmation,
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
    const ownerId = await this.identity.authenticate(mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    const query = readPreviewQuery(body);
    return this.showPreview(ownerId, response, signal => this.planner.preview(query, signal));
  }

  @Post('preview/recalculate')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async recalculate(
    @Req() request: NodeRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    const ownerId = await this.identity.authenticate(mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    const { version_token, day, place_id } = readRecalculation(body);
    const version = this.versions.read(version_token, ownerId);
    if (Date.now() >= version.expiresAt) {
      throw new BffProblem('NOT_FOUND');
    }
    return this.showPreview(ownerId, response, signal => this.planner.recalculate(version, day, place_id, signal));
  }

  @Post('preview/confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async confirm(@Req() request: NodeRequest, @Body() body: unknown) {
    const editor = await travelActor(request, this.identity, this.settings.browserOrigin);
    requireJson(request);
    return this.confirmation.confirm(editor, readVersionToken(body));
  }

  private async showPreview(ownerId: string, response: NodeResponse, plan: (signal: AbortSignal) => Promise<AiPreviewSnapshot>) {
    const client = new AbortController();
    const onClose = () => client.abort();
    if (response.destroyed) {
      onClose();
    }
    response.once('close', onClose);
    try {
      const snapshot = await plan(client.signal);
      const version = this.versions.issue(ownerId, snapshot);
      return {
        ...version,
        city: snapshot.city,
        transport_mode: 'foot',
        days: snapshot.days.map(({ description, stops, sections, suggestions }, index) => ({
          day: index + 1,
          area: description,
          stops: stops.map(({ id, name, category, position, sourceUrl }) => ({
            id,
            name,
            category,
            position,
            source_url: sourceUrl,
          })),
          suggestions: (suggestions ?? []).map(({ id, name, category, position, sourceUrl }) => ({
            id,
            name,
            category,
            position,
            source_url: sourceUrl,
          })),
          ...summarizeWalkingSections(sections),
          graph_version: snapshot.graphVersion,
        })),
      };
    }
    finally {
      response.off('close', onClose);
    }
  }
}
