import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { PoiService } from '../geo/pois/poi.service.js';
import { BffProblem } from '../http/bff-problem.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { PoiViews } from '../social/poi-views.js';
import {
  travelActor,
  travelReader,
} from '../travel/travel-command-context.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';

const maximumPlaces = 50;

function requestedPlaces(query: unknown) {
  const { poi_ids } = fields(query, ['poi_ids']);
  if (typeof poi_ids !== 'string' || poi_ids.length > maximumPlaces * 37 - 1) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const ids = poi_ids.split(',').map(travelUuid);
  if (ids.length > maximumPlaces || new Set(ids).size !== ids.length) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return ids;
}

@Controller()
export class PoiViewsController {
  constructor(
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(PoiViews) private readonly views: PoiViews,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  @Post('pois/:poiId/views')
  @HttpCode(204)
  async record(@Param('poiId') rawId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    fields(query, []);
    const length = request.headers['content-length'];
    if ((length !== undefined && length !== '0') || request.headers['transfer-encoding'] !== undefined) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const poiId = travelUuid(rawId);
    await this.pois.withPublicPoiAccess(poiId, authorId => authorId === actor.userId
      ? actor.confirmSession()
      : this.views.record(actor, poiId));
  }

  @Get('me/poi-view-counts')
  async counts(@Query() query: unknown, @Req() request: NodeRequest) {
    const reader = await travelReader(request, this.identity);
    const ids = requestedPlaces(query);
    return this.pois.withOwnedPoiPublicationHistory(reader.userId, ids, async (history) => {
      const publishedIds = ids.filter(id => history.get(id));
      const counts = publishedIds.length ? await this.views.counts(publishedIds) : new Map<string, number>();
      await reader.confirmSession();
      return {
        items: ids.map(poi_id => ({ poi_id, views: history.get(poi_id) ? counts.get(poi_id) ?? 0 : null })),
      };
    });
  }
}
