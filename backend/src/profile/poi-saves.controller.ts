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
import { PoiService } from '../geo/pois/poi.service.js';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { PoiSaves } from '../social/poi-saves.js';
import {
  travelActor,
  travelReader,
} from '../travel/travel-command-context.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';
import {
  poiBookmarkPageInput,
  visiblePoiBookmarkPage,
} from './poi-bookmark-pages.js';

@Controller('me/saved-pois')
export class PoiSavesController {
  constructor(
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(PoiSaves) private readonly saves: PoiSaves,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  @Get()
  async list(@Query() query: unknown, @Req() request: NodeRequest) {
    const reader = await travelReader(request, this.identity);
    const page = poiBookmarkPageInput(query, ['saved-pois', reader.userId]);
    return this.pois.withStableAuthorVisibility(async () => {
      const result = await visiblePoiBookmarkPage(page, async (after, limit) => {
        const rows = await this.saves.list(reader.userId, after ? { poi_id: after.id, saved_at: after.time } : null, limit);
        return rows.map(({ poi_id, saved_at }) => ({ id: poi_id, time: saved_at }));
      }, ids => this.pois.listPublicByIds(ids));
      await reader.confirmSession();
      return result;
    });
  }

  @Get(':poiId')
  async get(@Param('poiId') rawId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    const reader = await travelReader(request, this.identity);
    fields(query, []);
    const poiId = travelUuid(rawId);
    return this.pois.withStableAuthorVisibility(() => this.pois.withPublicPoiAccess(poiId, async () => {
      const saved = await this.saves.has(reader.userId, poiId);
      await reader.confirmSession();
      return { saved };
    }));
  }

  @Put(':poiId')
  async set(@Param('poiId') rawId: string, @Query() query: unknown, @Body() input: unknown, @Req() request: NodeRequest) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    requireJson(request);
    fields(query, []);
    const poiId = travelUuid(rawId);
    const { saved, removal_confirmation: confirmation } = fields(input, ['saved', 'removal_confirmation']);
    if (typeof saved !== 'boolean' || (confirmation !== undefined
      && (saved || typeof confirmation !== 'string' || !/^[0-9a-f]{64}$/u.test(confirmation)))) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return saved
      ? this.pois.withPublicPoiAccess(poiId, () => this.saves.set(actor, poiId, true))
      : this.saves.set(actor, poiId, false, confirmation);
  }
}
