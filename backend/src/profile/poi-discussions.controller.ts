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
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { PoiService } from '../geo/pois/poi.service.js';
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
import { feedText } from '../social/feed-content-input.js';
import { PoiCommentReports } from '../social/poi-comment-reports.js';
import type { PoiActivityDiscussionScope } from '../social/poi-discussion-activity.js';
import { PoiDiscussions } from '../social/poi-discussions.js';
import type {
  PoiCommentRow,
  PoiDiscussionScope,
} from '../social/poi-discussions.js';
import { travelActor } from '../travel/travel-command-context.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';
import { tripReviewPageInput } from './trip-reviews.controller.js';

function privateDiscussion() {
  return applyDecorators(Header('Cache-Control', 'private, no-store'), Header('Vary', 'Cookie'));
}

function present({ id, text, author_id, created_at, edited_at }: PoiCommentRow, author: PublicOrganizer, viewer: string | null) {
  return {
    id,
    text,
    author,
    created_at,
    edited_at,
    can_edit: viewer === author_id,
    can_report: viewer !== null && viewer !== author_id,
  };
}

function positionInput(query: unknown) {
  return travelUuid(fields(query, ['position_revision_id']).position_revision_id);
}

@Controller('pois/:poiId')
export class PoiDiscussionsController {
  constructor(
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(PoiDiscussions) private readonly discussions: PoiDiscussions,
    @Inject(PoiCommentReports) private readonly reports: PoiCommentReports,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  private inDiscussion<T>(rawId: string, expectedPosition: string | null, operation: (scope: PoiDiscussionScope) => Promise<T>) {
    const poiId = travelUuid(rawId);
    return this.pois.withPublicDiscussionContext(poiId, async (source) => {
      if (!source || (expectedPosition !== null && source.positionRevisionId !== expectedPosition)) {
        throw new BffProblem('NOT_FOUND');
      }
      return operation({ poiId, positionRevisionId: source.positionRevisionId });
    });
  }

  private inDiscussionActivity<T>(rawId: string, expectedPosition: string, operation: (scope: PoiActivityDiscussionScope) => Promise<T>) {
    const poiId = travelUuid(rawId);
    return this.pois.withPublicDiscussionActivityContext(poiId, async (source) => {
      if (!source || expectedPosition !== source.positionRevisionId) {
        throw new BffProblem('NOT_FOUND');
      }
      return operation({
        poiId,
        positionRevisionId: source.positionRevisionId,
        recipientId: source.authorId,
        publicEpoch: source.publicEpoch,
      });
    });
  }

  private async author(id: string) {
    const author = (await this.identity.publicOrganizers([id])).get(id);
    if (!author) {
      throw new BffProblem('NOT_FOUND');
    }
    return author;
  }

  private async reader(request: NodeRequest) {
    const token = readToken(request, sessionCookie);
    const viewer = await this.identity.optionalViewer(token);
    return {
      viewer,
      confirm: async () => {
        if (viewer && await this.identity.optionalViewer(token) !== viewer) {
          throw new BffProblem('SESSION_REQUIRED');
        }
      },
    };
  }

  @Get('discussion')
  @privateDiscussion()
  async list(@Param('poiId') rawId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    const { viewer, confirm } = await this.reader(request);
    return this.inDiscussion(rawId, null, async (scope) => {
      const page = tripReviewPageInput(query, ['poi-comments', scope.poiId, scope.positionRevisionId, viewer]);
      const result = await this.discussions.list(scope, viewer, page.after, page.limit + 1, ids => this.identity.publicOrganizers(ids));
      const rows = result.rows.slice(0, page.limit);
      await confirm();
      return {
        items: rows.map(row => present(row, result.authors.get(row.author_id)!, viewer)),
        next_cursor: result.rows.length > page.limit ? page.encode(rows.at(-1)!) : null,
        metrics: result.metrics,
        position_revision_id: scope.positionRevisionId,
      };
    });
  }

  @Get('comments/:commentId')
  @privateDiscussion()
  async detail(@Param('poiId') rawId: string, @Param('commentId') rawCommentId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    const { viewer, confirm } = await this.reader(request);
    const commentId = travelUuid(rawCommentId);
    const { position_revision_id: position } = fields(query, ['position_revision_id']);
    return this.inDiscussion(rawId, position === undefined ? null : travelUuid(position), async (scope) => {
      const row = await this.discussions.comment(scope, commentId);
      const author = await this.author(row.author_id);
      await confirm();
      const current = await this.discussions.comment(scope, commentId);
      return present(current, author, viewer);
    });
  }

  private async setReaction(rawId: string, query: unknown, request: NodeRequest, liked: boolean) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    return this.inDiscussionActivity(rawId, positionInput(query), async (scope) => {
      const result = await this.discussions.like(scope, actor.userId, liked, actor.confirmSession, ids => this.identity.publicOrganizers(ids));
      await actor.confirmSession();
      return result;
    });
  }

  @Put('like')
  @privateDiscussion()
  like(@Param('poiId') rawId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    return this.setReaction(rawId, query, request, true);
  }

  @Delete('like')
  @privateDiscussion()
  unlike(@Param('poiId') rawId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    return this.setReaction(rawId, query, request, false);
  }

  @Post('comments')
  @privateDiscussion()
  async create(@Param('poiId') rawId: string, @Query() query: unknown, @Body() body: unknown, @Req() request: NodeRequest) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    requireJson(request);
    const key = travelUuid(request.headers['idempotency-key']);
    const text = feedText(fields(body, ['text']).text, 500, false);
    return this.inDiscussionActivity(rawId, positionInput(query), async (scope) => {
      const author = await this.author(actor.userId);
      const row = await this.discussions.create(scope, actor.userId, key, text, actor.confirmSession);
      await actor.confirmSession();
      return present(row, author, actor.userId);
    });
  }

  @Patch('comments/:commentId')
  @privateDiscussion()
  async update(@Param('poiId') rawId: string, @Param('commentId') rawCommentId: string, @Query() query: unknown, @Body() body: unknown, @Req() request: NodeRequest) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    requireJson(request);
    const commentId = travelUuid(rawCommentId);
    const text = feedText(fields(body, ['text']).text, 500, false);
    return this.inDiscussion(rawId, positionInput(query), async (scope) => {
      const author = await this.author(actor.userId);
      const row = await this.discussions.update(scope, actor.userId, commentId, text, actor.confirmSession);
      await actor.confirmSession();
      return present(row, author, actor.userId);
    });
  }

  @Delete('comments/:commentId')
  @HttpCode(204)
  @privateDiscussion()
  async remove(@Param('poiId') rawId: string, @Param('commentId') rawCommentId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    const commentId = travelUuid(rawCommentId);
    return this.inDiscussion(rawId, positionInput(query), scope => this.discussions.remove(scope, actor.userId, commentId, actor.confirmSession));
  }

  @Post('comments/:commentId/reports')
  @privateDiscussion()
  async report(@Param('poiId') rawId: string, @Param('commentId') rawCommentId: string, @Query() query: unknown, @Body() body: unknown, @Req() request: NodeRequest) {
    const actor = await travelActor(request, this.identity, this.settings.browserOrigin);
    requireJson(request);
    const commentId = travelUuid(rawCommentId);
    const key = travelUuid(request.headers['idempotency-key']);
    const reason = feedText(fields(body, ['reason']).reason, 500, false);
    return this.inDiscussion(rawId, positionInput(query), async (scope) => {
      const result = await this.reports.report(scope, actor.userId, commentId, key, reason, async (authorId) => {
        await this.author(authorId);
        await actor.confirmSession();
      });
      await actor.confirmSession();
      return result;
    });
  }
}
