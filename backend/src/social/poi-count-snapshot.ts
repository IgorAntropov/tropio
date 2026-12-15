import type { PoolClient } from 'pg';

export const poiCountThresholds = [10, 25, 50, 100, 250, 500, 1000] as const;
export type PoiCountFloor = (typeof poiCountThresholds)[number];

export function poiCountFloor(count: number) {
  return poiCountThresholds.findLast(threshold => threshold <= count) ?? null;
}

const refreshSettings = {
  saves: 'social.poi_save_count_refresh',
  tripUse: 'social.poi_trip_use_count_refresh',
};

export type PoiCountSnapshot = { asOf: string; minimumActiveFrom: string };

export async function claimPoiCountSnapshotDay(
  client: PoolClient, metric: keyof typeof refreshSettings,
  options: { day?: string; asOf?: string; minimumActiveFrom?: string },
) {
  const { rows: [snapshot] } = await client.query<PoiCountSnapshot>(
    `WITH cutoff AS (SELECT coalesce($2::timestamptz, statement_timestamp()) AS as_of)
     INSERT INTO ${refreshSettings[metric]} AS previous (snapshot_day, rule_version, as_of)
     SELECT coalesce($1::date, (as_of AT TIME ZONE 'UTC')::date), 2, as_of FROM cutoff
     ON CONFLICT (singleton) DO UPDATE SET
       snapshot_day = excluded.snapshot_day, rule_version = excluded.rule_version, as_of = excluded.as_of
     WHERE previous.snapshot_day < excluded.snapshot_day
     RETURNING as_of::text AS "asOf", coalesce($3::timestamptz, as_of - interval '24 hours')::text AS "minimumActiveFrom"`,
    [options.day ?? null, options.asOf ?? null, options.minimumActiveFrom ?? null],
  );
  return snapshot;
}
