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
import { AiPreviewConfirmation } from './ai-preview-confirmation.js';
import { AiPreviewPlanner } from './ai-preview-planner.js';
import type { AiPreviewQuery } from './ai-preview-planner.js';
import { AiPreviewVersions } from './ai-preview-versions.js';
import type { AiPreviewSnapshot } from './ai-preview-versions.js';
import type {
  AiInterest,
  AiPlaceType,
} from './preview-providers.js';
import {
  aiPlaceTypes,
  isNearbyPlaceCategory,
} from './preview-providers.js';
import { summarizeWalkingSections } from './walking-order.js';

const allowedInterests: readonly AiInterest[] = ['culture', 'city_walks'];
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;

function destinationText(value: unknown, pattern: RegExp): string {
  if (typeof value !== 'string' || value.trim().length > 80 || value.length > 80 || !pattern.test(value) || !/\p{L}/u.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value.normalize('NFC').trim().replace(/\p{Zs}+/gu, ' ');
}

function readBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return body as Record<string, unknown>;
}

const cityText = /^[\p{L}\p{M}\p{N}\p{Zs}.'’\p{Pd}]+$/u;
const countryText = /^[\p{L}\p{M}\p{N}\p{Zs}.,'’\p{Pd}]+$/u;

function readOrigin(value: unknown): AiPreviewQuery['origin'] {
  if (value === undefined) {
    return undefined;
  }
  const origin = readBody(value);
  if (Object.hasOwn(origin, 'position')) {
    const position = readBody(origin.position);
    const { lon, lat } = position;
    if (Object.keys(origin).length !== 1 || Object.keys(position).length !== 2
      || typeof lon !== 'number' || typeof lat !== 'number' || !Number.isFinite(lon) || !Number.isFinite(lat)
      || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return { position: { lon, lat } };
  }
  if (Object.keys(origin).some(key => key !== 'city' && key !== 'country')) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    city: destinationText(origin.city, cityText),
    country: origin.country === undefined ? undefined : destinationText(origin.country, countryText),
  };
}

function readPreviewQuery(body: unknown): AiPreviewQuery {
  const input = readBody(body);
  if (Object.keys(input).some(key => !['city', 'country', 'days', 'transport_mode', 'interests', 'place_types', 'origin', 'avoid_borders'].includes(key))
    || input.days !== 3 || input.transport_mode !== 'foot'
    || (input.avoid_borders !== undefined && typeof input.avoid_borders !== 'boolean')) {
    throw new BffProblem('INVALID_REQUEST');
  }
  if (input.interests !== undefined && (!Array.isArray(input.interests) || input.interests.length < 1 || input.interests.length > allowedInterests.length
    || !input.interests.every(value => allowedInterests.includes(value as AiInterest))
    || new Set(input.interests).size !== input.interests.length)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  if (input.place_types !== undefined && (!Array.isArray(input.place_types) || input.place_types.length > aiPlaceTypes.length
    || !input.place_types.every(isNearbyPlaceCategory)
    || new Set(input.place_types).size !== input.place_types.length)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const origin = readOrigin(input.origin);
  const nearby = origin && 'position' in origin;
  if (nearby && (input.city !== undefined || input.country !== undefined)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    city: nearby ? undefined : destinationText(input.city, cityText),
    country: input.country === undefined ? undefined : destinationText(input.country, countryText),
    origin,
    interests: (input.interests ?? allowedInterests) as readonly AiInterest[],
    placeTypes: input.place_types as readonly AiPlaceType[] | undefined,
    ...(input.avoid_borders === true ? { avoidBorders: true } : {}),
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
  const { version_token, day, place_id, after_stop_id } = input;
  if (Object.keys(input).some(key => !['version_token', 'day', 'place_id', 'after_stop_id'].includes(key))
    || typeof version_token !== 'string' || (typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > 14)
    || typeof place_id !== 'string' || !uuid.test(place_id)
    || (after_stop_id !== undefined && (typeof after_stop_id !== 'string' || !uuid.test(after_stop_id)))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    version_token,
    day,
    place_id,
    after_stop_id,
  };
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

  @Post('preview/avoid-borders')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async avoidBorders(
    @Req() request: NodeRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    const ownerId = await this.identity.authenticate(mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    const version = this.versions.read(readVersionToken(body), ownerId);
    if (Date.now() >= version.expiresAt) {
      throw new BffProblem('NOT_FOUND');
    }
    return this.showPreview(ownerId, response, signal => this.planner.rebuildWithoutBorders(version, signal));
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
    const { version_token, day, place_id, after_stop_id } = readRecalculation(body);
    const version = this.versions.read(version_token, ownerId);
    if (Date.now() >= version.expiresAt) {
      throw new BffProblem('NOT_FOUND');
    }
    return this.showPreview(ownerId, response, signal => this.planner.recalculate(version, day, place_id, signal, after_stop_id));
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
      const sections = snapshot.days.flatMap(day => day.sections);
      const borders = sections.flatMap(section => section.borders ?? []);
      const reportBorders = Boolean(snapshot.originCity || snapshot.avoidBorders || borders.length);
      return {
        ...version,
        city: snapshot.city,
        country: snapshot.country,
        center: snapshot.center,
        transport_mode: 'foot',
        ...(snapshot.originCity ? { origin_city: snapshot.originCity } : {}),
        ...(snapshot.avoidBorders ? { avoid_borders: true } : {}),
        ...(snapshot.overnightBaseUnavailable ? { overnight_base_unavailable: true } : {}),
        ...(reportBorders ? { border_data: sections.some(section => section.borders === undefined) ? 'incomplete' : 'available', borders } : {}),
        days: snapshot.days.map(({ description, endsAtHotel, stops, sections, suggestions }, index) => {
          const car = sections.filter(section => section.transportMode === 'car');
          const foot = sections.filter(section => section.transportMode !== 'car');
          return ({
            day: index + 1,
            area: description,
            stops: stops.map(({ id, name, category, position, sourceUrl }, stopIndex) => ({
              id,
              name,
              category,
              position,
              source_url: sourceUrl,
              can_insert_after: endsAtHotel && stopIndex === stops.length - 1 ? false : undefined,
              can_reposition: !(endsAtHotel && stopIndex === stops.length - 1)
                && stopIndex >= (car.length ? 2 : snapshot.linkedDays && index > 0 ? 1 : 0) && isNearbyPlaceCategory(category)
                ? true
                : undefined,
            })),
            suggestions: (suggestions ?? []).map(({ id, name, category, position, sourceUrl }) => ({
              id,
              name,
              category,
              position,
              source_url: sourceUrl,
            })),
            ...summarizeWalkingSections(sections),
            ...(car.length
              ? {
                  driving_duration_s: summarizeWalkingSections(car).duration_s,
                  walking_duration_s: summarizeWalkingSections(foot).duration_s,
                  segments: [
                    { transport_mode: 'car', geometry: summarizeWalkingSections(car).geometry },
                    ...(foot.length ? [{ transport_mode: 'foot', geometry: summarizeWalkingSections(foot).geometry }] : []),
                  ],
                }
              : {}),
            graph_version: snapshot.graphVersion,
          });
        }),
      };
    }
    finally {
      response.off('close', onClose);
    }
  }
}
