import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Query,
} from '@nestjs/common';
import { PoiService } from '../geo/pois/poi.service.js';
import { PoiTripUseCounts } from '../social/poi-trip-use-counts.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';

@Controller('pois/:poiId/trip-use-count')
export class PoiTripUseCountsController {
  constructor(
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(PoiTripUseCounts) private readonly counts: PoiTripUseCounts,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async get(@Param('poiId') rawId: string, @Query() query: unknown) {
    fields(query, []);
    const poiId = travelUuid(rawId);
    return this.pois.withPublicEpoch(poiId, async epoch => ({
      trip_use_count_floor: await this.counts.read(poiId, epoch),
    }));
  }
}
