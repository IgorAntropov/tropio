import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import type {
  FeedCommentReportAction,
  FeedCommentReportPosition,
} from './feed-comment-reports.js';
import { feedFingerprint } from './feed-content-input.js';
import { timestamp } from './feed-queries.js';
import type { PoiDiscussionScope } from './poi-discussions.js';
import { SocialDatabase } from './profile-social.js';

export type PoiCommentReportRow = FeedCommentReportPosition & {
  poi_id: string;
  position_revision_id: string;
  comment_id: string;
  author_id: string;
  comment_state: 'visible' | 'edited' | 'unavailable' | 'hidden';
  decision: { action: FeedCommentReportAction; basis: string; decided_at: string; decided_by: string } | null;
};
type ReportDetail = PoiCommentReportRow & { reason: string; comment_text: string };

const columns = `r.id, c.poi_id, c.position_revision_id, r.comment_id, c.author_id,
  ${timestamp('r.reported_at')} AS reported_at,
  CASE WHEN c.deleted_at IS NOT NULL THEN 'unavailable' WHEN c.hidden_at IS NOT NULL THEN 'hidden'
       WHEN c.edited_at > r.reported_at THEN 'edited' ELSE 'visible' END AS comment_state,
  CASE WHEN d.report_id IS NOT NULL THEN json_build_object(
    'action', d.action, 'basis', d.basis, 'decided_at', ${timestamp('d.decided_at')}, 'decided_by', d.decided_by
  ) END AS decision`;
const reports = `FROM social.poi_comment_reports r
  JOIN social.poi_comments c ON c.id = r.comment_id
  LEFT JOIN social.poi_comment_report_decisions d ON d.report_id = r.id`;

async function reportById(client: PoolClient, id: string) {
  const { rows: [report] } = await client.query<ReportDetail>(
    `SELECT ${columns}, r.reason, r.comment_text ${reports} WHERE r.id = $1`, [id],
  );
  if (!report) {
    throw new BffProblem('NOT_FOUND');
  }
  return report;
}

@Injectable()
export class PoiCommentReports {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  report(scope: PoiDiscussionScope, actorId: string, commentId: string, key: string, reason: string,
    confirmAuthor: (authorId: string) => Promise<void>) {
    return this.database.transaction(async (client) => {
      const { rows: [comment] } = await client.query<{ author_id: string; text: string }>(
        `SELECT c.author_id, c.text FROM social.poi_comments c
         WHERE (c.poi_id,c.position_revision_id,c.id) = ($1,$2,$3) AND c.author_id <> $4
           AND c.deleted_at IS NULL AND c.hidden_at IS NULL FOR SHARE`,
        [scope.poiId, scope.positionRevisionId, commentId, actorId],
      );
      if (!comment) {
        throw new BffProblem('NOT_FOUND');
      }
      await confirmAuthor(comment.author_id);
      const fingerprint = feedFingerprint([scope.poiId, scope.positionRevisionId, commentId, reason]);
      const { rows: [inserted] } = await client.query<{ id: string }>(
        `INSERT INTO social.poi_comment_reports (comment_id, reporter_id, comment_text, reason)
         VALUES ($1,$2,$3,$4) ON CONFLICT (comment_id, reporter_id) DO NOTHING RETURNING id`,
        [commentId, actorId, comment.text, reason],
      );
      const { id } = inserted ?? (await client.query<{ id: string }>(
        'SELECT id FROM social.poi_comment_reports WHERE comment_id = $1 AND reporter_id = $2', [commentId, actorId],
      )).rows[0]!;
      const { rowCount } = await client.query(
        `INSERT INTO social.poi_comment_report_commands (reporter_id, idempotency_key, report_id, request_fingerprint)
         VALUES ($1,$2,$3,$4) ON CONFLICT (reporter_id,idempotency_key) DO NOTHING`,
        [actorId, key, id, fingerprint],
      );
      if (!rowCount) {
        const { rows: [prior] } = await client.query<{ request_fingerprint: string }>(
          'SELECT request_fingerprint FROM social.poi_comment_report_commands WHERE reporter_id = $1 AND idempotency_key = $2',
          [actorId, key],
        );
        if (prior?.request_fingerprint !== fingerprint) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
      }
      return { report_id: id };
    });
  }

  list(resolved: boolean, after: FeedCommentReportPosition | null, limit: number) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<PoiCommentReportRow>(
        `SELECT ${columns} ${reports}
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
         FROM social.poi_comment_reports r LEFT JOIN social.poi_comment_report_decisions d ON d.report_id = r.id`,
      );
      return counts!;
    });
  }

  detail(id: string) {
    return this.database.transaction(client => reportById(client, id));
  }

  resolve(id: string, commentId: string, targetVisible: boolean, input: { action: FeedCommentReportAction; basis: string },
    ownerId: string, confirmOwner: () => Promise<void>) {
    return this.database.transaction(async (client) => {
      await client.query('SELECT id FROM social.poi_comments WHERE id = $1 FOR UPDATE', [commentId]);
      const report = await reportById(client, id);
      await confirmOwner();
      if (report.decision) {
        return report;
      }
      const unavailable = !targetVisible || report.comment_state === 'unavailable' || report.comment_state === 'hidden';
      if ((input.action === 'close') !== unavailable) {
        throw new BffProblem('FEED_COMMENT_STATE_CHANGED');
      }
      if (input.action === 'hide') {
        await client.query('UPDATE social.poi_comments SET hidden_at = clock_timestamp() WHERE id = $1', [commentId]);
      }
      await client.query(
        'INSERT INTO social.poi_comment_report_decisions (report_id, action, basis, decided_by) VALUES ($1,$2,$3,$4)',
        [id, input.action, input.basis, ownerId],
      );
      return reportById(client, id);
    });
  }
}
