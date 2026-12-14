import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { PoiService } from '../geo/pois/poi.service.js';
import { IdentityService } from '../identity/identity.service.js';
import { PoiDiscussions } from '../social/poi-discussions.js';
import { PoiSaveCounts } from '../social/poi-save-counts.js';
import { PoiTripUseCounts } from '../social/poi-trip-use-counts.js';
import { PoiViews } from '../social/poi-views.js';
import { travelReader } from '../travel/travel-command-context.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';

@Controller('me/pois/:poiId/statistics')
export class PoiStatisticsController {
  constructor(
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(PoiViews) private readonly views: PoiViews,
    @Inject(PoiDiscussions) private readonly discussions: PoiDiscussions,
    @Inject(PoiSaveCounts) private readonly saves: PoiSaveCounts,
    @Inject(PoiTripUseCounts) private readonly tripUses: PoiTripUseCounts,
  ) {}

  @Get()
  async get(@Req() request: NodeRequest, @Param('poiId') rawId: string, @Query() query: unknown) {
    const reader = await travelReader(request, this.identity);
    fields(query, []);
    const poiId = travelUuid(rawId);
    return this.pois.withOwnedPoiStatistics(reader.userId, poiId, async ({ publication, wasPublic }) => {
      const views = wasPublic ? (await this.views.counts([poiId])).get(poiId) ?? 0 : null;
      const [discussion, saves, tripUse] = publication
        ? await Promise.all([
            this.discussions.statistics({ poiId, positionRevisionId: publication.positionRevisionId }, ids => this.identity.publicOrganizers(ids)),
            this.saves.readAuthorTotal(poiId, publication.publicEpoch),
            this.tripUses.read(poiId, publication.publicEpoch),
          ])
        : [null, null, null] as const;
      await reader.confirmSession();
      return {
        poi_id: poiId,
        views,
        likes: discussion?.likes ?? null,
        comments: discussion?.comments ?? null,
        saves,
        trip_use_count_floor: tripUse,
      };
    });
  }
}
