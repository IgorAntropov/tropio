import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import type {
  FeedCommentReportAction,
  FeedCommentReportDecision,
  FeedCommentReportState,
} from './feed-comment-reports.js';
import {
  feedFingerprint,
  feedText,
} from './feed-content-input.js';
import { timestamp } from './feed-queries.js';
import { SocialDatabase } from './profile-social.js';

export type TripReviewReportSummary = {
  id: string;
  review_id: string;
  trip_id: string;
  author_id: string;
  reported_at: string;
  review_state: FeedCommentReportState;
  decision: FeedCommentReportDecision | null;
};
export type TripReviewReportDecisionInput = {
  action: FeedCommentReportAction;
  basis: string;
  review_version?: string;
};
export type TripReviewReport = TripReviewReportSummary & {
  reason: string;
  snapshot_text: string;
  current_text: string | null;
  review_version: string | null;
};
type TripReviewReportPosition = Pick<TripReviewReportSummary, 'id' | 'reported_at'>;

const summary = `r.id, r.review_id, v.trip_id, v.author_id,
  ${timestamp('r.reported_at')} AS reported_at,
  CASE WHEN v.text_hidden_at IS NOT NULL THEN 'hidden'
       WHEN v.review_text = '' THEN 'unavailable'
       WHEN v.review_text <> r.snapshot_text THEN 'edited'
       ELSE 'visible' END AS review_state,
  CASE WHEN d.report_id IS NOT NULL THEN json_build_object(
    'action', d.action, 'basis', d.basis, 'decided_at', ${timestamp('d.decided_at')}, 'decided_by', d.decided_by
  ) END AS decision`;
const reports = `FROM social.trip_review_reports r
  JOIN social.trip_reviews v ON v.id = r.review_id
  LEFT JOIN social.trip_review_report_decisions d ON d.report_id = r.id`;

async function reportId(client: PoolClient, reviewId: string, reporterId: string) {
  const { rows: [report] } = await client.query<{ id: string }>(
    'SELECT id FROM social.trip_review_reports WHERE review_id = $1 AND reporter_id = $2',
    [reviewId, reporterId],
  );
  return report?.id;
}

async function reportById(client: PoolClient, id: string): Promise<TripReviewReport> {
  const { rows: [row] } = await client.query<Omit<TripReviewReport, 'review_version'> & { updated_at: string }>(
    `SELECT ${summary}, r.reason, r.snapshot_text,
       CASE WHEN v.text_hidden_at IS NULL THEN nullif(v.review_text, '') END AS current_text,
       ${timestamp('v.updated_at')} AS updated_at
     ${reports} WHERE r.id = $1`, [id],
  );
  if (!row) {
    throw new BffProblem('NOT_FOUND');
  }
  const { updated_at, ...report } = row;
  return {
    ...report,
    review_version: row.current_text ? feedFingerprint([row.review_id, updated_at]) : null,
  };
}

@Injectable()
export class TripReviewReports {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  report(reporterId: string, tripId: string, reviewId: string, reason: string, confirmAccess: (authorId: string) => Promise<void>) {
    const reportReason = feedText(reason, 500, false);
    return this.database.transaction(async (client) => {
      const { rows: [review] } = await client.query<{ author_id: string; review_text: string; text_hidden: boolean }>(
        `SELECT author_id, review_text, text_hidden_at IS NOT NULL AS text_hidden
         FROM social.trip_reviews
         WHERE (trip_id,id) = ($1,$2) AND author_id <> $3 FOR SHARE`,
        [tripId, reviewId, reporterId],
      );
      if (!review) {
        throw new BffProblem('NOT_FOUND');
      }
      await confirmAccess(review.author_id);
      const previous = await reportId(client, reviewId, reporterId);
      if (previous) {
        return previous;
      }
      if (review.text_hidden || !review.review_text) {
        throw new BffProblem('NOT_FOUND');
      }
      const { rows: [inserted] } = await client.query<{ id: string }>(
        `INSERT INTO social.trip_review_reports (review_id, reporter_id, snapshot_text, reason)
         VALUES ($1,$2,$3,$4) ON CONFLICT (review_id, reporter_id) DO NOTHING RETURNING id`,
        [reviewId, reporterId, review.review_text, reportReason],
      );
      return inserted?.id ?? (await reportId(client, reviewId, reporterId))!;
    });
  }

  list(resolved: boolean, after: TripReviewReportPosition | null, limit: number) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<TripReviewReportSummary>(
        `SELECT ${summary} ${reports}
         WHERE (d.report_id IS NOT NULL) = $1 AND ($2::timestamptz IS NULL OR (r.reported_at,r.id) < ($2,$3::uuid))
         ORDER BY r.reported_at DESC, r.id DESC LIMIT $4`,
        [resolved, after?.reported_at ?? null, after?.id ?? null, limit],
      );
      return rows;
    });
  }

  counts() {
    return this.database.transaction(async (client) => {
      const { rows: [counts] } = await client.query<{ pending: number; resolved: number }>(
        `SELECT (count(*) FILTER (WHERE d.report_id IS NULL))::int AS pending,
                (count(*) FILTER (WHERE d.report_id IS NOT NULL))::int AS resolved
         FROM social.trip_review_reports r LEFT JOIN social.trip_review_report_decisions d ON d.report_id = r.id`,
      );
      return counts!;
    });
  }

  detail(id: string) {
    return this.database.transaction(client => reportById(client, id));
  }

  resolve(id: string, input: TripReviewReportDecisionInput, ownerId: string, confirmOwner: () => Promise<void>, tripVisible: () => Promise<boolean>) {
    const basis = feedText(input.basis, 500, false);
    return this.database.transaction(async (client) => {
      await client.query(
        'SELECT id FROM social.trip_reviews WHERE id = (SELECT review_id FROM social.trip_review_reports WHERE id = $1) FOR UPDATE',
        [id],
      );
      const report = await reportById(client, id);
      await confirmOwner();
      if (report.decision) {
        return report;
      }
      const available = Boolean(report.review_version) && await tripVisible();
      await confirmOwner();
      if ((input.action === 'close') === available || (input.action === 'hide' && input.review_version !== report.review_version)) {
        throw new BffProblem('TRIP_REVIEW_STATE_CHANGED');
      }
      if (input.action === 'hide') {
        await client.query('UPDATE social.trip_reviews SET text_hidden_at = clock_timestamp() WHERE id = $1', [report.review_id]);
      }
      await client.query(
        'INSERT INTO social.trip_review_report_decisions (report_id, action, basis, decided_by) VALUES ($1,$2,$3,$4)',
        [id, input.action, basis, ownerId],
      );
      return reportById(client, id);
    });
  }
}
