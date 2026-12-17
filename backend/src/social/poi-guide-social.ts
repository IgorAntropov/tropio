import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { SocialDatabase } from './profile-social.js';

const thresholds = [5, 20, 50] as const;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const timestampFormat = 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"';

export interface PoiGuideRun {
  run_id: string;
  as_of: string;
  snapshot_day: string;
  window_start: string;
}

export interface PoiGuidePage {
  run_id: string;
  as_of: string;
  snapshot_day: string;
  items: readonly { author_id: string; progress: number }[];
  next_cursor: string | null;
}

export interface PoiGuideProgress {
  state: 'current' | 'stale';
  progress: number;
  grade: 1 | 2 | 3 | null;
  next_threshold: typeof thresholds[number] | null;
  calculated_at: string;
}

interface StoredRun {
  as_of: string;
  snapshot_day: string;
  next_cursor: string | null;
  complete: boolean;
  published: boolean;
}

async function lockRun(client: PoolClient, runId: string) {
  const { rows: [run] } = await client.query<StoredRun>(
    `SELECT to_char(as_of AT TIME ZONE 'UTC', '${timestampFormat}') AS as_of,
       to_char(snapshot_day, 'YYYY-MM-DD') AS snapshot_day, next_cursor, complete, published_at IS NOT NULL AS published
     FROM social.poi_guide_runs WHERE run_id = $1 FOR UPDATE`,
    [runId],
  );
  return run;
}

@Injectable()
export class PoiGuideSocial {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  startPoiGuideSnapshot(asOf?: string): Promise<PoiGuideRun | undefined> {
    return this.database.transaction(async (client) => {
      await client.query(
        `DELETE FROM social.poi_guide_runs
         WHERE published_at IS NULL AND started_at < statement_timestamp() - interval '48 hours'`,
      );
      const { rows: [run] } = await client.query<PoiGuideRun>(
        `WITH target AS (SELECT coalesce($1::timestamptz, statement_timestamp()) AS as_of)
         INSERT INTO social.poi_guide_runs (as_of)
         SELECT as_of FROM target
         WHERE isfinite(as_of) AND as_of <= statement_timestamp()
           AND NOT EXISTS (SELECT FROM social.poi_guide_runs
             WHERE published_at IS NOT NULL AND snapshot_day >= (target.as_of AT TIME ZONE 'UTC')::date)
         RETURNING run_id, to_char(as_of AT TIME ZONE 'UTC', '${timestampFormat}') AS as_of,
           to_char(snapshot_day, 'YYYY-MM-DD') AS snapshot_day,
           to_char((as_of - interval '24 hours') AT TIME ZONE 'UTC', '${timestampFormat}') AS window_start`,
        [asOf ?? null],
      );
      return run;
    });
  }

  stagePoiGuidePage(page: PoiGuidePage, cursor: string | null): Promise<void> {
    const items = page.items.map(({ author_id, progress }) => ({ author_id, progress }));
    if (cursor === '' || page.next_cursor === '' || (page.next_cursor !== null && page.next_cursor === cursor)
      || items.some(({ author_id, progress }, index) => !uuid.test(author_id) || !Number.isInteger(progress)
        || progress < 0 || progress > 2_147_483_647 || (index > 0 && items[index - 1]!.author_id >= author_id))) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }

    return this.database.transaction(async (client) => {
      const run = await lockRun(client, page.run_id);
      if (!run || run.published || run.as_of !== page.as_of || run.snapshot_day !== page.snapshot_day) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }

      const encoded = JSON.stringify(items);
      const { rows: [replay] } = await client.query<{ unchanged: boolean }>(
        `SELECT next_cursor IS NOT DISTINCT FROM $3::text AND items = $4::jsonb AS unchanged
         FROM social.poi_guide_pages WHERE run_id = $1 AND input_cursor = $2`,
        [page.run_id, cursor ?? '', page.next_cursor, encoded],
      );
      if (replay?.unchanged) {
        return;
      }
      if (replay || run.complete || run.next_cursor !== cursor) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }

      const { rowCount } = await client.query(
        `INSERT INTO social.poi_guide_pages (run_id, input_cursor, next_cursor, items)
         SELECT $1, $2, $3, $4 WHERE NOT EXISTS (
           SELECT FROM social.poi_guide_pages WHERE run_id = $1 AND input_cursor = $3
         ) AND NOT EXISTS (
           SELECT FROM social.poi_guide_progress WHERE run_id = $1 AND author_id >= $5::uuid
         )`,
        [page.run_id, cursor ?? '', page.next_cursor, encoded, items[0]?.author_id ?? null],
      );
      if (!rowCount) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      await client.query(
        `INSERT INTO social.poi_guide_progress (run_id, author_id, progress)
         SELECT $1, author_id, progress FROM jsonb_to_recordset($2::jsonb) AS item(author_id uuid, progress int)`,
        [page.run_id, encoded],
      );
      await client.query(
        `UPDATE social.poi_guide_runs SET next_cursor = $2, complete = $2::text IS NULL WHERE run_id = $1`,
        [page.run_id, page.next_cursor],
      );
    });
  }

  publishPoiGuideSnapshot(runId: string): Promise<boolean> {
    return this.database.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended(\'social.poi_guide:publish\', 0))');
      const run = await lockRun(client, runId);
      if (run?.published) {
        return true;
      }
      if (!run?.complete) {
        return false;
      }
      const { rows: [chain] } = await client.query<{ complete: boolean }>(
        `WITH RECURSIVE pages AS (
           SELECT next_cursor FROM social.poi_guide_pages WHERE run_id = $1 AND input_cursor = ''
           UNION
           SELECT page.next_cursor FROM social.poi_guide_pages page JOIN pages ON page.input_cursor = pages.next_cursor
           WHERE page.run_id = $1
         )
         SELECT EXISTS (SELECT FROM pages WHERE next_cursor IS NULL) AS complete`,
        [runId],
      );
      if (!chain?.complete) {
        return false;
      }
      const { rows: [previous] } = await client.query<{ run_id: string; snapshot_day: string }>(
        `SELECT run_id, to_char(snapshot_day, 'YYYY-MM-DD') AS snapshot_day FROM social.poi_guide_runs
         WHERE published_at IS NOT NULL ORDER BY snapshot_day DESC LIMIT 1`,
      );
      if (previous && previous.snapshot_day >= run.snapshot_day) {
        return false;
      }
      if (previous) {
        await client.query(
          `INSERT INTO social.poi_guide_corrections
             (run_id, author_id, previous_progress, progress, previous_grade, grade, calculated_at, reason)
           SELECT $1, coalesce(old.author_id, next.author_id), coalesce(old.progress, 0), coalesce(next.progress, 0),
             old.grade, next.grade, $3, 'daily_snapshot'
           FROM (SELECT * FROM social.poi_guide_progress WHERE run_id = $2) old
           FULL JOIN (SELECT * FROM social.poi_guide_progress WHERE run_id = $1) next USING (author_id)
           WHERE coalesce(old.progress, 0) <> coalesce(next.progress, 0)`,
          [runId, previous.run_id, run.as_of],
        );
        await client.query('DELETE FROM social.poi_guide_progress WHERE run_id = $1', [previous.run_id]);
      }
      await client.query(
        `INSERT INTO social.poi_guide_grants (author_id, achievement_code, grade, run_id, issued_at)
         SELECT progress.author_id, 'poi_guide', reached.grade, $1, $2
         FROM social.poi_guide_progress progress CROSS JOIN generate_series(1, progress.grade) reached(grade)
         WHERE progress.run_id = $1
         ON CONFLICT DO NOTHING`,
        [runId, run.as_of],
      );
      await client.query('UPDATE social.poi_guide_runs SET published_at = statement_timestamp() WHERE run_id = $1', [runId]);
      await client.query('DELETE FROM social.poi_guide_pages WHERE run_id = $1', [runId]);
      return true;
    });
  }

  readPoiGuideProgress(authorId: string): Promise<PoiGuideProgress | undefined> {
    return this.database.transaction(async (client) => {
      const { rows: [snapshot] } = await client.query<Omit<PoiGuideProgress, 'next_threshold'>>(
        `SELECT CASE WHEN published.snapshot_day = (statement_timestamp() AT TIME ZONE 'UTC')::date
           THEN 'current' ELSE 'stale' END AS state,
           coalesce(progress.progress, 0) AS progress, progress.grade,
           to_char(published.as_of AT TIME ZONE 'UTC', '${timestampFormat}') AS calculated_at
         FROM (SELECT run_id, snapshot_day, as_of FROM social.poi_guide_runs
           WHERE published_at IS NOT NULL ORDER BY snapshot_day DESC LIMIT 1) published
         LEFT JOIN social.poi_guide_progress progress ON progress.run_id = published.run_id AND progress.author_id = $1`,
        [authorId],
      );
      return snapshot && { ...snapshot, next_threshold: thresholds.find(threshold => threshold > snapshot.progress) ?? null };
    });
  }

  discardPoiGuideSnapshot(runId: string): Promise<void> {
    return this.database.transaction(async (client) => {
      await client.query('DELETE FROM social.poi_guide_runs WHERE run_id = $1 AND published_at IS NULL', [runId]);
    });
  }
}
