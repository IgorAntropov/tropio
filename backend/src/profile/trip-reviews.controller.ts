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
import {
  feedFingerprint,
  feedText,
} from '../social/feed-content-input.js';
import { TripReviewDiscussions } from '../social/trip-review-discussions.js';
import { TripReviewReports } from '../social/trip-review-reports.js';
import { TripReviews } from '../social/trip-reviews.js';
import type {
  TripReviewPosition,
  TripReviewRow,
} from '../social/trip-reviews.js';
import { travelActor } from '../travel/travel-command-context.js';
import {
  date,
  fields,
  travelUuid,
} from '../travel/travel-input.js';

const reviewTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}Z$/;

export function tripReviewPageInput(query: unknown, scopeParts: readonly (string | null)[]) {
  const { limit = '25', cursor } = fields(query, ['limit', 'cursor']);
  if (typeof limit !== 'string' || !/^(?:[1-9]|[1-4]\d|50)$/.test(limit)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const scope = feedFingerprint(scopeParts);
  const encode = ({ id, created_at }: TripReviewPosition) => Buffer.from([scope, id, created_at].join('|')).toString('base64url');
  let after: TripReviewPosition | null = null;
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(cursor)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const [, id, created_at] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    if (!created_at || !reviewTime.test(created_at)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    date(created_at.slice(0, 10));
    after = { id: travelUuid(id), created_at };
    if (encode(after) !== cursor) {
      throw new BffProblem('INVALID_REQUEST');
    }
  }
  return { limit: Number(limit), after, encode };
}

function reviewWithAuthor(review: TripReviewRow, { id, display_name, avatar }: PublicOrganizer) {
  return {
    id: review.id,
    stars: review.stars,
    text: review.text,
    text_hidden: review.text_hidden,
    created_at: review.created_at,
    updated_at: review.updated_at,
    author: { id, display_name, ...(avatar ? { avatar } : {}) },
  };
}

function currentReviewText(review: ReturnType<typeof reviewWithAuthor>, current: Awaited<ReturnType<TripReviewDiscussions['summaries']>>) {
  const summary = current.get(review.id);
  if (!summary) {
    return null;
  }
  const { text_hidden, text_visible, reply_count, useful_count, marked_useful, can_reply, can_mark_useful } = summary;
  return {
    ...review,
    text: text_visible ? review.text : '',
    text_hidden,
    discussion: {
      reply_count,
      useful_count,
      marked_useful,
      can_reply,
      can_mark_useful,
    },
  };
}

@Controller()
export class TripReviewsController {
  constructor(
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(TripReviews) private readonly reviews: TripReviews,
    @Inject(TripReviewReports) private readonly reports: TripReviewReports,
    @Inject(TripReviewDiscussions) private readonly discussions: TripReviewDiscussions,
  ) {}

  @Get('catalog/trips/:id/reviews')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async list(@Param('id') rawId: string, @Query() query: unknown, @Req() request: NodeRequest) {
    const tripId = travelUuid(rawId);
    const token = readToken(request, sessionCookie);
    const viewer_id = await this.identity.optionalViewer(token);
    const { data, canReview, organizerId } = await this.catalog.readTripReviews(tripId, viewer_id, async () => {
      const { limit, after, encode } = tripReviewPageInput(query, ['trip-reviews', tripId, viewer_id]);
      const { items, own, rating } = await this.reviews.list(tripId, viewer_id, after, limit + 1);
      const page = items.slice(0, limit);
      const authorIds = page.map(row => row.author_id);
      if (own) {
        authorIds.push(own.author_id);
      }
      const authors = await this.identity.publicOrganizers([...new Set(authorIds)]);
      const ownAuthor = own && authors.get(own.author_id);
      return {
        rating,
        own: own && ownAuthor ? reviewWithAuthor(own, ownAuthor) : null,
        items: page.flatMap((review) => {
          const author = authors.get(review.author_id);
          return author ? [reviewWithAuthor(review, author)] : [];
        }),
        next_cursor: items.length > limit ? encode(page.at(-1)!) : null,
      };
    });
    if (viewer_id && await this.identity.optionalViewer(token) !== viewer_id) {
      throw new BffProblem('SESSION_REQUIRED');
    }
    const reviewIds = new Set(data.items.map(review => review.id));
    if (data.own) {
      reviewIds.add(data.own.id);
    }
    const currentReviews = await this.discussions.summaries(tripId, [...reviewIds], viewer_id, organizerId);
    return {
      ...data,
      viewer_id,
      can_review: canReview,
      own: data.own && currentReviewText(data.own, currentReviews),
      items: data.items.flatMap((review) => {
        const current = currentReviewText(review, currentReviews);
        return current ? [current] : [];
      }),
    };
  }

  @Put('trips/:id/review')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async save(@Param('id') rawId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const editor = await travelActor(request, this.identity, this.settings.browserOrigin);
    const tripId = travelUuid(rawId);
    requireJson(request);
    const { stars, text } = fields(body, ['stars', 'text']);
    if (typeof stars !== 'number' || typeof text !== 'string') {
      throw new BffProblem('INVALID_REQUEST');
    }
    const { review, rating } = await this.catalog.submitTripReview(tripId, editor,
      confirmWrite => this.reviews.save(tripId, editor.userId, { stars, text }, { confirmWrite }));
    const { data: { author }, organizerId } = await this.catalog.readTripReviews(tripId, null, async () => ({
      author: (await this.identity.publicOrganizers([editor.userId])).get(editor.userId),
    }));
    await editor.confirmSession();
    if (!author) {
      throw new BffProblem('NOT_FOUND');
    }
    const currentReviews = await this.discussions.summaries(tripId, [review.id], editor.userId, organizerId);
    const current = currentReviewText(reviewWithAuthor(review, author), currentReviews);
    if (!current) {
      throw new BffProblem('NOT_FOUND');
    }
    return { review: current, rating };
  }

  @Post('trips/:id/reviews/:reviewId/reports')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async report(@Param('id') rawId: string, @Param('reviewId') rawReviewId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const reporter = await travelActor(request, this.identity, this.settings.browserOrigin);
    const tripId = travelUuid(rawId);
    const reviewId = travelUuid(rawReviewId);
    requireJson(request);
    const { reason } = fields(body, ['reason']);
    await this.catalog.withTripReviewContext(tripId, async (tripVisible) => {
      await this.reports.report(reporter.userId, tripId, reviewId, feedText(reason, 500, false), async (authorId) => {
        if (!await tripVisible() || !(await this.identity.publicOrganizers([authorId])).has(authorId)) {
          throw new BffProblem('NOT_FOUND');
        }
        await reporter.confirmSession();
      });
    });
  }
}
