import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import type { commentPageInput } from './feed-content-input.js';
import { feedFingerprint } from './feed-content-input.js';
import {
  readablePost,
  timestamp,
} from './feed-queries.js';
import type { FeedEntry } from './feed-queries.js';
import { SocialDatabase } from './profile-social.js';

export type FeedMetrics = { views: number; likes: number; comments: number; liked: boolean };
export type FeedCommentRow = {
  id: string;
  parent_id: string | null;
  reply_to_id: string | null;
  reply_to_author_id: string | null;
  author_id: string;
  text: string;
  created_at: string;
  likes: number;
  liked: boolean;
};

type MetricsRow = FeedMetrics & { entry_kind: FeedEntry['kind']; entry_id: string };
type CommentInput = { text: string; parent_id: string | null };
const visibleComment = (alias: string) => `${alias}.deleted_at IS NULL AND ${alias}.hidden_at IS NULL`;

function metricsKey(kind: FeedEntry['kind'], id: string) {
  return kind + ':' + id;
}

async function metricsRows(client: PoolClient, viewerId: string, targets: FeedEntry[]) {
  const { rows } = await client.query<MetricsRow>(
    `SELECT target.entry_kind, target.entry_id,
      (SELECT count(*)::int FROM social.feed_entry_unique_views v WHERE (v.entry_kind, v.entry_id) = (target.entry_kind, target.entry_id)) AS views,
      (SELECT count(*)::int FROM social.feed_entry_likes l WHERE (l.entry_kind, l.entry_id) = (target.entry_kind, target.entry_id)) AS likes,
      (SELECT count(*)::int FROM social.feed_comments c WHERE (c.entry_kind, c.entry_id) = (target.entry_kind, target.entry_id)
        AND ${visibleComment('c')}) AS comments,
      EXISTS (SELECT FROM social.feed_entry_likes l
        WHERE (l.entry_kind, l.entry_id, l.viewer_id) = (target.entry_kind, target.entry_id, $1)) AS liked
     FROM unnest($2::text[], $3::uuid[]) AS target(entry_kind, entry_id)`,
    [viewerId, targets.map(target => target.kind), targets.map(target => target.id)],
  );
  return rows;
}

async function targetMetrics(client: PoolClient, viewerId: string, target: FeedEntry): Promise<FeedMetrics> {
  const { views, likes, comments, liked } = (await metricsRows(client, viewerId, [target]))[0]!;
  return {
    views,
    likes,
    comments,
    liked,
  };
}

const commentsQuery = `SELECT c.id, parent.id AS parent_id, reply.id AS reply_to_id, reply.author_id AS reply_to_author_id,
  c.author_id, c.text, ${timestamp('c.created_at')} AS created_at,
  (SELECT count(*)::int FROM social.feed_comment_likes l WHERE l.comment_id = c.id) AS likes,
  EXISTS (SELECT FROM social.feed_comment_likes l WHERE (l.comment_id,l.viewer_id) = (c.id,$1)) AS liked
  FROM social.feed_comments c
  LEFT JOIN social.feed_comments parent ON parent.id = c.parent_id AND ${visibleComment('parent')}
  LEFT JOIN social.feed_comments reply ON reply.id = c.reply_to_id AND ${visibleComment('reply')}
  WHERE c.entry_kind = $2 AND c.entry_id = $3 AND ${visibleComment('c')}`;

async function commentById(client: PoolClient, viewerId: string, target: FeedEntry, id: string) {
  const { rows: [comment] } = await client.query<FeedCommentRow>(`${commentsQuery} AND c.id = $4`, [viewerId, target.kind, target.id, id]);
  if (!comment) {
    throw new BffProblem('NOT_FOUND');
  }
  return comment;
}

async function replyTarget(client: PoolClient, target: FeedEntry, id: string) {
  const { rows: [row] } = await client.query<{ parent_id: string }>(
    `SELECT COALESCE(parent.id, c.id) AS parent_id FROM social.feed_comments c
     LEFT JOIN social.feed_comments parent ON parent.id = c.parent_id AND ${visibleComment('parent')}
     WHERE c.entry_kind = $1 AND c.entry_id = $2 AND c.id = $3 AND ${visibleComment('c')} FOR SHARE OF c`,
    [target.kind, target.id, id],
  );
  if (!row) {
    throw new BffProblem('NOT_FOUND');
  }
  return row.parent_id;
}

@Injectable()
export class FeedEngagement {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  async metrics(viewerId: string, targets: FeedEntry[]) {
    if (!targets.length) {
      return new Map<string, FeedMetrics>();
    }
    const rows = await this.database.transaction(client => metricsRows(client, viewerId, targets));
    return new Map(rows.map(({ entry_kind, entry_id, ...metrics }) => [metricsKey(entry_kind, entry_id), metrics]));
  }

  rankedTargets() {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<FeedEntry & { score: number }>(
        `SELECT entry_kind AS kind, entry_id AS id, sum(weight)::float8 AS score FROM (
           SELECT entry_kind, entry_id, count(*) AS weight FROM social.feed_entry_unique_views GROUP BY entry_kind, entry_id
           UNION ALL
           SELECT entry_kind, entry_id, 5 * count(*) FROM social.feed_entry_likes GROUP BY entry_kind, entry_id
           UNION ALL
           SELECT entry_kind, entry_id, 10 * count(*) FROM social.feed_comments c
             WHERE ${visibleComment('c')} GROUP BY entry_kind, entry_id
         ) signals GROUP BY entry_kind, entry_id ORDER BY score DESC, id DESC, kind`,
      );
      return rows;
    });
  }

  private forEntry<T>(viewerId: string, target: FeedEntry, operation: (client: PoolClient) => Promise<T>) {
    return this.database.transaction(async (client) => {
      if (target.kind === 'post') {
        await readablePost(client, target.id, viewerId, true);
      }
      return operation(client);
    });
  }

  addView(viewerId: string, target: FeedEntry) {
    return this.forEntry(viewerId, target, async (client) => {
      const key = createHash('sha256').update(['feed-viewer', target.kind, target.id, viewerId].join(':')).digest('hex');
      await client.query(
        `INSERT INTO social.feed_entry_unique_views (entry_kind, entry_id, viewer_key)
         VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
        [target.kind, target.id, key],
      );
      return targetMetrics(client, viewerId, target);
    });
  }

  setLike(viewerId: string, target: FeedEntry, liked: boolean) {
    return this.forEntry(viewerId, target, async (client) => {
      await client.query(liked
        ? 'INSERT INTO social.feed_entry_likes (entry_kind, entry_id, viewer_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING'
        : 'DELETE FROM social.feed_entry_likes WHERE (entry_kind, entry_id, viewer_id) = ($1,$2,$3)',
      [target.kind, target.id, viewerId]);
      return targetMetrics(client, viewerId, target);
    });
  }

  comments(viewerId: string, target: FeedEntry, input: ReturnType<typeof commentPageInput>) {
    return this.forEntry(viewerId, target, async (client) => {
      const { rows } = await client.query<FeedCommentRow>(
        `${commentsQuery} AND ($4::timestamptz IS NULL OR (c.created_at,c.id) > ($4,$5::uuid))
         ORDER BY c.created_at,c.id LIMIT $6`,
        [viewerId, target.kind, target.id, input.after?.published_at ?? null, input.after?.id ?? null, input.limit + 1],
      );
      const items = rows.slice(0, input.limit);
      const last = items.at(-1);
      return { items, next_cursor: last && rows.length > input.limit ? input.encode({ id: last.id, published_at: last.created_at }) : null };
    });
  }

  createComment(viewerId: string, target: FeedEntry, input: CommentInput, key?: string) {
    return this.forEntry(viewerId, target, async (client) => {
      const hash = key ? feedFingerprint([target, input]) : null;
      const parent = input.parent_id ? await replyTarget(client, target, input.parent_id) : null;
      const { rows: [row] } = await client.query<{ id: string }>(
        `INSERT INTO social.feed_comments (entry_kind,entry_id,author_id,text,parent_id,reply_to_id,idempotency_key,request_fingerprint)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (author_id,idempotency_key) DO NOTHING RETURNING id`,
        [target.kind, target.id, viewerId, input.text, parent, input.parent_id, key ?? null, hash],
      );
      if (row) {
        return commentById(client, viewerId, target, row.id);
      }
      const { rows: [previous] } = await client.query<{ id: string; request_fingerprint: string }>(
        'SELECT id, request_fingerprint FROM social.feed_comments WHERE author_id = $1 AND idempotency_key = $2',
        [viewerId, key],
      );
      if (previous?.request_fingerprint !== hash) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      return commentById(client, viewerId, target, previous!.id);
    });
  }

  updateComment(viewerId: string, target: FeedEntry, commentId: string, text: string) {
    return this.forEntry(viewerId, target, async (client) => {
      const result = await client.query(
        `UPDATE social.feed_comments c SET text = $1, edited_at = CASE WHEN c.text <> $1 THEN clock_timestamp() ELSE c.edited_at END
         WHERE (c.entry_kind,c.entry_id,c.id,c.author_id) = ($2,$3,$4,$5)
           AND ${visibleComment('c')}`, [text, target.kind, target.id, commentId, viewerId],
      );
      if (!result.rowCount) {
        throw new BffProblem('NOT_FOUND');
      }
      return commentById(client, viewerId, target, commentId);
    });
  }

  removeComment(viewerId: string, target: FeedEntry, commentId: string) {
    return this.forEntry(viewerId, target, async (client) => {
      const result = await client.query(
        `UPDATE social.feed_comments c SET deleted_at = clock_timestamp()
         WHERE (c.entry_kind,c.entry_id,c.id,c.author_id) = ($1,$2,$3,$4)
           AND c.deleted_at IS NULL`, [target.kind, target.id, commentId, viewerId],
      );
      if (!result.rowCount) {
        throw new BffProblem('NOT_FOUND');
      }
    });
  }

  setCommentLike(viewerId: string, target: FeedEntry, commentId: string, liked: boolean) {
    return this.forEntry(viewerId, target, async (client) => {
      await replyTarget(client, target, commentId);
      await client.query(liked
        ? 'INSERT INTO social.feed_comment_likes (comment_id, viewer_id) VALUES ($1,$2) ON CONFLICT DO NOTHING'
        : 'DELETE FROM social.feed_comment_likes WHERE (comment_id, viewer_id) = ($1,$2)',
      [commentId, viewerId]);
      const comment = await commentById(client, viewerId, target, commentId);
      return { likes: comment.likes, liked: comment.liked };
    });
  }

  report(viewerId: string, target: FeedEntry, reason: string) {
    return this.forEntry(viewerId, target, async (client) => {
      await client.query(
        'INSERT INTO social.feed_reports (entry_kind,entry_id,reporter_id,reason) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
        [target.kind, target.id, viewerId, reason],
      );
    });
  }
}
