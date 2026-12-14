import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { SocialDatabase } from './profile-social.js';

const thresholds = [10, 25, 50, 100, 250, 500, 1000] as const;
type SaveCountFloor = (typeof thresholds)[number];
type ReadPublicEpochs = (ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;

@Injectable()
export class PoiSaveCounts {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  read(poiId: string, publicEpoch: string) {
    return this.database.transaction(async (client) => {
      const { rows: [snapshot] } = await client.query<{ saved_count_floor: SaveCountFloor }>(
        'SELECT saved_count_floor FROM social.poi_save_count_snapshots WHERE poi_id = $1 AND public_epoch = $2',
        [poiId, publicEpoch],
      );
      return snapshot?.saved_count_floor ?? null;
    });
  }

  refresh(readPublicEpochs: ReadPublicEpochs, day?: string) {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      const claim = await client.query(
        `INSERT INTO social.poi_save_count_refresh AS previous (snapshot_day)
         VALUES (COALESCE($1::date, (statement_timestamp() AT TIME ZONE 'UTC')::date))
         ON CONFLICT (singleton) DO UPDATE SET snapshot_day = excluded.snapshot_day
         WHERE previous.snapshot_day < excluded.snapshot_day`,
        [day ?? null],
      );
      if (!claim.rowCount) {
        return false;
      }

      const { rows } = await client.query<{ poi_id: string }>(
        'SELECT poi_id FROM social.poi_saves GROUP BY poi_id HAVING count(*) >= $1::integer',
        [thresholds[0]],
      );
      const publicEpochs = rows.length ? await readPublicEpochs(rows.map(({ poi_id }) => poi_id)) : new Map<string, string>();
      await client.query('DELETE FROM social.poi_save_count_snapshots');
      if (publicEpochs.size) {
        await client.query(
          `WITH totals AS (
             SELECT saves.poi_id, epochs.public_epoch, count(*) AS saves
             FROM unnest($1::uuid[], $2::uuid[]) AS epochs(poi_id, public_epoch)
             JOIN social.poi_saves saves ON saves.poi_id = epochs.poi_id
             GROUP BY saves.poi_id, epochs.public_epoch
           )
           INSERT INTO social.poi_save_count_snapshots (poi_id, public_epoch, saved_count_floor)
           SELECT totals.poi_id, totals.public_epoch, threshold.floor FROM totals
           CROSS JOIN LATERAL (
             SELECT max(value) AS floor FROM unnest($3::smallint[]) AS levels(value) WHERE value <= totals.saves
           ) threshold
           WHERE threshold.floor IS NOT NULL`,
          [[...publicEpochs.keys()], [...publicEpochs.values()], thresholds],
        );
      }
      return true;
    });
  }
}
