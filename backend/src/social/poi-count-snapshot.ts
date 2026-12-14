import type { PoolClient } from 'pg';

export const poiCountThresholds = [10, 25, 50, 100, 250, 500, 1000] as const;
export type PoiCountFloor = (typeof poiCountThresholds)[number];

export function poiCountFloor(count: number) {
  return poiCountThresholds.findLast(threshold => threshold <= count) ?? null;
}

const refreshSettings = {
  saves: { table: 'social.poi_save_count_refresh', isolation: 'REPEATABLE READ' },
  tripUse: { table: 'social.poi_trip_use_count_refresh', isolation: 'READ COMMITTED' },
};

export async function claimPoiCountSnapshotDay(client: PoolClient, metric: keyof typeof refreshSettings, day?: string) {
  const { table, isolation } = refreshSettings[metric];
  await client.query(`SET TRANSACTION ISOLATION LEVEL ${isolation}`);
  const claim = await client.query(
    `INSERT INTO ${table} AS previous (snapshot_day)
     VALUES (COALESCE($1::date, (statement_timestamp() AT TIME ZONE 'UTC')::date))
     ON CONFLICT (singleton) DO UPDATE SET snapshot_day = excluded.snapshot_day
     WHERE previous.snapshot_day < excluded.snapshot_day`,
    [day ?? null],
  );
  return Boolean(claim.rowCount);
}
