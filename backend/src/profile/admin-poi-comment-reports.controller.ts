import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { PoiService } from '../geo/pois/poi.service.js';
import type { PoiPublicDiscussionSource } from '../geo/pois/poi.service.js';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import {
  mutationSession,
  requireSession,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { PoiCommentReports } from '../social/poi-comment-reports.js';
import type { PoiCommentReportRow } from '../social/poi-comment-reports.js';
import { travelUuid } from '../travel/travel-input.js';
import {
  commentReportDecisionInput,
  commentReportListInput,
  privateReports,
} from './admin-feed-comment-reports.controller.js';

function summary(report: PoiCommentReportRow, source: PoiPublicDiscussionSource | undefined, authorName: string | null) {
  return {
    id: report.id,
    entry_kind: 'poi' as const,
    entry_id: report.poi_id,
    comment_id: report.comment_id,
    author_name: authorName,
    entry_title: source?.name ?? null,
    reported_at: report.reported_at,
    comment_state: source ? report.comment_state : 'unavailable' as const,
    decision: report.decision,
  };
}

function activeSource(report: PoiCommentReportRow, source: PoiPublicDiscussionSource | undefined) {
  return source?.positionRevisionId === report.position_revision_id ? source : undefined;
}

@Controller('admin/poi-comment-reports')
export class AdminPoiCommentReportsController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(PoiCommentReports) private readonly reports: PoiCommentReports,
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

  private async readSources(rows: PoiCommentReportRow[]) {
    const ids = [...new Set(rows.map(report => report.poi_id))];
    const sources = await Promise.all(ids.map(id => this.pois.withPublicDiscussionContext(id, async source => [id, source] as const)));
    return new Map(sources);
  }

  private async detailView(report: Awaited<ReturnType<PoiCommentReports['detail']>>, source: PoiPublicDiscussionSource | undefined) {
    const authors = await this.identity.publicOrganizers([report.author_id]);
    return {
      ...summary(report, source, authors.get(report.author_id)?.display_name ?? null),
      reason: report.reason,
      comment_text: report.comment_text,
      entry_context: source?.description ?? null,
    };
  }

  @Get()
  @privateReports()
  async list(@Req() request: NodeRequest, @Query() query: unknown) {
    const actor = await this.owner(requireSession(request));
    const { resolved, search, limit, encode, after: cursor } = commentReportListInput(query, actor.id, 'poi-comment-reports');
    const counts = await this.reports.counts();
    const batchSize = search ? Math.max(50, limit + 1) : limit + 1;
    const matches: ReturnType<typeof summary>[] = [];
    let after = cursor;
    do {
      const rows = await this.reports.list(resolved, after, batchSize);
      const [sources, authors] = await Promise.all([
        this.readSources(rows),
        this.identity.publicOrganizers([...new Set(rows.map(row => row.author_id))]),
      ]);
      for (const row of rows) {
        const item = summary(row, activeSource(row, sources.get(row.poi_id)), authors.get(row.author_id)?.display_name ?? null);
        if (!search || [item.author_name, item.entry_title].some(field => field?.toLocaleLowerCase('ru').includes(search))) {
          matches.push(item);
        }
      }
      after = rows.length === batchSize ? rows.at(-1)! : null;
    } while (after && matches.length <= limit);
    await actor.confirm();
    const items = matches.slice(0, limit);
    return { items, next_cursor: matches.length > limit ? encode(items.at(-1)!) : null, counts };
  }

  @Get(':reportId')
  @privateReports()
  async detail(@Req() request: NodeRequest, @Param('reportId') id: string) {
    const actor = await this.owner(requireSession(request));
    const report = await this.reports.detail(travelUuid(id));
    return this.pois.withPublicDiscussionContext(report.poi_id, async (source) => {
      const view = await this.detailView(report, activeSource(report, source));
      await actor.confirm();
      return view;
    });
  }

  @Post(':reportId/decision')
  @HttpCode(200)
  @privateReports()
  async resolve(@Req() request: NodeRequest, @Param('reportId') id: string, @Body() body: unknown) {
    const actor = await this.owner(mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    const input = commentReportDecisionInput(body);
    const report = await this.reports.detail(travelUuid(id));
    return this.pois.withPublicDiscussionContext(report.poi_id, async (published) => {
      const source = activeSource(report, published);
      const decided = await this.reports.resolve(report.id, report.comment_id, Boolean(source), input, actor.id, actor.confirm);
      const view = await this.detailView(decided, source);
      await actor.confirm();
      return view;
    });
  }
}
