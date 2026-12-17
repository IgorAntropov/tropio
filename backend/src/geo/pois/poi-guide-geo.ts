import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { TravelService } from '../../travel/travel.service.js';
import { GeoDatabase } from '../geo-database.js';
import {
  appendPoiTripUseIntersections,
  assertPoiTripUseSnapshot,
  coversPoiTripUseWindow,
  poiTripUseTimestampSql,
} from './poi-trip-use-evidence.js';
import type {
  Interval,
  TripPoiInterval,
} from './poi-trip-use-evidence.js';

interface GuideSnapshot {
  run_id: string;
  as_of: string;
  snapshot_day: string;
  window_start: string;
}

interface GuideLink extends TripPoiInterval {
  author_id: string;
}

export interface PoiGuidePage {
  run_id: string;
  as_of: string;
  snapshot_day: string;
  items: { author_id: string; progress: number }[];
  next_cursor: string | null;
}

const authorPageSize = 64;
const linkPageSize = 512;
const uuid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const cursorPattern = new RegExp(`^(${uuid}):(${uuid})$`);

const eligiblePlace = `place.eligible_from <= $1::timestamptz
  AND (place.eligible_until IS NULL OR place.eligible_until > $1::timestamptz)
  AND NOT EXISTS (
    SELECT FROM geo.poi_guide_duplicate_periods duplicate WHERE duplicate.poi_id = place.poi_id
      AND duplicate.blocked_from <= $1::timestamptz
      AND (duplicate.blocked_until IS NULL OR duplicate.blocked_until > $1::timestamptz)
  )
  AND NOT EXISTS (
    SELECT FROM geo.poi_guide_withdrawals withdrawal
    WHERE withdrawal.author_id = place.author_id AND withdrawal.blocked_from <= $1::timestamptz
  )`;

function readCursor(runId: string, cursor: string | null) {
  if (cursor === null) {
    return null;
  }
  const parsed = cursorPattern.exec(cursor);
  if (parsed?.[1] !== runId) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return parsed[2] ?? null;
}

async function authorPage(client: PoolClient, asOf: string, after: string | null) {
  const { rows } = await client.query<{ author_id: string }>(
    `SELECT DISTINCT place.author_id FROM geo.poi_guide_place_periods place
     WHERE ($2::uuid IS NULL OR place.author_id > $2) AND ${eligiblePlace}
     ORDER BY place.author_id LIMIT $3`,
    [asOf, after, authorPageSize + 1],
  );
  return rows.map(({ author_id }) => author_id);
}

async function linkPage(client: PoolClient, snapshot: GuideSnapshot, authors: string[], after: GuideLink | undefined) {
  const since = `coalesce(nullif(link.visible_from, '-infinity'::timestamptz), geo.poi_integrity_cutover_at())`;
  const { rows } = await client.query<GuideLink>(
    `SELECT place.author_id, link.id, link.poi_id, link.trip_id, link.added_by_user_id,
       ${poiTripUseTimestampSql(since)} AS visible_from,
       ${poiTripUseTimestampSql('link.visible_until')} AS visible_until
     FROM geo.poi_guide_place_periods place JOIN geo.poi_trip_visibility_intervals link USING (poi_id)
     WHERE place.author_id = ANY($2::uuid[]) AND ${eligiblePlace}
       AND link.added_by_user_id <> place.author_id
       AND ($3::uuid IS NULL OR (link.poi_id, link.added_by_user_id, link.id) > ($3, $4::uuid, $5::uuid))
       AND ${since} <= $1::timestamptz AND (link.visible_until IS NULL OR link.visible_until > $6::timestamptz)
     ORDER BY link.poi_id, link.added_by_user_id, link.id LIMIT $7`,
    [snapshot.as_of, authors, after?.poi_id ?? null, after?.added_by_user_id ?? null, after?.id ?? null,
      snapshot.window_start, linkPageSize],
  );
  return rows;
}

async function calculateAuthors(client: PoolClient, travel: TravelService, snapshot: GuideSnapshot, authors: string[]) {
  const accounts = new Map(authors.map(author => [author, new Set<string>()]));
  if (!authors.length) {
    await travel.poiTripReadiness(snapshot.as_of, [], snapshot.window_start);
    return [];
  }

  let after: GuideLink | undefined;
  let current: GuideLink | undefined;
  let intervals: Interval[] = [];
  function countPair() {
    if (current && coversPoiTripUseWindow(intervals, snapshot.window_start, snapshot.as_of)) {
      accounts.get(current.author_id)!.add(current.added_by_user_id);
    }
  }

  do {
    const links = await linkPage(client, snapshot, authors, after);
    if (!links.length) {
      if (!after) {
        await travel.poiTripReadiness(snapshot.as_of, [], snapshot.window_start);
      }
      break;
    }
    const trips = [...new Set(links.map(link => link.trip_id))];
    const readiness = await travel.poiTripReadiness(snapshot.as_of, trips, snapshot.window_start);
    for (const link of links) {
      const ready = readiness.get(link.trip_id);
      if (!ready) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      if (current?.poi_id !== link.poi_id || current.added_by_user_id !== link.added_by_user_id) {
        countPair();
        current = link;
        intervals = [];
      }
      appendPoiTripUseIntersections(intervals, link, ready);
    }
    after = links.length === linkPageSize ? links.at(-1) : undefined;
  } while (after);
  countPair();
  return authors.map(author => ({ author_id: author, progress: accounts.get(author)!.size }));
}

@Injectable()
export class PoiGuideGeo {
  constructor(
    @Inject(GeoDatabase) private readonly database: GeoDatabase,
    @Inject(TravelService) private readonly travel: TravelService,
  ) {}

  async openPoiGuideSnapshot(runId: string, asOf: string, windowStart: string): Promise<void> {
    await this.travel.poiTripReadiness(asOf, [], windowStart);
    return this.database.transaction(async (client) => {
      await client.query('SELECT geo.confirm_poi_integrity_snapshot($1)', [asOf]);
      await assertPoiTripUseSnapshot(client, asOf, windowStart);
      await client.query(`DELETE FROM geo.poi_guide_runs WHERE created_at < statement_timestamp() - interval '48 hours'`);
      await client.query(
        `INSERT INTO geo.poi_guide_runs (run_id, as_of, window_start)
         SELECT $1::uuid, $2::timestamptz, $3::timestamptz FROM geo.poi_guide_rule_start
         WHERE singleton AND starts_at <= $2::timestamptz AND $3::timestamptz = $2::timestamptz - interval '24 hours'
         ON CONFLICT (run_id) DO NOTHING`,
        [runId, asOf, windowStart],
      );
      const { rowCount } = await client.query(
        'SELECT FROM geo.poi_guide_runs WHERE run_id = $1 AND as_of = $2 AND window_start = $3',
        [runId, asOf, windowStart],
      );
      if (!rowCount) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
    });
  }

  async readPoiGuidePage(runId: string, cursor: string | null): Promise<PoiGuidePage> {
    const after = readCursor(runId, cursor);
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const { rows: [snapshot] } = await client.query<GuideSnapshot>(
        `SELECT run_id, ${poiTripUseTimestampSql('as_of')} AS as_of,
           to_char(as_of AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS snapshot_day,
           ${poiTripUseTimestampSql('window_start')} AS window_start
         FROM geo.poi_guide_runs WHERE run_id = $1`,
        [runId],
      );
      if (!snapshot) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      await assertPoiTripUseSnapshot(client, snapshot.as_of, snapshot.window_start);
      const authors = await authorPage(client, snapshot.as_of, after);
      const items = await calculateAuthors(client, this.travel, snapshot, authors.slice(0, authorPageSize));
      return {
        run_id: snapshot.run_id,
        as_of: snapshot.as_of,
        snapshot_day: snapshot.snapshot_day,
        items,
        next_cursor: authors.length > authorPageSize ? `${runId}:${authors[authorPageSize - 1]}` : null,
      };
    });
  }

  async releasePoiGuideSnapshot(runId: string): Promise<void> {
    await this.database.transaction(client => client.query('DELETE FROM geo.poi_guide_runs WHERE run_id = $1', [runId]));
  }
}
