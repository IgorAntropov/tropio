import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { timestamp } from './feed-queries.js';
import { SocialDatabase } from './profile-social.js';

type SubscriptionPosition = { author_id: string; started_at: string };
type SubscriptionActor = { userId: string; confirmSession: () => Promise<unknown> };

async function subscribed(client: PoolClient, subscriberId: string, authorId: string) {
  const { rows: [state] } = await client.query<{ subscribed: boolean }>(
    `SELECT EXISTS (SELECT FROM social.poi_author_subscriptions
      WHERE subscriber_user_id = $1 AND author_id = $2 AND ended_at IS NULL) AS subscribed`,
    [subscriberId, authorId],
  );
  return state!;
}

@Injectable()
export class PoiAuthorSubscriptions {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  list(subscriberId: string, after: SubscriptionPosition | null, limit: number): Promise<SubscriptionPosition[]> {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<SubscriptionPosition>(
        `SELECT s.author_id, ${timestamp('s.started_at')} AS started_at
         FROM social.poi_author_subscriptions s
         WHERE s.subscriber_user_id = $1 AND s.ended_at IS NULL
           AND ($2::timestamptz IS NULL OR (s.started_at, s.author_id) < ($2, $3::uuid))
         ORDER BY s.started_at DESC, s.author_id DESC LIMIT $4`,
        [subscriberId, after?.started_at ?? null, after?.author_id ?? null, limit],
      );
      return rows;
    });
  }

  get(subscriberId: string, authorId: string) {
    return this.database.transaction(client => subscribed(client, subscriberId, authorId));
  }

  set(actor: SubscriptionActor, authorId: string, desired: boolean): Promise<{ subscribed: boolean }> {
    return this.change(actor, authorId, desired);
  }

  async seedForDemo(actor: SubscriptionActor, key: string, authorId: string): Promise<void> {
    await this.change(actor, authorId, true, key);
  }

  private change(actor: SubscriptionActor, authorId: string, desired: boolean, seedKey?: string) {
    if (desired && actor.userId === authorId) {
      throw new BffProblem('NOT_FOUND');
    }
    return this.database.transaction(async (client) => {
      const pair = [actor.userId, authorId];
      await client.query('SELECT pg_advisory_xact_lock(social.poi_author_subscription_pair_key($1, $2))', pair);
      const state = await subscribed(client, actor.userId, authorId);
      await actor.confirmSession();
      if (seedKey !== undefined) {
        const receipt = await client.query(
          'INSERT INTO social.local_demo_poi_author_subscription_seeds (subscriber_user_id, seed_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [actor.userId, seedKey],
        );
        if (!receipt.rowCount) {
          return state;
        }
      }
      if (state.subscribed === desired) {
        return state;
      }
      if (desired) {
        await client.query(
          `INSERT INTO social.poi_author_subscriptions (subscriber_user_id, author_id, started_position)
           VALUES ($1, $2, platform.next_poi_author_subscription_position())`, pair,
        );
      }
      else {
        await client.query(
          `UPDATE social.poi_author_subscriptions SET ended_at = greatest(started_at, clock_timestamp())
           WHERE subscriber_user_id = $1 AND author_id = $2 AND ended_at IS NULL`, pair,
        );
      }
      return { subscribed: desired };
    });
  }
}
