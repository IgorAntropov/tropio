import type { PoolClient } from 'pg';

export type PoiBookmarkActor = { userId: string; confirmSession: () => Promise<void> };

export async function lockPoiBookmarkOwner(client: PoolClient, userId: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`social.poi_bookmarks:${userId}`]);
}
