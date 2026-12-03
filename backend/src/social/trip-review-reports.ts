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
  reply_id: string | null;
  trip_id: string;
  author_id: string;
  review_author_id: string;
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
type ReportTarget = { author_id: string; text: string; hidden: boolean };

const summary = `r.id, r.review_id, r.reply_id, v.trip_id, target.author_id, v.author_id AS review_author_id,
  ${timestamp('r.reported_at')} AS reported_at,
  CASE WHEN target.hidden_at IS NOT NULL THEN 'hidden'
       WHEN nullif(target.text, '') IS NULL THEN 'unavailable'
       WHEN target.text <> r.snapshot_text THEN 'edited'
       ELSE 'visible' END AS review_state,
  CASE WHEN d.report_id IS NOT NULL THEN json_build_object(
    'action', d.action, 'basis', d.basis, 'decided_at', ${timestamp('d.decided_at')}, 'decided_by', d.decided_by
  ) END AS decision`;
const reports = `FROM social.trip_review_reports r
  JOIN social.trip_reviews v ON v.id = r.review_id
  LEFT JOIN social.trip_review_replies p ON (p.id,p.review_id) = (r.reply_id,r.review_id)
  CROSS JOIN LATERAL (
    SELECT CASE WHEN r.reply_id IS NULL THEN v.author_id ELSE p.author_id END AS author_id,
           CASE WHEN r.reply_id IS NULL THEN v.review_text ELSE p.reply_text END AS text,
           CASE WHEN r.reply_id IS NULL THEN v.text_hidden_at ELSE p.hidden_at END AS hidden_at,
           CASE WHEN r.reply_id IS NULL THEN v.updated_at ELSE p.created_at END AS version_at
  ) target
  LEFT JOIN social.trip_review_report_decisions d ON d.report_id = r.id`;

async function reportId(client: PoolClient, reviewId: string, replyId: string | null, reporterId: string) {
  const target = replyId ? 'reply_id = $1' : 'review_id = $1 AND reply_id IS NULL';
  const { rows: [report] } = await client.query<{ id: string }>(
    `SELECT id FROM social.trip_review_reports WHERE reporter_id = $2 AND ${target}`,
    [replyId ?? reviewId, reporterId],
  );
  return report?.id;
}

async function reportById(client: PoolClient, id: string): Promise<TripReviewReport> {
  const { rows: [row] } = await client.query<Omit<TripReviewReport, 'review_version'> & { version_at: string }>(
    `SELECT ${summary}, r.reason, r.snapshot_text,
       CASE WHEN target.hidden_at IS NULL THEN nullif(target.text, '') END AS current_text,
       ${timestamp('target.version_at')} AS version_at
     ${reports} WHERE r.id = $1`, [id],
  );
  if (!row) {
    throw new BffProblem('NOT_FOUND');
  }
  const { version_at, ...report } = row;
  return {
    ...report,
    review_version: row.current_text ? feedFingerprint([row.reply_id ?? row.review_id, version_at]) : null,
  };
}

async function lockReportTarget(client: PoolClient, tripId: string, reviewId: string, replyId: string | null) {
  const { rows: [review] } = await client.query<ReportTarget>(
    `SELECT author_id, review_text AS text, text_hidden_at IS NOT NULL AS hidden
     FROM social.trip_reviews WHERE (trip_id,id) = ($1,$2) FOR SHARE`,
    [tripId, reviewId],
  );
  if (!review || !replyId) {
    return review && { ...review, review_author_id: review.author_id };
  }
  const { rows: [reply] } = await client.query<ReportTarget>(
    `SELECT author_id, reply_text AS text, hidden_at IS NOT NULL AS hidden
     FROM social.trip_review_replies WHERE (review_id,id) = ($1,$2) FOR SHARE`,
    [reviewId, replyId],
  );
  return reply && { ...reply, review_author_id: review.author_id };
}

@Injectable()
export class TripReviewReports {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  report(reporterId: string, tripId: string, reviewId: string, reason: string, confirmAccess: (authorId: string) => Promise<void>) {
    return this.reportTarget(reporterId, tripId, reviewId, null, reason, confirmAccess);
  }

  reportReply(reporterId: string, tripId: string, reviewId: string, replyId: string, reason: string,
    confirmAccess: (authorId: string, reviewAuthorId: string) => Promise<void>) {
    return this.reportTarget(reporterId, tripId, reviewId, replyId, reason, confirmAccess);
  }

  private reportTarget(reporterId: string, tripId: string, reviewId: string, replyId: string | null, reason: string,
    confirmAccess: (authorId: string, reviewAuthorId: string) => Promise<void>) {
    const reportReason = feedText(reason, 500, false);
    return this.database.transaction(async (client) => {
      const target = await lockReportTarget(client, tripId, reviewId, replyId);
      if (!target || target.author_id === reporterId) {
        throw new BffProblem('NOT_FOUND');
      }
      await confirmAccess(target.author_id, target.review_author_id);
      const previous = await reportId(client, reviewId, replyId, reporterId);
      if (previous) {
        return previous;
      }
      if (target.hidden || !target.text) {
        throw new BffProblem('NOT_FOUND');
      }
      const conflict = replyId
        ? '(reply_id, reporter_id) WHERE reply_id IS NOT NULL'
        : '(review_id, reporter_id) WHERE reply_id IS NULL';
      const { rows: [inserted] } = await client.query<{ id: string }>(
        `INSERT INTO social.trip_review_reports (review_id, reply_id, reporter_id, snapshot_text, reason)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT ${conflict} DO NOTHING RETURNING id`,
        [reviewId, replyId, reporterId, target.text, reportReason],
      );
      return inserted?.id ?? (await reportId(client, reviewId, replyId, reporterId))!;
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
      const { rows: [target] } = await client.query<{ reply_id: string | null }>(
        `SELECT r.reply_id FROM social.trip_review_reports r
         JOIN social.trip_reviews v ON v.id = r.review_id WHERE r.id = $1 FOR UPDATE OF v`,
        [id],
      );
      if (!target) {
        throw new BffProblem('NOT_FOUND');
      }
      if (target.reply_id) {
        await client.query('SELECT id FROM social.trip_review_replies WHERE id = $1 FOR UPDATE', [target.reply_id]);
      }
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
        if (report.reply_id) {
          await client.query('UPDATE social.trip_review_replies SET hidden_at = clock_timestamp() WHERE id = $1', [report.reply_id]);
        }
        else {
          await client.query('UPDATE social.trip_reviews SET text_hidden_at = clock_timestamp() WHERE id = $1', [report.review_id]);
        }
      }
      await client.query(
        'INSERT INTO social.trip_review_report_decisions (report_id, action, basis, decided_by) VALUES ($1,$2,$3,$4)',
        [id, input.action, basis, ownerId],
      );
      return reportById(client, id);
    });
  }
}
