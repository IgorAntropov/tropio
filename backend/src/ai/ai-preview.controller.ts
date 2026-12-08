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
import { vehicleFerryPayload } from '../geo/routes/vehicle-ferry.js';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { identitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { mutationSession } from '../identity/identity-session.js';
import { travelActor } from '../travel/travel-command-context.js';
import { withClientSignal } from './ai-client-signal.js';
import { AiPlaceDetails } from './ai-place-details.js';
import { AiPreviewConfirmation } from './ai-preview-confirmation.js';
import { AiPreviewPlanner } from './ai-preview-planner.js';
import type { AiPreviewQuery } from './ai-preview-planner.js';
import {
  AiPreviewVersions,
  completeBorderData,
  usesUnverifiedIceRoad,
} from './ai-preview-versions.js';
import type { AiPreviewSnapshot } from './ai-preview-versions.js';
import { maximumAiProgramDays } from './ai-program-options.js';
import { AiRoadTripDialog } from './ai-road-trip-dialog.js';
import { roadTripExpenseContextDigest } from './road-trip-expense-scope.js';
import {
  AiRoadTripPlanner,
  maximumRoadTripPreviewDays,
} from './ai-road-trip-planner.js';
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
  const { days, duration_scope: durationScope, transport_mode: transportMode } = input;
  if (Object.keys(input).some(key => !['city', 'country', 'days', 'duration_scope', 'transport_mode', 'interests', 'place_types', 'origin', 'avoid_borders'].includes(key))
    || typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > maximumAiProgramDays
    || (transportMode !== 'foot' && transportMode !== 'bicycle')
    || (durationScope !== undefined && durationScope !== 'trip' && durationScope !== 'destination')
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
    days,
    durationScope,
    transportMode,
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

function readPlaceDetailsRequest(body: unknown) {
  const { version_token, day, place_id, ...extra } = readBody(body);
  if (Object.keys(extra).length || typeof version_token !== 'string'
    || (place_id !== undefined && (typeof place_id !== 'string' || !uuid.test(place_id)))
    || (day !== undefined && (typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > maximumRoadTripPreviewDays))) {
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
    @Inject(AiPlaceDetails) private readonly placeDetails: AiPlaceDetails,
    @Inject(AiRoadTripDialog) private readonly roadTripDialog: AiRoadTripDialog,
    @Inject(AiRoadTripPlanner) private readonly roadTripPlanner: AiRoadTripPlanner,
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

  @Post('preview/road-trip')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async previewRoadTrip(
    @Req() request: NodeRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    const ownerId = await this.identity.authenticate(mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    const { road_trip_token: token, ...extra } = readBody(body);
    if (typeof token !== 'string' || Object.keys(extra).length) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const context = this.roadTripDialog.readyContext(ownerId, token);
    return this.showPreview(ownerId, response, async (signal) => {
      const preview = await this.roadTripPlanner.preview(context, signal, ownerId);
      return {
        ...preview,
        roadTripExpenseContextDigest: roadTripExpenseContextDigest(context),
        ...(preview.roadTrip?.stop_offers?.length || preview.verifiedRoadTripStops?.length ? { roadTripOfferContextToken: token } : {}),
      };
    });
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
    if (version.roadTrip) {
      throw new BffProblem('INVALID_REQUEST');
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
    if (version.roadTrip) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.showPreview(ownerId, response, signal => this.planner.recalculate(version, day, place_id, signal, after_stop_id));
  }

  @Post('preview/places')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async places(
    @Req() request: NodeRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    const ownerId = await this.identity.authenticate(mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    const { version_token, day, place_id } = readPlaceDetailsRequest(body);
    const version = this.versions.read(version_token, ownerId);
    const days = day === undefined ? version.days : version.days.slice(day - 1, day);
    if (Date.now() >= version.expiresAt || !days.length) {
      throw new BffProblem('NOT_FOUND');
    }
    const distinctPlaces = new Map(days.flatMap(({ suggestions }) =>
      (suggestions ?? []).slice(0, aiPlaceTypes.length).map(place => [place.id, place] as const),
    ));
    if (place_id) {
      const place = distinctPlaces.get(place_id) ?? days.flatMap(({ stops }) => stops).find(stop => stop.id === place_id);
      if (!place?.sourceUrl) {
        throw new BffProblem('NOT_FOUND');
      }
      const { sourceUrl } = place;
      return withClientSignal(response, async signal => ({
        places: await this.placeDetails.read([{ ...place, id: place_id, sourceUrl }], signal),
      }));
    }
    const places = [...distinctPlaces.values()].slice(0, aiPlaceTypes.length * (day === undefined ? 3 : 1));
    return withClientSignal(response, async signal => ({
      places: await this.placeDetails.read(places, signal),
    }));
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
    return withClientSignal(response, async (signal) => {
      const snapshot = await plan(signal);
      if (usesUnverifiedIceRoad(snapshot.days)) {
        throw new BffProblem('AI_PREVIEW_STALE');
      }
      const version = this.versions.issue(ownerId, snapshot);
      const sections = snapshot.days.flatMap(day => day.sections);
      const borders = sections.flatMap(section => section.borders ?? []);
      const reportBorders = Boolean(snapshot.originCity || snapshot.avoidBorders || borders.length);
      return {
        ...version,
        city: snapshot.city,
        country: snapshot.country,
        center: snapshot.center,
        transport_mode: snapshot.transportMode ?? 'foot',
        ...(snapshot.originCity ? { origin_city: snapshot.originCity } : {}),
        ...(snapshot.roadTrip
          ? { road_trip: {
              ...snapshot.roadTrip,
              ...(snapshot.roadTrip.stop_offers
                ? { stop_offers: snapshot.roadTrip.stop_offers.map(offer => ({
                    place_id: offer.place_id,
                    name: offer.name,
                    source_url: offer.source_url,
                    category: offer.category,
                    position: offer.position,
                    distance_from_route_m: offer.distance_from_route_m,
                    added_distance_m: offer.added_distance_m,
                  })) }
                : {}),
            } }
          : {}),
        ...(snapshot.avoidBorders ? { avoid_borders: true } : {}),
        ...(snapshot.overnightBaseUnavailable ? { overnight_base_unavailable: true } : {}),
        ...(reportBorders ? { border_data: sections.every(completeBorderData) ? 'available' : 'incomplete', borders } : {}),
        days: snapshot.days.map(({ description, endsAtHotel, stops, sections, suggestions, localDate, ferryWaitSeconds }, index) => {
          const car = sections.filter(section => section.transportMode === 'car');
          const bicycle = sections.filter(section => section.transportMode === 'bicycle');
          const foot = sections.filter(section => !section.transportMode);
          const ferries = sections.filter(section => section.transportMode === 'ferry');
          const total = summarizeWalkingSections(sections);
          return ({
            day: index + 1,
            area: description,
            stops: stops.map(({ id, name, category, position, sourceUrl, visitMinutes }, stopIndex) => ({
              id,
              name,
              category,
              position,
              source_url: sourceUrl,
              visit_minutes: visitMinutes,
              can_insert_after: snapshot.roadTrip || (endsAtHotel && stopIndex === stops.length - 1) ? false : undefined,
              can_reposition: !snapshot.roadTrip && !(endsAtHotel && stopIndex === stops.length - 1)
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
            ...total,
            ...(localDate ? { local_date: localDate } : {}),
            ...(ferries.length
              ? {
                  duration_s: total.duration_s + (ferryWaitSeconds ?? 0),
                  ferry_duration_s: summarizeWalkingSections(ferries).duration_s,
                  ferry_wait_duration_s: ferryWaitSeconds ?? 0,
                }
              : {}),
            ...(car.length || bicycle.length
              ? {
                  ...(car.length ? { driving_duration_s: summarizeWalkingSections(car).duration_s, walking_duration_s: summarizeWalkingSections(foot).duration_s } : {}),
                  ...(bicycle.length ? { cycling_duration_s: summarizeWalkingSections(bicycle).duration_s } : {}),
                  segments: ferries.length
                    ? sections.map(({ transportMode, geometry, ferry }) => ({
                        transport_mode: transportMode ?? 'foot',
                        geometry,
                        ...(ferry ? { ferry: vehicleFerryPayload(ferry) } : {}),
                      }))
                    : [
                        ...(car.length ? [{ transport_mode: 'car', geometry: summarizeWalkingSections(car).geometry }] : []),
                        ...(bicycle.length ? [{ transport_mode: 'bicycle', geometry: summarizeWalkingSections(bicycle).geometry }] : []),
                        ...(foot.length ? [{ transport_mode: 'foot', geometry: summarizeWalkingSections(foot).geometry }] : []),
                      ],
                }
              : {}),
            graph_version: snapshot.graphVersion,
          });
        }),
      };
    });
  }
}
