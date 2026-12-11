import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { TripRouteCopies } from '../geo/routes/trip-route-copies.js';
import { BffProblem } from '../http/bff-problem.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { travelCommandContext } from '../travel/travel-command-context.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';
import { TripDraftCopies } from '../travel/trip-draft-copies.js';

@Controller()
export class TripDraftCopyController {
  constructor(
    @Inject(TripDraftCopies) private readonly drafts: TripDraftCopies,
    @Inject(TripRouteCopies) private readonly routes: TripRouteCopies,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  @Post('trips/:tripId/copy')
  @HttpCode(201)
  async copy(@Param('tripId') tripId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    const { trip_revision_id, include_photos } = fields(body, ['trip_revision_id', 'include_photos']);
    if (typeof include_photos !== 'boolean') {
      throw new BffProblem('INVALID_REQUEST');
    }
    const input = { trip_revision_id: travelUuid(trip_revision_id), include_photos };
    const sourceTripId = travelUuid(tripId);
    const reserved = await this.drafts.reserve(editor, sourceTripId, key, input);
    const scope = {
      actorId: editor.userId,
      operationId: reserved.operationId,
      sourceTripId: reserved.sourceTripId,
      targetTripId: reserved.tripId,
      includePhotos: input.include_photos,
      routes: reserved.routes,
    };
    const result = reserved.result;
    try {
      if (result) {
        return await this.routes.confirm(scope, async () => {
          await editor.confirmSession();
          return result;
        });
      }
      const copied = await this.routes.prepare(scope);
      return await this.routes.confirm(scope, () => this.drafts.finish(editor, reserved, copied));
    }
    catch (error) {
      if (error instanceof BffProblem && error.code === 'ROUTE_GEOMETRY_RESTRICTED'
        && (result || (await this.drafts.reserve(editor, sourceTripId, key, input)).result)) {
        throw new BffProblem('COPY_RESULT_RESTRICTED', error.details);
      }
      throw error;
    }
  }
}
