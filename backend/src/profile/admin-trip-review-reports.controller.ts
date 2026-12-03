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
import { TripReviewReports } from '../social/trip-review-reports.js';
import type {
  TripReviewReport,
  TripReviewReportDecisionInput,
  TripReviewReportSummary,
} from '../social/trip-review-reports.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';
import {
  feedReportDecisionInput,
  feedReportListInput,
  feedReportOwner,
  privateFeedReports,
} from './feed-report-http.js';

function decisionInput(body: unknown): TripReviewReportDecisionInput {
  const { action, basis, review_version } = fields(body, ['action', 'basis', 'review_version']);
  const decision = feedReportDecisionInput({ action, basis });
  if (typeof review_version === 'string' && /^[a-f0-9]{64}$/.test(review_version)) {
    return { ...decision, review_version };
  }
  if (decision.action === 'hide' || review_version !== undefined) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return decision;
}

function present(row: TripReviewReportSummary, tripTitle?: string, authorName?: string) {
  const available = !!tripTitle && !!authorName;
  return {
    id: row.id,
    trip_id: row.trip_id,
    review_id: row.review_id,
    reply_id: row.reply_id,
    author_name: available ? authorName : null,
    trip_title: available ? tripTitle : null,
    reported_at: row.reported_at,
    review_state: available ? row.review_state : 'unavailable' as const,
    decision: row.decision,
  };
}

@Controller('admin/trip-review-reports')
export class AdminTripReviewReportsController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(TripReviewReports) private readonly reports: TripReviewReports,
  ) {}

  private async presentation(rows: TripReviewReportSummary[]) {
    const tripIds = [...new Set(rows.map(row => row.trip_id))];
    const authorIds = [...new Set(rows.flatMap(row => [row.author_id, row.review_author_id]))];
    const [trips, authors] = await Promise.all([
      Promise.all(tripIds.map(async id => [id, await this.catalog.tripReviewTitle(id)] as const)),
      this.identity.publicOrganizers(authorIds),
    ]);
    const titles = new Map(trips);
    return (row: TripReviewReportSummary) => present(
      row, titles.get(row.trip_id)?.title, authors.has(row.review_author_id) ? authors.get(row.author_id)?.display_name : undefined,
    );
  }

  private async detailView(report: TripReviewReport, confirmOwner: () => Promise<void>) {
    const render = await this.presentation([report]);
    await confirmOwner();
    const current = await this.reports.detail(report.id);
    const item = render(current);
    return {
      ...item,
      reason: current.reason,
      snapshot_text: current.snapshot_text,
      current_text: item.review_state === 'unavailable' ? null : current.current_text,
      review_version: item.review_state === 'unavailable' ? null : current.review_version,
    };
  }

  @Get()
  @privateFeedReports()
  async list(@Req() request: NodeRequest, @Query() query: unknown) {
    const actor = await feedReportOwner(this.identity, requireSession(request));
    const { resolved, search, limit, encode, after: cursor } = feedReportListInput(query, actor.id, 'review');
    const counts = await this.reports.counts();
    const batchSize = search ? Math.max(50, limit + 1) : limit + 1;
    const items: ReturnType<typeof present>[] = [];
    let after = cursor;
    do {
      const batch = await this.reports.list(resolved, after, batchSize);
      const render = await this.presentation(batch);
      for (const row of batch) {
        const item = render(row);
        if (!search || [item.author_name, item.trip_title].some(field => field?.toLocaleLowerCase('ru').includes(search))) {
          items.push(item);
        }
      }
      after = batch.length === batchSize ? batch.at(-1)! : null;
    } while (after && items.length <= limit);
    await actor.confirm();
    return { items: items.slice(0, limit), next_cursor: items.length > limit ? encode(items[limit - 1]!) : null, counts };
  }

  @Get(':id')
  @privateFeedReports()
  async detail(@Param('id') rawId: string, @Req() request: NodeRequest) {
    const actor = await feedReportOwner(this.identity, requireSession(request));
    return this.detailView(await this.reports.detail(travelUuid(rawId)), actor.confirm);
  }

  @Post(':id/decision')
  @HttpCode(200)
  @privateFeedReports()
  async decide(@Param('id') rawId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const actor = await feedReportOwner(this.identity, mutationSession(request, this.settings.browserOrigin));
    const id = travelUuid(rawId);
    requireJson(request);
    const input = decisionInput(body);
    const initial = await this.reports.detail(id);
    const report = initial.decision
      ? initial
      : await this.catalog.withTripReviewContext(initial.trip_id, tripVisible =>
          this.reports.resolve(id, input, actor.id, actor.confirm, async () => {
            if (!await tripVisible()) {
              return false;
            }
            const authors = await this.identity.publicOrganizers([...new Set([initial.author_id, initial.review_author_id])]);
            return authors.has(initial.author_id) && authors.has(initial.review_author_id);
          }));
    return this.detailView(report, actor.confirm);
  }
}
