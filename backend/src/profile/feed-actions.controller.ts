import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type {
  NodeRequest,
  NodeResponse,
} from '@nestjs/platform-node';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import {
  mutationSession,
  requireSession,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import type { PublicOrganizer } from '../identity/identity.service.js';
import { CatalogService } from '../publication/catalog.service.js';
import { FeedProgress } from '../publication/feed-progress.js';
import { FeedCommentReports } from '../social/feed-comment-reports.js';
import { FeedContent } from '../social/feed-content.js';
import type {
  FeedManualPost,
  FeedStoryFrame,
} from '../social/feed-content.js';
import {
  commentPageInput,
  editFeedCommentInput,
  feedAudience,
  feedCommentInput,
  feedMediaInput,
  feedPostInput,
  feedStoryInput,
  feedTarget,
  feedText,
  reportFeedInput,
} from '../social/feed-content-input.js';
import { FeedEngagement } from '../social/feed-engagement.js';
import type { FeedCommentRow } from '../social/feed-engagement.js';
import {
  FeedEntryReports,
  postReportSnapshot,
  progressReportSnapshot,
  tripReportSnapshot,
} from '../social/feed-entry-reports.js';
import type { FeedEntry } from '../social/feed-queries.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';

type EntryParams = { kind: string; id: string };
type CommentParams = EntryParams & { commentId: string };

function privateFeed() {
  return applyDecorators(Header('Cache-Control', 'private, no-store'), Header('Vary', 'Cookie'));
}

function commandKey(request: NodeRequest) {
  const key = request.headers['idempotency-key'];
  return key === undefined ? undefined : travelUuid(key);
}

function storyFrame(frame: FeedStoryFrame) {
  return {
    id: frame.id,
    media: frame.media,
    caption: frame.caption,
    published_at: frame.published_at,
    expires_at: frame.expires_at,
    seen: frame.seen,
  };
}

function commentAuthorIds(rows: FeedCommentRow[]) {
  return [...new Set(rows.flatMap(row => row.reply_to_author_id ? [row.author_id, row.reply_to_author_id] : [row.author_id]))];
}

function visibleComment({ author_id, reply_to_author_id, ...comment }: FeedCommentRow, authors: Map<string, PublicOrganizer>) {
  const author = authors.get(author_id);
  if (!author) {
    return undefined;
  }
  const replyAuthor = reply_to_author_id ? authors.get(reply_to_author_id) : undefined;
  return {
    ...comment,
    author,
    reply_to_id: replyAuthor ? comment.reply_to_id : null,
    ...(replyAuthor ? { reply_to_author: replyAuthor } : {}),
  };
}

@Controller('feed')
export class FeedActionsController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(FeedContent) private readonly content: FeedContent,
    @Inject(FeedEngagement) private readonly engagement: FeedEngagement,
    @Inject(FeedProgress) private readonly progress: FeedProgress,
    @Inject(FeedCommentReports) private readonly commentReports: FeedCommentReports,
    @Inject(FeedEntryReports) private readonly entryReports: FeedEntryReports,
  ) {}

  private async viewer(request: NodeRequest, write = false) {
    const token = write ? mutationSession(request, this.settings.browserOrigin) : requireSession(request);
    const id = await this.identity.authenticate(token);
    return { id, token };
  }

  private async confirmViewer({ id, token }: { id: string; token: string }) {
    if (await this.identity.authenticate(token) !== id) {
      throw new BffProblem('SESSION_REQUIRED');
    }
  }

  private async requireEntry(target: FeedEntry, viewerId: string) {
    if (target.kind === 'trip') {
      if (!await this.catalog.canAccessFeedTrip(target.id)) {
        throw new BffProblem('NOT_FOUND');
      }
    }
    else if (target.kind === 'progress') {
      if (!await this.progress.canRead(target.id, viewerId)) {
        throw new BffProblem('NOT_FOUND');
      }
    }
    else {
      await this.identity.getPublicProfile(await this.content.postAuthor(target.id, viewerId));
    }
  }

  private async entry(request: NodeRequest, { kind, id }: EntryParams, write = false) {
    const viewer = await this.viewer(request, write);
    const target = feedTarget(kind, id);
    await this.requireEntry(target, viewer.id);
    await this.confirmViewer(viewer);
    return { viewer, target };
  }

  private async manualPost(post: FeedManualPost, viewerId: string) {
    const { author_id, ...details } = post;
    const [authors, metrics] = await Promise.all([
      this.identity.publicOrganizers([author_id]),
      this.engagement.metrics(viewerId, [{ kind: 'post', id: post.id }]),
    ]);
    const organizer = authors.get(author_id);
    if (!organizer) {
      throw new BffProblem('NOT_FOUND');
    }
    return { ...details, organizer, metrics: metrics.get('post:' + post.id)! };
  }

  @Post('posts')
  @privateFeed()
  async createPost(@Req() request: NodeRequest, @Body() body: unknown) {
    const viewer = await this.viewer(request, true);
    const post = await this.content.createPost(viewer.id, feedPostInput(body), commandKey(request));
    return this.manualPost(post, viewer.id);
  }

  @Patch('posts/:id')
  @privateFeed()
  async updatePost(@Req() request: NodeRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = await this.viewer(request, true);
    const post = await this.content.updatePost(viewer.id, travelUuid(id), feedPostInput(body));
    return this.manualPost(post, viewer.id);
  }

  @Delete('posts/:id')
  @HttpCode(204)
  @privateFeed()
  async removePost(@Req() request: NodeRequest, @Param('id') id: string) {
    const viewer = await this.viewer(request, true);
    await this.content.removePost(viewer.id, travelUuid(id));
  }

  @Get('stories')
  @privateFeed()
  async stories(@Req() request: NodeRequest, @Query() query: unknown) {
    const viewer = await this.viewer(request);
    const input = feedAudience(fields(query, ['audience']).audience);
    const candidates = await this.content.stories(viewer.id, input);
    const authors = await this.identity.publicOrganizers([...new Set(candidates.map(frame => frame.author_id))]);
    await this.confirmViewer(viewer);
    const frames = await this.content.stories(viewer.id, input, candidates.filter(frame => authors.has(frame.author_id)).map(frame => frame.id));
    const groups = new Map<string, { organizer: PublicOrganizer; frames: ReturnType<typeof storyFrame>[] }>();
    for (const frame of frames) {
      const organizer = authors.get(frame.author_id);
      if (!organizer) {
        continue;
      }
      const group = groups.get(organizer.id) ?? { organizer, frames: [] };
      group.frames.push(storyFrame(frame));
      groups.set(organizer.id, group);
    }
    return { viewer_id: viewer.id, items: [...groups.values()] };
  }

  @Post('stories')
  @privateFeed()
  async createStories(@Req() request: NodeRequest, @Body() body: unknown) {
    const viewer = await this.viewer(request, true);
    const frames = await this.content.createStories(viewer.id, feedStoryInput(body), commandKey(request));
    return { items: frames.map(storyFrame) };
  }

  @Delete('stories/:id')
  @HttpCode(204)
  @privateFeed()
  async removeStory(@Req() request: NodeRequest, @Param('id') id: string) {
    const viewer = await this.viewer(request, true);
    await this.content.removeStory(viewer.id, travelUuid(id));
  }

  @Put('stories/:id/seen')
  @HttpCode(204)
  @privateFeed()
  async seeStory(@Req() request: NodeRequest, @Param('id') rawId: string) {
    const viewer = await this.viewer(request, true);
    const id = travelUuid(rawId);
    await this.identity.getPublicProfile(await this.content.storyAuthor(id, viewer.id));
    await this.confirmViewer(viewer);
    await this.content.seeStory(viewer.id, id);
  }

  @Post('media')
  @privateFeed()
  async uploadMedia(@Req() request: NodeRequest, @Body() body: unknown) {
    const viewer = await this.viewer(request, true);
    const image = await feedMediaInput(body);
    await this.confirmViewer(viewer);
    return this.content.uploadMedia(viewer.id, image, commandKey(request));
  }

  @Get('media/:id')
  @privateFeed()
  async media(@Req() request: NodeRequest, @Param('id') rawId: string, @Res() response: NodeResponse) {
    const viewer = await this.viewer(request);
    const id = travelUuid(rawId);
    await this.identity.getPublicProfile(await this.content.mediaOwner(viewer.id, id));
    await this.confirmViewer(viewer);
    const image = await this.content.readMedia(viewer.id, id);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Vary', 'Cookie');
    response.setHeader('Content-Type', image.contentType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(image.bytes);
  }

  @Post('entries/:kind/:id/views')
  @HttpCode(200)
  @privateFeed()
  async view(@Req() request: NodeRequest, @Param() params: EntryParams) {
    const { viewer, target } = await this.entry(request, params, true);
    return this.engagement.addView(viewer.id, target);
  }

  @Put('entries/:kind/:id/like')
  @privateFeed()
  async like(@Req() request: NodeRequest, @Param() params: EntryParams) {
    const { viewer, target } = await this.entry(request, params, true);
    return this.engagement.setLike(viewer.id, target, true);
  }

  @Delete('entries/:kind/:id/like')
  @privateFeed()
  async unlike(@Req() request: NodeRequest, @Param() params: EntryParams) {
    const { viewer, target } = await this.entry(request, params, true);
    return this.engagement.setLike(viewer.id, target, false);
  }

  @Get('entries/:kind/:id/comments')
  @privateFeed()
  async comments(@Req() request: NodeRequest, @Param() params: EntryParams, @Query() query: unknown) {
    const { viewer, target } = await this.entry(request, params);
    const input = commentPageInput(query, viewer.id, target);
    const items: NonNullable<ReturnType<typeof visibleComment>>[] = [];
    let after = input.after;
    for (;;) {
      const page = await this.engagement.comments(viewer.id, target, { ...input, after, limit: input.limit - items.length });
      const authors = await this.identity.publicOrganizers(commentAuthorIds(page.items));
      items.push(...page.items.flatMap((row) => {
        const item = visibleComment(row, authors);
        return item ? [item] : [];
      }));
      if (!page.next_cursor || items.length === input.limit) {
        await this.requireEntry(target, viewer.id);
        await this.confirmViewer(viewer);
        if (await this.entryReports.hidden(target)) {
          throw new BffProblem('NOT_FOUND');
        }
        return { items, next_cursor: page.next_cursor };
      }
      after = commentPageInput({ cursor: page.next_cursor }, viewer.id, target).after;
    }
  }

  private async comment(row: FeedCommentRow) {
    const authors = await this.identity.publicOrganizers(commentAuthorIds([row]));
    const result = visibleComment(row, authors);
    if (!result) {
      throw new BffProblem('NOT_FOUND');
    }
    return result;
  }

  @Post('entries/:kind/:id/comments')
  @privateFeed()
  async createComment(@Req() request: NodeRequest, @Param() params: EntryParams, @Body() body: unknown) {
    const { viewer, target } = await this.entry(request, params, true);
    const row = await this.engagement.createComment(viewer.id, target, feedCommentInput(body), commandKey(request));
    return this.comment(row);
  }

  @Patch('entries/:kind/:id/comments/:commentId')
  @privateFeed()
  async updateComment(@Req() request: NodeRequest, @Param() params: CommentParams, @Body() body: unknown) {
    const { viewer, target } = await this.entry(request, params, true);
    const row = await this.engagement.updateComment(viewer.id, target, travelUuid(params.commentId), editFeedCommentInput(body));
    return this.comment(row);
  }

  @Delete('entries/:kind/:id/comments/:commentId')
  @HttpCode(204)
  @privateFeed()
  async removeComment(@Req() request: NodeRequest, @Param() params: CommentParams) {
    const { viewer, target } = await this.entry(request, params, true);
    await this.engagement.removeComment(viewer.id, target, travelUuid(params.commentId));
  }

  @Put('entries/:kind/:id/comments/:commentId/like')
  @privateFeed()
  async likeComment(@Req() request: NodeRequest, @Param() params: CommentParams) {
    const { viewer, target } = await this.entry(request, params, true);
    return this.engagement.setCommentLike(viewer.id, target, travelUuid(params.commentId), true);
  }

  @Delete('entries/:kind/:id/comments/:commentId/like')
  @privateFeed()
  async unlikeComment(@Req() request: NodeRequest, @Param() params: CommentParams) {
    const { viewer, target } = await this.entry(request, params, true);
    return this.engagement.setCommentLike(viewer.id, target, travelUuid(params.commentId), false);
  }

  @Post('entries/:kind/:id/reports')
  @HttpCode(204)
  @privateFeed()
  async report(@Req() request: NodeRequest, @Param() params: EntryParams, @Body() body: unknown) {
    const { viewer, target } = await this.entry(request, params, true);
    await this.entryReports.report(viewer.id, target, reportFeedInput(body), async (connection) => {
      const snapshot = await this.reportSnapshot(viewer.id, target, connection);
      await this.confirmViewer(viewer);
      return snapshot;
    });
  }

  private async reportSnapshot(viewerId: string, target: FeedEntry, connection: PoolClient) {
    if (target.kind === 'post') {
      const post = await this.content.reportPost(target.id, viewerId, connection);
      await this.identity.getPublicProfile(post.author_id);
      return postReportSnapshot(post.text, post.has_photos);
    }
    if (target.kind === 'progress') {
      const entry = await this.progress.readableEntry(target.id, viewerId, connection);
      if (!entry) {
        throw new BffProblem('NOT_FOUND');
      }
      return progressReportSnapshot(entry.progress);
    }
    const [trip] = await this.catalog.listFeedTrips({ owners: null, includeIds: [target.id], limit: 1 });
    if (!trip) {
      throw new BffProblem('NOT_FOUND');
    }
    const { description, title } = trip.candidate.snapshot;
    return tripReportSnapshot(description, title);
  }

  @Post('entries/:kind/:id/comments/:commentId/reports')
  @HttpCode(204)
  @privateFeed()
  async reportComment(@Req() request: NodeRequest, @Param() params: CommentParams, @Body() body: unknown) {
    const { viewer, target } = await this.entry(request, params, true);
    requireJson(request);
    const reason = feedText(fields(body, ['reason']).reason, 500, false);
    await this.commentReports.report(viewer.id, target, travelUuid(params.commentId), reason, async (authorId, entryAuthorId, connection) => {
      await this.identity.getPublicProfile(authorId);
      if (entryAuthorId && entryAuthorId !== authorId) {
        await this.identity.getPublicProfile(entryAuthorId);
      }
      await this.confirmViewer(viewer);
      if (target.kind === 'trip' && !await this.catalog.canAccessFeedTrip(target.id)) {
        throw new BffProblem('NOT_FOUND');
      }
      if (target.kind === 'progress' && !await this.progress.canRead(target.id, viewer.id, connection)) {
        throw new BffProblem('NOT_FOUND');
      }
    });
  }
}
