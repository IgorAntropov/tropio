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

type SaveEvidence = { poiId: string; publicEpoch: string };
const maximumRefreshAttempts = 3;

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

  readAuthorTotal(poiId: string, publicEpoch: string) {
    return this.database.transaction(async (client) => {
      const { rows: [snapshot] } = await client.query<{ saved_count: string }>(
        'SELECT saved_count FROM social.poi_save_total_snapshots WHERE poi_id = $1 AND public_epoch = $2',
        [poiId, publicEpoch],
      );
      return snapshot ? Number(snapshot.saved_count) : null;
    });
  }

  async refresh(readEvidence: () => AsyncIterable<readonly SaveEvidence[]>, day?: string) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.refreshSnapshot(readEvidence, day);
      }
      catch (error) {
        const retryable = error && typeof error === 'object' && 'code' in error && error.code === '40001';
        if (!retryable || attempt === maximumRefreshAttempts) {
          throw error;
        }
      }
    }
  }

  private refreshSnapshot(readEvidence: () => AsyncIterable<readonly SaveEvidence[]>, day?: string) {
    return this.database.transaction(async (client) => {
      if (!await claimPoiCountSnapshotDay(client, 'saves', day)) {
        return false;
      }

      await client.query('DELETE FROM social.poi_save_count_snapshots');
      await client.query('DELETE FROM social.poi_save_total_snapshots');
      for await (const evidence of readEvidence()) {
        await client.query(
          `WITH totals AS (
             INSERT INTO social.poi_save_total_snapshots (poi_id, public_epoch, saved_count)
             SELECT epochs.poi_id, epochs.public_epoch, count(saves.poi_id)
             FROM unnest($1::uuid[], $2::uuid[]) AS epochs(poi_id, public_epoch)
             LEFT JOIN social.poi_saves saves ON saves.poi_id = epochs.poi_id
             GROUP BY epochs.poi_id, epochs.public_epoch
             RETURNING poi_id, public_epoch, saved_count
           )
           INSERT INTO social.poi_save_count_snapshots (poi_id, public_epoch, saved_count_floor)
           SELECT totals.poi_id, totals.public_epoch, threshold.floor FROM totals
           CROSS JOIN LATERAL (
             SELECT max(value) AS floor FROM unnest($3::smallint[]) AS levels(value) WHERE value <= totals.saved_count
           ) threshold
           WHERE threshold.floor IS NOT NULL`,
          [evidence.map(({ poiId }) => poiId), evidence.map(({ publicEpoch }) => publicEpoch), poiCountThresholds],
        );
      }
      return true;
    });
  }
}
