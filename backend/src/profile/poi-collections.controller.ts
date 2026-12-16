import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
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
import { PoiCollections } from '../social/poi-collections.js';
import {
  travelActor,
  travelCommandContext,
  travelReader,
} from '../travel/travel-command-context.js';
import {
  fields,
  requiredText,
  travelUuid,
} from '../travel/travel-input.js';
import {
  poiBookmarkPageInput,
  visiblePoiBookmarkPage,
} from './poi-bookmark-pages.js';

function collectionName(body: unknown) {
  const { name } = fields(body, ['name']);
  if (typeof name !== 'string') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return requiredText(name.trim(), 80);
}

@Controller('me/poi-collections')
export class PoiCollectionsController {
  constructor(
    @Inject(PoiCollections) private readonly collections: PoiCollections,
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  @Get()
  async list(@Query() query: unknown, @Req() request: NodeRequest) {
    const reader = await travelReader(request, this.identity);
    const page = poiBookmarkPageInput(query, ['poi-collections', reader.userId]);
    const after = page.after ? { collection_id: page.after.id, created_at: page.after.time } : null;
    const rows = await this.collections.list(reader.userId, after, page.limit + 1);
    const last = rows[page.limit - 1];
    await reader.confirmSession();
    return {
      items: rows.slice(0, page.limit).map(({ collection_id, name }) => ({ collection_id, name })),
      next_cursor: rows.length > page.limit && last
        ? page.encode({ id: last.collection_id, time: last.created_at })
        : null,
    };
  }

  @Post()
  async create(@Query() query: unknown, @Body() input: unknown, @Req() request: NodeRequest) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    fields(query, []);
    return this.collections.create(editor, key, collectionName(input));
  }

  @Patch(':collectionId')
  async rename(
    @Param('collectionId') rawId: string, @Query() query: unknown, @Body() input: unknown, @Req() request: NodeRequest,
  ) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    requireJson(request);
    fields(query, []);
    return this.collections.rename(actor, travelUuid(rawId), collectionName(input));
  }

  @Delete(':collectionId')
  @HttpCode(204)
  async remove(@Param('collectionId') rawId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    fields(query, []);
    await this.collections.remove(actor, travelUuid(rawId));
  }

  @Get(':collectionId/places')
  async listPlaces(@Param('collectionId') rawId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    const reader = await travelReader(request, this.identity);
    const id = travelUuid(rawId);
    await this.collections.get(reader.userId, id);
    const page = poiBookmarkPageInput(query, ['poi-collection-places', reader.userId, id]);
    return this.pois.withStableAuthorVisibility(async () => {
      const result = await visiblePoiBookmarkPage(page, async (after, limit) => {
        const rows = await this.collections.listPlaces(reader.userId, id, after ? { poi_id: after.id, added_at: after.time } : null, limit);
        return rows.map(({ poi_id, added_at }) => ({ id: poi_id, time: added_at }));
      }, ids => this.pois.listPublicByIds(ids));
      const collection = await this.collections.get(reader.userId, id);
      await reader.confirmSession();
      return { collection, ...result };
    });
  }

  @Put(':collectionId/places/:poiId')
  @HttpCode(204)
  async addPlace(
    @Param('collectionId') rawId: string, @Param('poiId') rawPoiId: string, @Query() query: unknown, @Req() request: NodeRequest,
  ) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    fields(query, []);
    const id = travelUuid(rawId);
    const poiId = travelUuid(rawPoiId);
    await this.collections.get(actor.userId, id);
    await this.pois.withPublicPoiAccess(poiId, () => this.collections.addPlace(actor, id, poiId));
  }

  @Delete(':collectionId/places/:poiId')
  @HttpCode(204)
  async removePlace(
    @Param('collectionId') rawId: string, @Param('poiId') rawPoiId: string, @Query() query: unknown, @Req() request: NodeRequest,
  ) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    fields(query, []);
    await this.collections.removePlace(actor, travelUuid(rawId), travelUuid(rawPoiId));
  }
}
