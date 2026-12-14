import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { timestamp } from './feed-queries.js';
import { SocialDatabase } from './profile-social.js';

export type PoiSavePosition = { poi_id: string; saved_at: string };
type PoiSaveActor = { userId: string; confirmSession: () => Promise<void> };

@Injectable()
export class PoiSaves {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  list(userId: string, after: PoiSavePosition | null, limit: number) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<PoiSavePosition>(
        `SELECT poi_id, ${timestamp('saved_at')} AS saved_at FROM social.poi_saves
         WHERE user_id = $1 AND ($2::timestamptz IS NULL OR (saved_at, poi_id) < ($2, $3::uuid))
         ORDER BY poi_saves.saved_at DESC, poi_id DESC LIMIT $4`,
        [userId, after?.saved_at ?? null, after?.poi_id ?? null, limit],
      );
      return rows;
    });
  }

  has(userId: string, poiId: string) {
    return this.database.transaction(async (client) => {
      const { rowCount } = await client.query('SELECT FROM social.poi_saves WHERE user_id = $1 AND poi_id = $2', [userId, poiId]);
      return rowCount === 1;
    });
  }

  seedForDemo(seedId: string, poiId: string, userIds: readonly string[]) {
    return this.database.transaction(async (client) => {
      const { rowCount } = await client.query(
        'INSERT INTO social.local_demo_poi_save_seeds (seed_id) VALUES ($1) ON CONFLICT DO NOTHING',
        [seedId],
      );
      if (rowCount) {
        await client.query(
          `INSERT INTO social.poi_saves (user_id, poi_id)
           SELECT user_id, $1 FROM unnest($2::uuid[]) AS users(user_id)
           ON CONFLICT (user_id, poi_id) DO NOTHING`,
          [poiId, userIds],
        );
      }
    });
  }

  set(actor: PoiSaveActor, poiId: string, saved: boolean) {
    return this.database.transaction(async (client) => {
      await client.query(saved
        ? 'INSERT INTO social.poi_saves (user_id, poi_id) VALUES ($1, $2) ON CONFLICT (user_id, poi_id) DO NOTHING'
        : 'DELETE FROM social.poi_saves WHERE user_id = $1 AND poi_id = $2',
      [actor.userId, poiId]);
      await actor.confirmSession();
      return { saved };
    });
  }
}
