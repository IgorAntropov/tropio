import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { timestamp } from './feed-queries.js';
import type { FeedPosition } from './feed-queries.js';
import { SocialDatabase } from './profile-social.js';

export interface IndexedAchievement extends FeedPosition {
  participant_id: string;
  source_ids: string[];
  code: string;
}

export interface IndexedCompletion extends FeedPosition {
  participant_id: string;
  source_ids: string[];
  completed: number;
}

@Injectable()
export class AchievementFeedIndex {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  find(ids: string[], entries: IndexedAchievement[] = [], connection?: PoolClient) {
    if (!ids.length) {
      return Promise.resolve([]);
    }
    const read = async (client: PoolClient) => {
      if (entries.length) {
        await client.query(
          `INSERT INTO social.achievement_feed_entries (id, participant_id, code, published_at, source_ids)
           SELECT id, participant_id, code, published_at, source_ids FROM jsonb_to_recordset($1::jsonb)
             AS entry(id uuid, participant_id uuid, code text, published_at timestamptz, source_ids uuid[])
           ORDER BY id ON CONFLICT (id) DO NOTHING`,
          [JSON.stringify(entries)],
        );
      }
      const { rows } = await client.query<IndexedAchievement>(
        `SELECT id, participant_id, code, ${timestamp('published_at')} AS published_at, source_ids
         FROM social.achievement_feed_entries WHERE id = ANY($1::uuid[])`, [ids],
      );
      return rows;
    };
    return connection ? read(connection) : this.database.transaction(read);
  }

  completionEntries(ids: string[], entries: IndexedCompletion[] = [], connection?: PoolClient): Promise<IndexedCompletion[]> {
    if (!ids.length) {
      return Promise.resolve([]);
    }
    const read = async (client: PoolClient) => {
      if (entries.length) {
        await client.query(
          `INSERT INTO social.completion_feed_entries (id, participant_id, completed, published_at, source_ids)
           SELECT id, participant_id, completed, published_at, source_ids FROM jsonb_to_recordset($1::jsonb)
             AS entry(id uuid, participant_id uuid, completed integer, published_at timestamptz, source_ids uuid[])
           ORDER BY id ON CONFLICT DO NOTHING`,
          [JSON.stringify(entries)],
        );
      }
      const { rows } = await client.query<IndexedCompletion>(
        `SELECT id, participant_id, completed, ${timestamp('published_at')} AS published_at, source_ids
         FROM social.completion_feed_entries WHERE id = ANY($1::uuid[])`, [ids],
      );
      return rows;
    };
    return connection ? read(connection) : this.database.transaction(read);
  }
}
