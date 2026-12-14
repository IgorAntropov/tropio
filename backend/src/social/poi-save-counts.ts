import {
  Inject,
  Injectable,
} from '@nestjs/common';
import {
  claimPoiCountSnapshotDay,
  poiCountThresholds,
} from './poi-count-snapshot.js';
import type { PoiCountFloor } from './poi-count-snapshot.js';
import { SocialDatabase } from './profile-social.js';

type ReadPublicEpochs = (ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;

@Injectable()
export class PoiSaveCounts {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  read(poiId: string, publicEpoch: string) {
    return this.database.transaction(async (client) => {
      const { rows: [snapshot] } = await client.query<{ saved_count_floor: PoiCountFloor }>(
        'SELECT saved_count_floor FROM social.poi_save_count_snapshots WHERE poi_id = $1 AND public_epoch = $2',
        [poiId, publicEpoch],
      );
      return snapshot?.saved_count_floor ?? null;
    });
  }

  refresh(readPublicEpochs: ReadPublicEpochs, day?: string) {
    return this.database.transaction(async (client) => {
      if (!await claimPoiCountSnapshotDay(client, 'saves', day)) {
        return false;
      }

      const { rows } = await client.query<{ poi_id: string }>(
        'SELECT poi_id FROM social.poi_saves GROUP BY poi_id HAVING count(*) >= $1::integer',
        [poiCountThresholds[0]],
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
          [[...publicEpochs.keys()], [...publicEpochs.values()], poiCountThresholds],
        );
      }
      return true;
    });
  }
}
