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
import { RouteDayCopies } from '../geo/routes/route-day-copies.js';
import { BffProblem } from '../http/bff-problem.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { RouteDraftCopies } from '../travel/route-draft-copies.js';
import { travelCommandContext } from '../travel/travel-command-context.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';

@Controller()
export class RouteDayCopyController {
  constructor(
    @Inject(RouteDraftCopies) private readonly drafts: RouteDraftCopies,
    @Inject(RouteDayCopies) private readonly routes: RouteDayCopies,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  @Post('routes/:routeId/copy')
  @HttpCode(201)
  async copy(@Param('routeId') routeId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    const { trip_revision_id, route_revision_id, include_photos } = fields(body, ['trip_revision_id', 'route_revision_id', 'include_photos']);
    if (typeof include_photos !== 'boolean') {
      throw new BffProblem('INVALID_REQUEST');
    }
    const input = {
      trip_revision_id: travelUuid(trip_revision_id),
      route_revision_id: travelUuid(route_revision_id),
      include_photos,
    };
    const sourceRouteId = travelUuid(routeId);
    const reserved = await this.drafts.reserve(editor, sourceRouteId, key, input);
    const target = {
      actorId: editor.userId,
      operationId: reserved.operationId,
      sourceTripId: reserved.sourceTripId,
      targetTripId: reserved.tripId,
      targetRouteId: reserved.routeId,
    };
    const result = reserved.result;
    try {
      if (result) {
        return await this.routes.confirm({ ...target, routeRevisionId: result.route_revision_id }, async () => {
          await editor.confirmSession();
          return result;
        });
      }
      const copied = await this.routes.prepare({
        ...target,
        sourceRouteId: reserved.sourceRouteId,
        sourceRevisionId: input.route_revision_id,
        includePhotos: input.include_photos,
      });
      return await this.routes.confirm({ ...target, routeRevisionId: copied.routeRevisionId }, () => this.drafts.finish(editor, reserved, copied));
    }
    catch (error) {
      if (error instanceof BffProblem && error.code === 'ROUTE_GEOMETRY_RESTRICTED'
        && (result || (await this.drafts.reserve(editor, sourceRouteId, key, input)).result)) {
        throw new BffProblem('COPY_RESULT_RESTRICTED', error.details);
      }
      throw error;
    }
  }
}
