import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { requireSession } from '../identity/identity-session.js';
import { IdentityService } from '../identity/identity.service.js';
import { CatalogService } from '../publication/catalog.service.js';
import { feedInput } from '../publication/feed-input.js';
import { FeedEntryReports } from '../social/feed-entry-reports.js';
import { SocialFriendships } from '../social/friendships.js';
import { travelUuid } from '../travel/travel-input.js';
import { FeedTimeline } from './feed-timeline.js';

@Controller('feed')
export class FeedController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(SocialFriendships) private readonly friendships: SocialFriendships,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(FeedTimeline) private readonly timeline: FeedTimeline,
    @Inject(FeedEntryReports) private readonly reports: FeedEntryReports,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async list(@Req() request: NodeRequest, @Query() query: unknown) {
    const token = requireSession(request);
    const viewerId = await this.identity.authenticate(token);
    const input = feedInput(query, viewerId);
    await this.identity.markSessionActive(token);
    return this.catalog.withStableAuthorVisibility(() => this.readPage(token, viewerId, input));
  }

  private async readPage(token: string, viewerId: string, input: ReturnType<typeof feedInput>) {
    const friendsFeed = input.audience === 'friends' && !input.authorId;
    for (let attempt = 0; attempt < 2; attempt++) {
      const friends = friendsFeed ? await this.friendships.activeFriendIds(viewerId) : [];
      const owners = input.authorId ? [input.authorId] : friendsFeed ? [viewerId, ...friends] : null;
      const page = await this.timeline.list(input, viewerId, owners);
      const authors = [...new Set(page.items.map(item => item.organizer.id))].filter(id => id !== viewerId);
      const current = authors.length ? new Set(await this.friendships.activeFriendIds(viewerId)) : new Set<string>();
      if (page.items.some(item => (
        item.organizer.id !== viewerId && (friendsFeed || item.audience === 'friends') && !current.has(item.organizer.id)
      ))) {
        continue;
      }
      const connections = new Set([viewerId, ...authors.filter(id => current.has(id))]);
      const online = await this.identity.activeTravelers([...connections]);
      if (await this.identity.authenticate(token) !== viewerId) {
        throw new BffProblem('SESSION_REQUIRED');
      }
      if ((await this.reports.visible(page.items)).length !== page.items.length) {
        continue;
      }
      return {
        viewer_id: viewerId,
        ...page,
        items: page.items.map(item => ({
          ...item,
          organizer: {
            ...item.organizer,
            presence: connections.has(item.organizer.id) ? online.has(item.organizer.id) ? 'online' : 'offline' : undefined,
          },
        })),
      };
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  @Get('travel-media/:id/:mediaId')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  @Header('X-Content-Type-Options', 'nosniff')
  async image(@Param('id') id: string, @Param('mediaId') mediaId: string, @Req() request: NodeRequest) {
    const token = requireSession(request);
    await this.identity.authenticate(token);
    const target = { kind: 'trip' as const, id: travelUuid(id) };
    const fileId = travelUuid(mediaId);
    return this.catalog.withStableAuthorVisibility(async () => {
      const file = await this.catalog.feedImage(target.id, fileId);
      await this.identity.authenticate(token);
      if (await this.reports.hidden(target)) {
        throw new BffProblem('NOT_FOUND');
      }
      return new StreamableFile(file.bytes, { type: file.contentType, length: file.bytes.length });
    });
  }
}
