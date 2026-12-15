import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { feedFingerprint } from './feed-content-input.js';
import { timestamp } from './feed-queries.js';
import { lockPoiBookmarkOwner } from './poi-collection-lock.js';
import type { PoiBookmarkActor } from './poi-collection-lock.js';
import { SocialDatabase } from './profile-social.js';

export type PoiSavePosition = { poi_id: string; saved_at: string };

async function removeBookmark(client: PoolClient, actor: PoiBookmarkActor, poiId: string, confirmation?: string) {
  const { rows: [bookmark] } = await client.query<{ saved_at: string; removal_revision_id: string; collections: string[] }>(
    `SELECT ${timestamp('s.saved_at')} AS saved_at, s.removal_revision_id,
       ARRAY(SELECT collection_id FROM social.poi_collection_places
             WHERE (owner_user_id, poi_id) = (s.user_id, s.poi_id) ORDER BY collection_id) AS collections
     FROM social.poi_saves s WHERE (s.user_id, s.poi_id) = ($1, $2)`,
    [actor.userId, poiId],
  );
  if (!bookmark) {
    return;
  }
  const collectionCount = bookmark.collections.length;
  if (collectionCount || confirmation !== undefined) {
    const removalConfirmation = feedFingerprint([
      actor.userId, poiId, bookmark.saved_at, bookmark.removal_revision_id, bookmark.collections,
    ]);
    if (confirmation !== removalConfirmation) {
      await actor.confirmSession();
      throw new BffProblem('POI_SAVE_COLLECTIONS_CHANGED', { collectionCount, removalConfirmation });
    }
  }
  await client.query('DELETE FROM social.poi_saves WHERE user_id = $1 AND poi_id = $2', [actor.userId, poiId]);
}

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

  set(actor: PoiBookmarkActor, poiId: string, saved: boolean, removalConfirmation?: string) {
    return this.database.transaction(async (client) => {
      await lockPoiBookmarkOwner(client, actor.userId);
      if (saved) {
        await client.query(
          'INSERT INTO social.poi_saves (user_id, poi_id) VALUES ($1, $2) ON CONFLICT (user_id, poi_id) DO NOTHING',
          [actor.userId, poiId],
        );
      }
      else {
        await removeBookmark(client, actor, poiId, removalConfirmation);
      }
      await actor.confirmSession();
      return { saved };
    });
  }
}
