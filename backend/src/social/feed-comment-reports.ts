import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { FeedEntryReports } from './feed-entry-reports.js';
import {
  readablePost,
  timestamp,
} from './feed-queries.js';
import type { FeedEntry } from './feed-queries.js';
import { SocialDatabase } from './profile-social.js';

export type FeedCommentReportAction = 'hide' | 'reject' | 'close';
export type FeedCommentReportState = 'visible' | 'edited' | 'unavailable' | 'hidden';
export type FeedCommentReportDecision = {
  action: FeedCommentReportAction;
  basis: string;
  decided_at: string;
  decided_by: string;
};
export type FeedCommentReportSummary = {
  id: string;
  entry_kind: FeedEntry['kind'];
  entry_id: string;
  entry_hidden: boolean;
  comment_id: string;
  author_id: string;
  reported_at: string;
  comment_state: FeedCommentReportState;
  decision: FeedCommentReportDecision | null;
};
type FeedCommentReport = FeedCommentReportSummary & { reason: string; comment_text: string };
export type FeedCommentReportPosition = Pick<FeedCommentReportSummary, 'id' | 'reported_at'>;

const summary = `r.id, c.entry_kind, c.entry_id, h.entry_id IS NOT NULL AS entry_hidden, r.comment_id, c.author_id,
  ${timestamp('r.reported_at')} AS reported_at,
  CASE WHEN h.entry_id IS NOT NULL OR c.deleted_at IS NOT NULL THEN 'unavailable'
       WHEN c.hidden_at IS NOT NULL THEN 'hidden'
       WHEN c.edited_at > r.reported_at THEN 'edited'
       ELSE 'visible' END AS comment_state,
  CASE WHEN d.report_id IS NOT NULL THEN json_build_object(
    'action', d.action, 'basis', d.basis, 'decided_at', ${timestamp('d.decided_at')}, 'decided_by', d.decided_by
  ) END AS decision`;
const reports = `FROM social.feed_comment_reports r
  JOIN social.feed_comments c ON c.id = r.comment_id
  LEFT JOIN social.hidden_feed_entries h ON (h.entry_kind,h.entry_id) = (c.entry_kind,c.entry_id)
  LEFT JOIN social.feed_comment_report_decisions d ON d.report_id = r.id`;

async function reportById(client: PoolClient, id: string) {
  const { rows: [report] } = await client.query<FeedCommentReport>(
    `SELECT ${summary}, r.reason, r.comment_text ${reports} WHERE r.id = $1`, [id],
  );
  if (!report) {
    throw new BffProblem('NOT_FOUND');
  }
  return report;
}

@Injectable()
export class FeedCommentReports {
  constructor(
    @Inject(SocialDatabase) private readonly database: SocialDatabase,
    @Inject(FeedEntryReports) private readonly entryReports: FeedEntryReports,
  ) {}

  report(viewerId: string, target: FeedEntry, commentId: string, reason: string,
    confirmAccess: (authorId: string, entryAuthorId: string | undefined, connection: PoolClient) => Promise<void>) {
    return this.database.transaction(async (client) => {
      await this.entryReports.lockVisible(target, client);
      const post = target.kind === 'post' ? await readablePost(client, target.id, viewerId, true) : undefined;
      const { rows: [comment] } = await client.query<{ author_id: string; text: string }>(
        `SELECT c.author_id, c.text FROM social.feed_comments c
         WHERE (c.entry_kind,c.entry_id,c.id) = ($1,$2,$3) AND c.author_id <> $4
           AND c.deleted_at IS NULL AND c.hidden_at IS NULL FOR SHARE`,
        [target.kind, target.id, commentId, viewerId],
      );
      if (!comment) {
        throw new BffProblem('NOT_FOUND');
      }
      await confirmAccess(comment.author_id, post?.author_id, client);
      await client.query(
        `INSERT INTO social.feed_comment_reports (comment_id, reporter_id, comment_text, reason)
         VALUES ($1,$2,$3,$4) ON CONFLICT (comment_id, reporter_id) DO NOTHING`,
        [commentId, viewerId, comment.text, reason],
      );
    });
  }

  list(resolved: boolean, after: FeedCommentReportPosition | null, limit: number) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<FeedCommentReportSummary>(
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
         FROM social.feed_comment_reports r LEFT JOIN social.feed_comment_report_decisions d ON d.report_id = r.id`,
      );
      return counts!;
    });
  }

  detail(id: string) {
    return this.database.transaction(client => reportById(client, id));
  }

  resolve(id: string, input: { action: FeedCommentReportAction; basis: string }, ownerId: string, confirmOwner: () => Promise<void>) {
    return this.database.transaction(async (client) => {
      const { entry_kind, entry_id, comment_id } = await reportById(client, id);
      await this.entryReports.lockShared({ kind: entry_kind, id: entry_id }, client);
      await client.query('SELECT id FROM social.feed_comments WHERE id = $1 FOR UPDATE', [comment_id]);
      const report = await reportById(client, id);
      await confirmOwner();
      if (report.decision) {
        return report;
      }
      const unavailable = report.comment_state === 'unavailable' || report.comment_state === 'hidden';
      if ((input.action === 'close') !== unavailable) {
        throw new BffProblem('FEED_COMMENT_STATE_CHANGED');
      }
      if (input.action === 'hide') {
        await client.query('UPDATE social.feed_comments SET hidden_at = clock_timestamp() WHERE id = $1', [comment_id]);
      }
      await client.query(
        'INSERT INTO social.feed_comment_report_decisions (report_id, action, basis, decided_by) VALUES ($1,$2,$3,$4)',
        [id, input.action, input.basis, ownerId],
      );
      return reportById(client, id);
    });
  }
}
