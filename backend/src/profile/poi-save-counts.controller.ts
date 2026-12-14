import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Query,
} from '@nestjs/common';
import { PoiService } from '../geo/pois/poi.service.js';
import { PoiSaveCounts } from '../social/poi-save-counts.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';

@Controller('pois/:poiId/save-count')
export class PoiSaveCountsController {
  constructor(
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(PoiSaveCounts) private readonly counts: PoiSaveCounts,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async get(@Param('poiId') rawId: string, @Query() query: unknown) {
    fields(query, []);
    const poiId = travelUuid(rawId);
    return this.pois.withPublicEpoch(poiId, async epoch => ({
      saved_count_floor: await this.counts.read(poiId, epoch),
    }));
  }
}
