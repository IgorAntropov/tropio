import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import {
  readToken,
  sessionCookie,
} from '../identity/identity-session.js';
import { IdentityService } from '../identity/identity.service.js';
import { PoiRatings } from '../social/poi-ratings.js';
import type { PoiRatingContext } from '../social/poi-ratings.js';
import {
  travelCommandContext,
  travelReader,
} from '../travel/travel-command-context.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';

const ratingFields = ['score', 'position_revision_id', 'expected_rating_revision_id'];

@Controller()
export class PoiRatingsController {
  constructor(
    @Inject(PoiRatings) private readonly ratings: PoiRatings,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  @Get('pois/:poiId/rating')
  async publicRating(@Param('poiId') rawPoiId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    fields(query, []);
    const poiId = travelUuid(rawPoiId);
    const token = readToken(request, sessionCookie);
    const actorId = await this.identity.optionalViewer(token);
    const rating = await this.ratings.read({ poiId }, actorId);
    if (actorId && await this.identity.optionalViewer(token) !== actorId) {
      throw new BffProblem('SESSION_REQUIRED');
    }
    return rating;
  }

  @Get('trips/:tripId/pois/:poiId/rating')
  async tripRating(
    @Param('tripId') rawTripId: string, @Param('poiId') rawPoiId: string, @Query() query: unknown, @Req() request: NodeRequest,
  ) {
    fields(query, []);
    const reader = await travelReader(request, this.identity);
    const rating = await this.ratings.read({ poiId: travelUuid(rawPoiId), tripId: travelUuid(rawTripId) }, reader.userId);
    await reader.confirmSession();
    return rating;
  }

  @Put('pois/:poiId/rating')
  updatePublicRating(
    @Param('poiId') rawPoiId: string, @Query() query: unknown, @Body() body: unknown, @Req() request: NodeRequest,
  ) {
    fields(query, []);
    return this.update({ poiId: travelUuid(rawPoiId) }, body, request);
  }

  @Put('trips/:tripId/pois/:poiId/rating')
  updateTripRating(
    @Param('tripId') rawTripId: string, @Param('poiId') rawPoiId: string,
    @Query() query: unknown, @Body() body: unknown, @Req() request: NodeRequest,
  ) {
    fields(query, []);
    return this.update({ poiId: travelUuid(rawPoiId), tripId: travelUuid(rawTripId) }, body, request);
  }

  private async update(context: PoiRatingContext, body: unknown, request: NodeRequest) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    const input = fields(body, context.tripId ? ratingFields : [...ratingFields, 'public_epoch']);
    const { score, position_revision_id: position, expected_rating_revision_id: expectedRating, public_epoch: epoch } = input;
    if (typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5) {
      throw new BffProblem('INVALID_REQUEST');
    }

    const rating = await this.ratings.write(context, editor.userId, {
      score,
      key,
      positionRevisionId: travelUuid(position),
      expectedRatingRevisionId: expectedRating === null ? null : travelUuid(expectedRating),
      ...(context.tripId ? {} : { publicEpoch: travelUuid(epoch) }),
    }, editor.confirmSession);
    await editor.confirmSession();
    return rating;
  }
}
