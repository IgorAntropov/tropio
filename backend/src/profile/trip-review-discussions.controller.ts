import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import {
  readToken,
  sessionCookie,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import type { PublicOrganizer } from '../identity/identity.service.js';
import { CatalogService } from '../publication/catalog.service.js';
import { feedText } from '../social/feed-content-input.js';
import { TripReviewDiscussions } from '../social/trip-review-discussions.js';
import type { TripReviewReplyRow } from '../social/trip-review-discussions.js';
import { TripReviewReports } from '../social/trip-review-reports.js';
import { travelActor } from '../travel/travel-command-context.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';
import { tripReviewPageInput } from './trip-reviews.controller.js';

function replyWithAuthor({ id, role, text, created_at }: TripReviewReplyRow, { id: authorId, display_name, avatar }: PublicOrganizer) {
  return {
    id,
    role,
    text,
    created_at,
    author: { id: authorId, display_name, ...(avatar ? { avatar } : {}) },
  };
}

@Controller()
export class TripReviewDiscussionsController {
  constructor(
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(TripReviewDiscussions) private readonly discussions: TripReviewDiscussions,
    @Inject(TripReviewReports) private readonly reports: TripReviewReports,
  ) {}

  private async confirmVisible(visible: () => Promise<boolean>) {
    if (!await visible()) {
      throw new BffProblem('NOT_FOUND');
    }
  }

  private async confirmAccess(visible: () => Promise<boolean>, confirmSession: () => Promise<void>, ...authorIds: string[]) {
    const ids = [...new Set(authorIds)];
    await this.confirmVisible(visible);
    if ((await this.identity.publicOrganizers(ids)).size !== ids.length) {
      throw new BffProblem('NOT_FOUND');
    }
    await confirmSession();
  }

  @Get('catalog/trips/:tripId/reviews/:reviewId/replies')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async list(@Param('tripId') rawTripId: string, @Param('reviewId') rawReviewId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    const tripId = travelUuid(rawTripId);
    const reviewId = travelUuid(rawReviewId);
    const token = readToken(request, sessionCookie);
    const viewer_id = await this.identity.optionalViewer(token);
    return this.catalog.withTripReviewContext(tripId, async (visible, organizerId) => {
      if (!organizerId) {
        throw new BffProblem('NOT_FOUND');
      }
      const { limit, after, encode } = tripReviewPageInput(query, ['trip-review-replies', tripId, reviewId, viewer_id]);
      const { authorId, replies } = await this.discussions.list(tripId, reviewId, after, limit + 1);
      const page = replies.slice(0, limit);
      const authors = await this.identity.publicOrganizers([...new Set([authorId, ...page.map(reply => reply.author_id)])]);
      if (!authors.has(authorId)) {
        throw new BffProblem('NOT_FOUND');
      }
      await this.confirmVisible(visible);
      if (viewer_id && await this.identity.optionalViewer(token) !== viewer_id) {
        throw new BffProblem('SESSION_REQUIRED');
      }
      const current = await this.discussions.view(tripId, reviewId, page.map(reply => reply.id), viewer_id, organizerId);
      return {
        items: page.flatMap((reply) => {
          const author = authors.get(reply.author_id);
          return author && current.visible.has(reply.id) ? [replyWithAuthor(reply, author)] : [];
        }),
        next_cursor: replies.length > limit ? encode(page.at(-1)!) : null,
        viewer_id,
        reply_count: current.summary.reply_count,
        can_reply: current.summary.can_reply,
        visibility_revision: current.visibilityRevision,
        text_visible: current.summary.text_visible,
      };
    });
  }

  @Post('trips/:tripId/reviews/:reviewId/replies')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async reply(@Param('tripId') rawTripId: string, @Param('reviewId') rawReviewId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    const tripId = travelUuid(rawTripId);
    const reviewId = travelUuid(rawReviewId);
    requireJson(request);
    const { text, client_request_id } = fields(body, ['text', 'client_request_id']);
    const input = { text: feedText(text, 500, false), clientRequestId: travelUuid(client_request_id) };
    return this.catalog.withTripReviewContext(tripId, async (visible, organizerId) => {
      if (!organizerId) {
        throw new BffProblem('NOT_FOUND');
      }
      const reply = await this.discussions.reply(tripId, reviewId, { userId: actor.userId, organizerId }, input,
        authorId => this.confirmAccess(visible, actor.confirmSession, authorId));
      const author = (await this.identity.publicOrganizers([reply.author_id])).get(reply.author_id);
      await this.confirmVisible(visible);
      await actor.confirmSession();
      const current = await this.discussions.view(tripId, reviewId, [reply.id], actor.userId, organizerId);
      if (!author || !current.visible.has(reply.id)) {
        throw new BffProblem('NOT_FOUND');
      }
      return replyWithAuthor(reply, author);
    });
  }

  @Put('trips/:tripId/reviews/:reviewId/useful')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async useful(@Param('tripId') rawTripId: string, @Param('reviewId') rawReviewId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    const tripId = travelUuid(rawTripId);
    const reviewId = travelUuid(rawReviewId);
    requireJson(request);
    const { useful } = fields(body, ['useful']);
    if (typeof useful !== 'boolean') {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.catalog.withTripReviewContext(tripId, (visible) => {
      return this.discussions.setUseful(tripId, reviewId, actor.userId, useful,
        authorId => this.confirmAccess(visible, actor.confirmSession, authorId));
    });
  }

  @Post('trips/:tripId/reviews/:reviewId/replies/:replyId/reports')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async reportReply(@Param('tripId') rawTripId: string, @Param('reviewId') rawReviewId: string, @Param('replyId') rawReplyId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    const tripId = travelUuid(rawTripId);
    const reviewId = travelUuid(rawReviewId);
    const replyId = travelUuid(rawReplyId);
    requireJson(request);
    const { reason } = fields(body, ['reason']);
    await this.catalog.withTripReviewContext(tripId, async (visible) => {
      await this.reports.reportReply(actor.userId, tripId, reviewId, replyId, feedText(reason, 500, false),
        (authorId, reviewAuthorId) => this.confirmAccess(visible, actor.confirmSession, authorId, reviewAuthorId));
    });
  }
}
