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
import { requireJson } from '../http/json-request.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { PoiAuthorSubscriptions } from '../social/poi-author-subscriptions.js';
import {
  travelActor,
  travelReader,
} from '../travel/travel-command-context.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';
import { poiBookmarkPageInput } from './poi-bookmark-pages.js';

@Controller('me/poi-author-subscriptions')
export class PoiAuthorSubscriptionsController {
  constructor(
    @Inject(PoiAuthorSubscriptions) private readonly subscriptions: PoiAuthorSubscriptions,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  @Get()
  async list(@Query() query: unknown, @Req() request: NodeRequest) {
    const reader = await travelReader(request, this.identity);
    const page = poiBookmarkPageInput(query, ['poi-author-subscriptions', reader.userId]);
    const after = page.after ? { author_id: page.after.id, started_at: page.after.time } : null;
    const rows = await this.subscriptions.list(reader.userId, after, page.limit + 1);
    const selected = rows.slice(0, page.limit);
    const authors = await this.identity.publicOrganizers(selected.map(row => row.author_id));
    const last = selected.at(-1);
    await reader.confirmSession();
    return {
      items: selected.map(({ author_id }) => ({ author_id, author: authors.get(author_id) ?? null })),
      next_cursor: rows.length > page.limit && last
        ? page.encode({ id: last.author_id, time: last.started_at })
        : null,
    };
  }

  @Get(':authorId')
  async get(@Param('authorId') rawId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    const reader = await travelReader(request, this.identity);
    fields(query, []);
    const authorId = travelUuid(rawId);
    await this.requireOtherAuthor(reader.userId, authorId);
    const state = await this.subscriptions.get(reader.userId, authorId);
    await reader.confirmSession();
    return state;
  }

  @Put(':authorId')
  async set(@Param('authorId') rawId: string, @Query() query: unknown, @Body() input: unknown, @Req() request: NodeRequest) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    requireJson(request);
    fields(query, []);
    const authorId = travelUuid(rawId);
    const { subscribed } = fields(input, ['subscribed']);
    if (typeof subscribed !== 'boolean') {
      throw new BffProblem('INVALID_REQUEST');
    }
    if (subscribed) {
      await this.requireOtherAuthor(actor.userId, authorId);
    }
    return this.subscriptions.set(actor, authorId, subscribed);
  }

  private async requireOtherAuthor(userId: string, authorId: string) {
    if (userId === authorId) {
      throw new BffProblem('NOT_FOUND');
    }
    await this.identity.getPublicProfile(authorId);
  }
}
