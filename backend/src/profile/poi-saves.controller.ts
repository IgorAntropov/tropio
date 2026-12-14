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
import type { PoiView } from '../geo/pois/poi.service.js';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { feedFingerprint } from '../social/feed-content-input.js';
import { PoiSaves } from '../social/poi-saves.js';
import type { PoiSavePosition } from '../social/poi-saves.js';
import {
  travelActor,
  travelReader,
} from '../travel/travel-command-context.js';
import {
  date,
  fields,
  travelUuid,
} from '../travel/travel-input.js';

const saveTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}Z$/u;

function savedPoiPageInput(query: unknown, userId: string) {
  const { limit = '20', cursor } = fields(query, ['limit', 'cursor']);
  if (typeof limit !== 'string' || !/^(?:[1-9]\d?|100)$/u.test(limit)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const scope = feedFingerprint(['saved-pois', userId]);
  const encode = ({ poi_id, saved_at }: PoiSavePosition) => Buffer.from(`${scope}|${poi_id}|${saved_at}`).toString('base64url');
  if (cursor === undefined) {
    return { limit: Number(limit), after: null, encode };
  }
  if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/u.test(cursor)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const [, id, saved_at] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (!saved_at || !saveTime.test(saved_at)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  date(saved_at.slice(0, 10));
  const after = { poi_id: travelUuid(id), saved_at };
  if (encode(after) !== cursor) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { limit: Number(limit), after, encode };
}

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
    const page = savedPoiPageInput(query, reader.userId);
    const batchSize = Math.max(page.limit + 1, 50);
    const visible: { save: PoiSavePosition; poi: PoiView }[] = [];
    let after = page.after;
    while (visible.length <= page.limit) {
      const bookmarks = await this.saves.list(reader.userId, after, batchSize);
      const pois = await this.pois.listPublicByIds(bookmarks.map(row => row.poi_id));
      for (const save of bookmarks) {
        const poi = pois.get(save.poi_id);
        if (poi) {
          visible.push({ save, poi });
        }
      }
      if (bookmarks.length < batchSize) {
        break;
      }
      after = bookmarks.at(-1)!;
    }

    await reader.confirmSession();
    return {
      items: visible.slice(0, page.limit).map(({ poi }) => poi),
      next_cursor: visible.length > page.limit ? page.encode(visible[page.limit - 1]!.save) : null,
    };
  }

  @Get(':poiId')
  async get(@Param('poiId') rawId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    const reader = await travelReader(request, this.identity);
    fields(query, []);
    const poiId = travelUuid(rawId);
    return this.pois.withPublicPoiAccess(poiId, async () => {
      const saved = await this.saves.has(reader.userId, poiId);
      await reader.confirmSession();
      return { saved };
    });
  }

  @Put(':poiId')
  async set(@Param('poiId') rawId: string, @Query() query: unknown, @Body() input: unknown, @Req() request: NodeRequest) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    requireJson(request);
    fields(query, []);
    const poiId = travelUuid(rawId);
    const { saved } = fields(input, ['saved']);
    if (typeof saved !== 'boolean') {
      throw new BffProblem('INVALID_REQUEST');
    }
    return saved
      ? this.pois.withPublicPoiAccess(poiId, () => this.saves.set(actor, poiId, true))
      : this.saves.set(actor, poiId, false);
  }
}
