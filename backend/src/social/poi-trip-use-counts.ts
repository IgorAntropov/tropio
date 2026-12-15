import {
  Inject,
  Injectable,
} from '@nestjs/common';
import {
  claimPoiCountSnapshotDay,
  poiCountFloor,
} from './poi-count-snapshot.js';
import type {
  PoiCountFloor,
  PoiCountSnapshot,
} from './poi-count-snapshot.js';
import { SocialDatabase } from './profile-social.js';

type TripUseEvidence = { poiId: string; publicEpoch: string; count: number };

@Injectable()
export class PoiTripUseCounts {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  read(poiId: string, publicEpoch: string) {
    return this.database.transaction(async (client) => {
      const { rows: [snapshot] } = await client.query<{ trip_use_count_floor: PoiCountFloor }>(
        'SELECT trip_use_count_floor FROM social.poi_trip_use_count_snapshots WHERE poi_id = $1 AND public_epoch = $2',
        [poiId, publicEpoch],
      );
      return snapshot?.trip_use_count_floor ?? null;
    });
  }

  refresh(readEvidence: (snapshot: PoiCountSnapshot) => AsyncIterable<readonly TripUseEvidence[]>, day?: string, minimumActiveFrom?: string) {
    return this.database.transaction(async (client) => {
      const snapshot = await claimPoiCountSnapshotDay(client, 'tripUse', { day, minimumActiveFrom });
      if (!snapshot) {
        return false;
      }

      await client.query('DELETE FROM social.poi_trip_use_count_snapshots');
      for await (const evidence of readEvidence(snapshot)) {
        const floors = evidence.flatMap(({ poiId, publicEpoch, count }) => {
          const floor = poiCountFloor(count);
          return floor === null ? [] : [{ poiId, publicEpoch, floor }];
        });
        if (floors.length) {
          await client.query(
            `INSERT INTO social.poi_trip_use_count_snapshots (poi_id, public_epoch, trip_use_count_floor)
             SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::smallint[])`,
            [floors.map(row => row.poiId), floors.map(row => row.publicEpoch), floors.map(row => row.floor)],
          );
        }
      }
      return true;
    });
  }
}
