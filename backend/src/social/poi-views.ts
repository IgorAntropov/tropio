import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { SocialDatabase } from './profile-social.js';

type PoiViewActor = { userId: string; confirmSession: () => Promise<void> };

const cleanupBatch = 4096;

@Injectable()
export class PoiViews {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  record(actor: PoiViewActor, poiId: string) {
    return this.database.transaction(async (client) => {
      await client.query(
        `WITH utc_day AS (
           SELECT (statement_timestamp() AT TIME ZONE 'UTC')::date AS view_day
         ), counted AS (
           INSERT INTO social.poi_view_days (view_day, poi_id, viewer_key)
           SELECT view_day, $1::uuid, sha256(convert_to(
             (SELECT salt::text FROM social.poi_view_key_settings) || ':' || $1::uuid::text
             || ':' || (view_day - DATE '1970-01-01')::text || ':' || $2::uuid::text, 'UTF8'
           ))
           FROM utc_day
           ON CONFLICT DO NOTHING
           RETURNING poi_id
         )
         INSERT INTO social.poi_view_totals AS totals (poi_id, views)
         SELECT poi_id, 1 FROM counted
         ON CONFLICT (poi_id) DO UPDATE SET views = totals.views + 1`,
        [poiId, actor.userId],
      );
      await actor.confirmSession();
    });
  }

  counts(ids: readonly string[]) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ poi_id: string; views: string }>(
        'SELECT poi_id, views FROM social.poi_view_totals WHERE poi_id = ANY($1::uuid[])',
        [ids],
      );
      return new Map(rows.map(({ poi_id, views }) => [poi_id, Number(views)]));
    });
  }

  prune() {
    return this.database.transaction(async (client) => {
      const result = await client.query(
        `WITH cleanup_claim AS (
           SELECT pg_try_advisory_xact_lock(hashtextextended('social.poi_view_days.prune', 0)) AS claimed
         ), expired AS (
           SELECT view_day, poi_id, viewer_key FROM social.poi_view_days
           WHERE view_day < (statement_timestamp() AT TIME ZONE 'UTC')::date - 1
             AND (SELECT claimed FROM cleanup_claim)
           ORDER BY view_day, poi_id, viewer_key LIMIT $1
         )
         DELETE FROM social.poi_view_days AS existing USING expired
         WHERE (existing.view_day, existing.poi_id, existing.viewer_key) = (expired.view_day, expired.poi_id, expired.viewer_key)`,
        [cleanupBatch],
      );
      return result.rowCount ?? 0;
    });
  }
}
