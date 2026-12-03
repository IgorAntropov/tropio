import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import {
  feedFingerprint,
  feedText,
} from './feed-content-input.js';
import { timestamp } from './feed-queries.js';
import { SocialDatabase } from './profile-social.js';

type ReplyRole = 'organizer' | 'author';
type DiscussionActor = { userId: string; organizerId: string | undefined };
type ConfirmAccess = (authorId: string) => Promise<void>;
type ReviewTarget = { author_id: string; text_visible: boolean };
type NewReply = { text: string; clientRequestId: string };
export type TripReviewReplyPosition = { id: string; created_at: string };
export type TripReviewReplyRow = TripReviewReplyPosition & { author_id: string; role: ReplyRole; text: string };
export type TripReviewDiscussionSummary = {
  reply_count: number;
  useful_count: number;
  marked_useful: boolean;
  can_reply: boolean;
  can_mark_useful: boolean;
};
type CurrentReview = {
  id: string;
  author_id: string;
  text_hidden: boolean;
  text_visible: boolean;
} & TripReviewDiscussionSummary;

const replyFields = `id, author_id, role, reply_text AS text, ${timestamp('created_at')} AS created_at`;
const visibleText = 'text_hidden_at IS NULL AND review_text <> \'\'';
const organizerReplied = 'EXISTS (SELECT FROM social.trip_review_replies WHERE review_id = v.id AND role = \'organizer\')';
const discussionSummary = `
  (SELECT count(*)::int FROM social.trip_review_replies WHERE review_id = v.id AND hidden_at IS NULL) AS reply_count,
  CASE WHEN ${visibleText}
    THEN (SELECT count(*)::int FROM social.trip_review_useful WHERE review_id = v.id)
    ELSE 0 END AS useful_count,
  (${visibleText} AND EXISTS (
    SELECT FROM social.trip_review_useful WHERE review_id = v.id AND viewer_id = $3
  )) AS marked_useful,
  (${visibleText} AND coalesce($3::uuid = $4::uuid OR ($3 = v.author_id AND ${organizerReplied}), false)) AS can_reply,
  (${visibleText} AND $3 IS NOT NULL AND $3 <> v.author_id) AS can_mark_useful`;

async function reviewForWrite(client: PoolClient, tripId: string, reviewId: string) {
  const { rows: [review] } = await client.query<ReviewTarget>(
    `SELECT author_id, ${visibleText} AS text_visible
     FROM social.trip_reviews WHERE trip_id = $1 AND id = $2 FOR NO KEY UPDATE`,
    [tripId, reviewId],
  );
  if (!review) {
    throw new BffProblem('NOT_FOUND');
  }
  return review;
}

async function currentReviews(client: PoolClient, tripId: string, reviewIds: string[], viewerId: string | null, organizerId: string | undefined) {
  const { rows } = await client.query<CurrentReview>(
    `SELECT id, author_id, text_hidden_at IS NOT NULL AS text_hidden, ${visibleText} AS text_visible, ${discussionSummary}
     FROM social.trip_reviews v WHERE trip_id = $1 AND id = ANY($2::uuid[])`,
    [tripId, reviewIds, viewerId, organizerId ?? null],
  );
  return rows;
}

function replyRole(actor: DiscussionActor, authorId: string): ReplyRole {
  if (actor.userId === actor.organizerId) {
    return 'organizer';
  }
  if (actor.userId === authorId) {
    return 'author';
  }
  throw new BffProblem('NOT_FOUND');
}

@Injectable()
export class TripReviewDiscussions {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  async summaries(tripId: string, reviewIds: string[], viewerId: string | null, organizerId: string | undefined) {
    if (reviewIds.length === 0) {
      return new Map<string, CurrentReview>();
    }
    return this.database.transaction(async (client) => {
      const rows = await currentReviews(client, tripId, reviewIds, viewerId, organizerId);
      return new Map(rows.map(row => [row.id, row]));
    });
  }

  list(tripId: string, reviewId: string, after: TripReviewReplyPosition | null, limit: number) {
    return this.database.transaction(async (client) => {
      const { rows: [review] } = await client.query<{ author_id: string }>(
        'SELECT author_id FROM social.trip_reviews WHERE trip_id = $1 AND id = $2', [tripId, reviewId],
      );
      if (!review) {
        throw new BffProblem('NOT_FOUND');
      }
      const { rows: replies } = await client.query<TripReviewReplyRow>(
        `SELECT ${replyFields} FROM social.trip_review_replies WHERE review_id = $1 AND hidden_at IS NULL
         AND ($2::timestamptz IS NULL OR (created_at,id) > ($2,$3::uuid))
         ORDER BY created_at,id LIMIT $4`,
        [reviewId, after?.created_at ?? null, after?.id ?? null, limit],
      );
      return { authorId: review.author_id, replies };
    });
  }

  view(tripId: string, reviewId: string, replyIds: string[], viewerId: string | null, organizerId: string | undefined) {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const [summary] = await currentReviews(client, tripId, [reviewId], viewerId, organizerId);
      if (!summary) {
        throw new BffProblem('NOT_FOUND');
      }
      const { rows: [visibility] } = await client.query<{ visible_ids: string[]; hidden_count: number }>(
        `SELECT ARRAY(
           SELECT id FROM social.trip_review_replies WHERE review_id = $1 AND id = ANY($2::uuid[]) AND hidden_at IS NULL
         ) AS visible_ids, (
           SELECT count(*)::int FROM social.trip_review_replies WHERE review_id = $1 AND hidden_at IS NOT NULL
         ) AS hidden_count`,
        [reviewId, replyIds],
      );
      return {
        summary,
        visible: new Set(visibility!.visible_ids),
        visibilityRevision: feedFingerprint([reviewId, visibility!.hidden_count]),
      };
    });
  }

  reply(tripId: string, reviewId: string, actor: DiscussionActor, input: NewReply, confirmAccess: ConfirmAccess) {
    const text = feedText(input.text, 500, false);
    return this.database.transaction(async (client) => {
      const review = await reviewForWrite(client, tripId, reviewId);
      const role = replyRole(actor, review.author_id);
      await confirmAccess(review.author_id);
      if (!review.text_visible) {
        throw new BffProblem('NOT_FOUND');
      }
      if (role === 'author') {
        const { rows: [participation] } = await client.query<{ started: boolean }>(
          'SELECT EXISTS (SELECT FROM social.trip_review_replies WHERE review_id = $1 AND role = \'organizer\') AS started',
          [reviewId],
        );
        if (!participation?.started) {
          throw new BffProblem('NOT_FOUND');
        }
      }

      const { rows: [previous] } = await client.query<TripReviewReplyRow & { hidden: boolean }>(
        `SELECT ${replyFields}, hidden_at IS NOT NULL AS hidden FROM social.trip_review_replies
         WHERE (review_id,author_id,client_request_id) = ($1,$2,$3)`,
        [reviewId, actor.userId, input.clientRequestId],
      );
      if (previous?.hidden) {
        throw new BffProblem('NOT_FOUND');
      }
      if (previous) {
        if (previous.text !== text) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        return previous;
      }
      const { rows: [reply] } = await client.query<TripReviewReplyRow>(
        `INSERT INTO social.trip_review_replies (review_id,author_id,role,reply_text,client_request_id)
         VALUES ($1,$2,$3,$4,$5) RETURNING ${replyFields}`,
        [reviewId, actor.userId, role, text, input.clientRequestId],
      );
      return reply!;
    });
  }

  setUseful(tripId: string, reviewId: string, viewerId: string, useful: boolean, confirmAccess: ConfirmAccess) {
    return this.database.transaction(async (client) => {
      const review = await reviewForWrite(client, tripId, reviewId);
      await confirmAccess(review.author_id);
      if (!review.text_visible || review.author_id === viewerId) {
        throw new BffProblem('NOT_FOUND');
      }
      if (useful) {
        await client.query(
          'INSERT INTO social.trip_review_useful (review_id,viewer_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [reviewId, viewerId],
        );
      }
      else {
        await client.query('DELETE FROM social.trip_review_useful WHERE (review_id,viewer_id) = ($1,$2)', [reviewId, viewerId]);
      }
      const { rows: [count] } = await client.query<{ useful_count: number }>(
        'SELECT count(*)::int AS useful_count FROM social.trip_review_useful WHERE review_id = $1', [reviewId],
      );
      return { useful_count: count!.useful_count, marked_useful: useful };
    });
  }
}
