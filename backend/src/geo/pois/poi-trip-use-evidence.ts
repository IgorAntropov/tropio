import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { TravelService } from '../../travel/travel.service.js';
import { GeoDatabase } from '../geo-database.js';

export interface ReadyInterval {
  readyFrom: string;
  readyUntil: string | null;
}

type ResolveReadiness = (tripIds: readonly string[]) => Promise<ReadonlyMap<string, readonly ReadyInterval[]>>;

export interface TripPoiInterval {
  id: string;
  poi_id: string;
  trip_id: string;
  added_by_user_id: string;
  visible_from: string;
  visible_until: string | null;
}

export interface Interval {
  from: string;
  until: string | null;
}

interface AccountWindow {
  poiId: string;
  accountId: string;
  intervals: Interval[];
}

const placePageSize = 64;
const linkPageSize = 512;

export function poiTripUseTimestampSql(expression: string) {
  return `to_char(${expression} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export async function assertPoiTripUseSnapshot(client: PoolClient, asOf: string, minimumActiveFrom: string | null = null) {
  const { rowCount } = await client.query(
    `SELECT FROM geo.poi_integrity_watermark
     WHERE singleton AND confirmed_through >= $1::timestamptz AND $1::timestamptz >= geo.poi_integrity_cutover_at()
       AND ($2::timestamptz IS NULL OR retained_from <= $2::timestamptz)`,
    [asOf, minimumActiveFrom],
  );
  if (!rowCount) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
}

async function publicEpochs(client: PoolClient, asOf: string, after: string | null, limit: number) {
  const { rows } = await client.query<{ poiId: string; publicEpoch: string }>(
    `SELECT poi_id AS "poiId", public_epoch AS "publicEpoch"
     FROM geo.poi_public_periods
     WHERE ($2::uuid IS NULL OR poi_id > $2)
       AND public_from <= $1::timestamptz AND (public_until IS NULL OR public_until > $1::timestamptz)
     ORDER BY poi_id LIMIT $3`,
    [asOf, after, limit],
  );
  return { items: rows, nextPoiId: rows.length === limit ? rows.at(-1)!.poiId : null };
}

async function linkPage(
  client: PoolClient, poiIds: readonly string[], asOf: string, minimumActiveFrom: string, after: TripPoiInterval | null,
) {
  const since = 'COALESCE(NULLIF(link.visible_from, \'-infinity\'::timestamptz), geo.poi_integrity_cutover_at())';
  const { rows } = await client.query<TripPoiInterval>(
    `SELECT link.id, link.poi_id, link.trip_id, link.added_by_user_id,
       ${poiTripUseTimestampSql(since)} AS visible_from, ${poiTripUseTimestampSql('link.visible_until')} AS visible_until
     FROM geo.poi_trip_visibility_intervals link
     WHERE link.poi_id = ANY($1::uuid[])
       AND ($2::uuid IS NULL OR (link.poi_id, link.added_by_user_id, link.id) > ($2, $3::uuid, $4::uuid))
       AND ${since} <= $5::timestamptz AND (link.visible_until IS NULL OR link.visible_until > $6::timestamptz)
     ORDER BY link.poi_id, link.added_by_user_id, link.id LIMIT $7`,
    [poiIds, after?.poi_id ?? null, after?.added_by_user_id ?? null, after?.id ?? null, asOf, minimumActiveFrom, linkPageSize],
  );
  return rows;
}

export function appendPoiTripUseIntersections(target: Interval[], link: TripPoiInterval, readiness: readonly ReadyInterval[]) {
  for (const { readyFrom, readyUntil } of readiness) {
    const from = readyFrom > link.visible_from ? readyFrom : link.visible_from;
    const until = readyUntil && (!link.visible_until || readyUntil < link.visible_until) ? readyUntil : link.visible_until;
    if (!until || from < until) {
      target.push({ from, until });
    }
  }
}

export function coversPoiTripUseWindow(intervals: Interval[], from: string, through: string) {
  intervals.sort((first, second) => first.from.localeCompare(second.from));
  let coveredUntil = from;
  for (const interval of intervals) {
    if (interval.from > coveredUntil) {
      return false;
    }
    if (!interval.until || interval.until > through) {
      return true;
    }
    if (interval.until > coveredUntil) {
      coveredUntil = interval.until;
    }
  }
  return false;
}

async function countAccounts(
  client: PoolClient, poiIds: readonly string[], asOf: string, minimumActiveFrom: string, maximum: number,
  resolveReadiness: ResolveReadiness,
) {
  const { rows: [window] } = await client.query<{ from: string; through: string }>(
    `SELECT ${poiTripUseTimestampSql('$1::timestamptz')} AS from, ${poiTripUseTimestampSql('$2::timestamptz')} AS through
     WHERE $1::timestamptz <= $2::timestamptz`,
    [minimumActiveFrom, asOf],
  );
  if (!window) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  const counts = new Map<string, number>();
  const remaining = new Set(poiIds);
  let cursor: TripPoiInterval | null = null;
  let account: AccountWindow | undefined;
  const countAccount = (candidate: AccountWindow) => {
    if (coversPoiTripUseWindow(candidate.intervals, window.from, window.through)) {
      const count = (counts.get(candidate.poiId) ?? 0) + 1;
      counts.set(candidate.poiId, count);
      if (count === maximum) {
        remaining.delete(candidate.poiId);
      }
    }
  };

  while (remaining.size) {
    const links = await linkPage(client, [...remaining], asOf, minimumActiveFrom, cursor);
    if (!links.length) {
      break;
    }
    const ids = [...new Set(links.map(link => link.trip_id))];
    const readiness = await resolveReadiness(ids);
    for (const link of links) {
      const trip = readiness.get(link.trip_id);
      if (!trip) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      if (!account || account.poiId !== link.poi_id || account.accountId !== link.added_by_user_id) {
        if (account) {
          countAccount(account);
        }
        account = undefined;
      }
      if (remaining.has(link.poi_id)) {
        account ??= { poiId: link.poi_id, accountId: link.added_by_user_id, intervals: [] };
        appendPoiTripUseIntersections(account.intervals, link, trip);
      }
    }
    if (links.length < linkPageSize) {
      break;
    }
    cursor = links.at(-1)!;
  }
  if (account) {
    countAccount(account);
  }
  return counts;
}

@Injectable()
export class PoiTripUseEvidence {
  constructor(
    @Inject(GeoDatabase) private readonly database: GeoDatabase,
    @Inject(TravelService) private readonly travel: TravelService,
  ) {}

  openSnapshot(asOf: string): Promise<void> {
    return this.database.transaction(async (client) => {
      await client.query('SELECT geo.confirm_poi_integrity_snapshot($1)', [asOf]);
    });
  }

  pruneClosedIntervals(): Promise<void> {
    return this.database.transaction(async (client) => {
      await client.query('SELECT geo.prune_closed_poi_trip_visibility()');
    });
  }

  publicEpochPage(asOf: string, after: string | null, limit: number) {
    return this.database.transaction(async (client) => {
      await assertPoiTripUseSnapshot(client, asOf);
      return publicEpochs(client, asOf, after, limit);
    });
  }

  page(after: string | null, minimum: number, maximum: number, asOf: string, minimumActiveFrom: string) {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await assertPoiTripUseSnapshot(client, asOf, minimumActiveFrom);
      const { items, nextPoiId } = await publicEpochs(client, asOf, after, placePageSize);
      const counts = await countAccounts(client, items.map(item => item.poiId), asOf, minimumActiveFrom, maximum,
        ids => this.travel.poiTripReadiness(asOf, ids, minimumActiveFrom));
      return {
        items: items.flatMap((item) => {
          const count = counts.get(item.poiId) ?? 0;
          return count >= minimum ? [{ ...item, count }] : [];
        }),
        nextPoiId,
      };
    });
  }
}
