import {
  applyDecorators,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import {
  mutationSession,
  requireSession,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { CatalogService } from '../publication/catalog.service.js';
import { FeedProgress } from '../publication/feed-progress.js';
import { FeedCommentReports } from '../social/feed-comment-reports.js';
import type {
  FeedCommentReportPosition,
  FeedCommentReportSummary,
} from '../social/feed-comment-reports.js';
import {
  feedFingerprint,
  feedText,
} from '../social/feed-content-input.js';
import { FeedContent } from '../social/feed-content.js';
import { FeedEntryReports } from '../social/feed-entry-reports.js';
import type { FeedEntry } from '../social/feed-queries.js';
import {
  date,
  fields,
  travelUuid,
} from '../travel/travel-input.js';

const reportTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}Z$/;
const searchBatchSize = 50;

export function privateReports() {
  return applyDecorators(
    Header('Cache-Control', 'private, no-store'), Header('Vary', 'Cookie'), Header('Referrer-Policy', 'no-referrer'),
  );
}

export function commentReportDecisionInput(body: unknown) {
  const { action, basis } = fields(body, ['action', 'basis']);
  if (action !== 'hide' && action !== 'reject' && action !== 'close') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { action, basis: feedText(basis, 500, false) } as const;
}

export function commentReportListInput(query: unknown, ownerId: string, context = 'feed-comment-reports') {
  const { status = 'pending', q = '', limit = '25', cursor } = fields(query, ['status', 'q', 'limit', 'cursor']);
  if ((status !== 'pending' && status !== 'resolved') || typeof limit !== 'string' || !/^(?:[1-9]|[1-4]\d|50)$/.test(limit)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const search = feedText(q, 120, true).toLocaleLowerCase('ru');
  const scope = feedFingerprint([context, ownerId, status, search]);
  const encode = ({ id, reported_at }: FeedCommentReportPosition) =>
    Buffer.from([scope, id, reported_at].join('|')).toString('base64url');
  let after: FeedCommentReportPosition | null = null;
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(cursor)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const [, id, reported_at] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    if (!reported_at || !reportTime.test(reported_at)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    date(reported_at.slice(0, 10));
    after = { id: travelUuid(id), reported_at };
    if (encode(after) !== cursor) {
      throw new BffProblem('INVALID_REQUEST');
    }
  }
  return {
    resolved: status === 'resolved',
    search,
    limit: Number(limit),
    after,
    encode,
  };
}

type Context = { title: string; text: string | null };
type Presentation = { authorName: string | null; context: Context | undefined; entryHidden: boolean };

function present(row: FeedCommentReportSummary, details: Presentation) {
  return {
    id: row.id,
    entry_kind: row.entry_kind,
    entry_id: row.entry_id,
    comment_id: row.comment_id,
    author_name: details.authorName,
    entry_title: details.context?.title ?? null,
    reported_at: row.reported_at,
    comment_state: details.entryHidden ? 'unavailable' as const : row.comment_state,
    decision: row.decision,
  };
}

function targetIds(rows: FeedCommentReportSummary[], kind: FeedEntry['kind']) {
  return [...new Set(rows.filter(row => row.entry_kind === kind).map(row => row.entry_id))];
}

@Controller('admin/feed-comment-reports')
export class AdminFeedCommentReportsController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(FeedContent) private readonly content: FeedContent,
    @Inject(FeedProgress) private readonly progress: FeedProgress,
    @Inject(FeedCommentReports) private readonly reports: FeedCommentReports,
    @Inject(FeedEntryReports) private readonly entries: FeedEntryReports,
  ) {}

  private async owner(token: string) {
    const id = await this.identity.requireOwner(token);
    return {
      id,
      confirm: async () => {
        if (await this.identity.requireOwner(token) !== id) {
          throw new BffProblem('SESSION_REQUIRED');
        }
      },
    };
  }

  private async presentation(owner: string, rows: FeedCommentReportSummary[]) {
    const active = rows.filter(row => !row.entry_hidden);
    const tripIds = targetIds(active, 'trip');
    const postIds = targetIds(active, 'post');
    const progressIds = targetIds(active, 'progress');
    const [trips, posts] = await Promise.all([
      tripIds.length ? this.catalog.listFeedTrips({ owners: null, includeIds: tripIds, limit: tripIds.length }) : [],
      postIds.length ? this.content.posts(owner, { audience: 'profile', includeIds: postIds, limit: postIds.length }) : [],
    ]);
    const profiles = await this.identity.publicOrganizers([...new Set([
      ...rows.map(row => row.author_id),
      ...trips.map(({ candidate }) => candidate.ownerId),
      ...posts.map(post => post.author_id),
    ])]);
    const [confirmedTrips, currentPosts, progress] = await Promise.all([
      this.catalog.confirmFeedTrips(trips.map(trip => trip.candidate)),
      posts.length ? this.content.posts(owner, { audience: 'profile', includeIds: posts.map(post => post.id), limit: posts.length }) : [],
      progressIds.length
        ? this.progress.list(owner, {
            owners: null,
            scope: 'profile',
            includeIds: progressIds,
            limit: progressIds.length,
          })
        : [],
    ]);
    const visible = new Set((await this.entries.visible(active.map(row => ({ kind: row.entry_kind, id: row.entry_id }))))
      .map(({ kind, id }) => `${kind}:${id}`));
    const contexts = new Map<string, Context>([
      ...trips.filter(({ candidate }) => confirmedTrips.has(candidate.entry_id) && profiles.has(candidate.ownerId))
        .map(({ candidate }) => [`trip:${candidate.entry_id}`, { title: candidate.snapshot.title, text: candidate.snapshot.description }] as const),
      ...currentPosts.filter(post => profiles.has(post.author_id)).map(post => [`post:${post.id}`, {
        title: Array.from(post.text.split(/\r?\n/, 1)[0]!.trim()).slice(0, 120).join('') || 'Запись в ленте',
        text: post.text || null,
      }] as const),
      ...progress.map(entry => [`progress:${entry.id}`, { title: 'Достижение', text: entry.organizer.display_name }] as const),
    ]);
    return rows.map((row) => {
      const target = `${row.entry_kind}:${row.entry_id}`;
      const entryHidden = !visible.has(target);
      return {
        authorName: profiles.get(row.author_id)?.display_name ?? null,
        context: entryHidden ? undefined : contexts.get(target),
        entryHidden,
      };
    });
  }

  private async detailView(owner: string, report: Awaited<ReturnType<FeedCommentReports['detail']>>) {
    const [details] = await this.presentation(owner, [report]);
    return {
      ...present(report, details!),
      reason: report.reason,
      comment_text: report.comment_text,
      entry_context: details?.context?.text ?? null,
    };
  }

  @Get()
  @privateReports()
  async list(@Req() request: NodeRequest, @Query() query: unknown) {
    const actor = await this.owner(requireSession(request));
    const { resolved, search, limit, encode, after: cursor } = commentReportListInput(query, actor.id);
    const counts = await this.reports.counts();
    const batchSize = search ? Math.max(searchBatchSize, limit + 1) : limit + 1;
    const items: ReturnType<typeof present>[] = [];
    let after = cursor;
    do {
      const batch = await this.reports.list(resolved, after, batchSize);
      const details = await this.presentation(actor.id, batch);
      for (const [index, row] of batch.entries()) {
        const item = present(row, details[index]!);
        if (!search || [item.author_name, item.entry_title].some(field => field?.toLocaleLowerCase('ru').includes(search))) {
          items.push(item);
        }
      }
      after = batch.length === batchSize ? batch.at(-1)! : null;
    } while (after && items.length <= limit);
    await actor.confirm();
    const page = items.slice(0, limit);
    return { items: page, next_cursor: items.length > limit ? encode(page.at(-1)!) : null, counts };
  }

  @Get(':reportId')
  @privateReports()
  async detail(@Req() request: NodeRequest, @Param('reportId') id: string) {
    const actor = await this.owner(requireSession(request));
    const view = await this.detailView(actor.id, await this.reports.detail(travelUuid(id)));
    await actor.confirm();
    return view;
  }

  @Post(':reportId/decision')
  @HttpCode(200)
  @privateReports()
  async resolve(@Req() request: NodeRequest, @Param('reportId') id: string, @Body() body: unknown) {
    const actor = await this.owner(mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    const report = await this.reports.resolve(travelUuid(id), commentReportDecisionInput(body), actor.id, actor.confirm);
    const view = await this.detailView(actor.id, report);
    await actor.confirm();
    return view;
  }
}
