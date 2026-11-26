import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import { timestamp } from './feed-queries.js';
import type {
  FeedEntry,
  FeedPosition,
} from './feed-queries.js';
import { SocialDatabase } from './profile-social.js';

export type FeedRankRef = FeedEntry & FeedPosition;
type StoredRankRef = [FeedEntry['kind'], string, string];

@Injectable()
export class FeedRankSnapshots {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  async open(viewerId: string, id: string, asOf: string): Promise<FeedRankRef[]> {
    return this.database.transaction(async (client) => {
      const { rows: [snapshot] } = await client.query<{ refs: StoredRankRef[] }>(
        `SELECT refs FROM social.feed_rank_snapshots WHERE id = $1 AND viewer_id = $2 AND as_of = $3
          AND expires_at > statement_timestamp()`,
        [id, viewerId, asOf],
      );
      if (!snapshot) {
        throw new BffProblem('INVALID_REQUEST');
      }
      return snapshot.refs.map(([kind, id, published_at]) => ({ kind, id, published_at }));
    });
  }

  async freeze(viewerId: string, asOf: string, items: FeedRankRef[]): Promise<string> {
    const refs = items.map(({ kind, id, published_at }) => [kind, id, published_at]);
    return this.database.transaction(async (client) => {
      const { rows: [snapshot] } = await client.query<{ id: string }>(
        `WITH expired AS (
           SELECT id FROM social.feed_rank_snapshots WHERE expires_at <= statement_timestamp()
           AND (SELECT pg_try_advisory_xact_lock(hashtextextended('social.feed_rank_snapshots.prune', 0)))
           ORDER BY expires_at LIMIT 64
         ), pruned AS (
           DELETE FROM social.feed_rank_snapshots WHERE id IN (SELECT id FROM expired)
         )
         INSERT INTO social.feed_rank_snapshots (viewer_id, as_of, refs) VALUES ($1, $2, $3)
         RETURNING id`,
        [viewerId, asOf, JSON.stringify(refs)],
      );
      return snapshot!.id;
    });
  }

  async worldPostPositions(ids: string[], asOf: string): Promise<FeedPosition[]> {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<FeedPosition>(
        `SELECT id, ${timestamp('published_at')} AS published_at FROM social.feed_posts
         WHERE id = ANY($1::uuid[]) AND published_at <= $2 AND audience = 'world'
           AND deleted_at IS NULL AND hidden_at IS NULL`,
        [ids, asOf],
      );
      return rows;
    });
  }
}
