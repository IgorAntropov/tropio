import {
  expect,
  it,
} from 'vitest';
import { PoiGuideSocial } from '../src/social/poi-guide-social.js';
import type {
  PoiGuidePage,
  PoiGuideRun,
} from '../src/social/poi-guide-social.js';

const authorId = '697c84bd-7dde-4f06-908d-a966e4d8ed80';
const secondAuthorId = 'df93f4ac-4022-46f7-86c6-40a742b65df2';
const day = (number: number) => `2027-01-0${number}T00:00:00.000000Z`;

function fixture() {
  type StoredRun = PoiGuideRun & {
    next_cursor: string | null;
    complete: boolean;
    published: boolean;
    pages: Map<string, { next: unknown; digest: unknown }>;
    progress: number;
  };
  const runs = new Map<string, StoredRun>();
  const grants = new Map<number, string>();
  const corrections: number[][] = [];
  let published: StoredRun | undefined;

  async function query(sql: string, values: unknown[] = []): Promise<{ rows: unknown[]; rowCount?: number }> {
    const run = runs.get(String(values[0]));
    if (sql.includes('WITH target AS')) {
      const asOf = String(values[0]);
      const snapshot_day = asOf.slice(0, 10);
      if (published && published.snapshot_day >= snapshot_day) {
        return { rows: [] };
      }
      const target = {
        run_id: String(runs.size + 1),
        as_of: asOf,
        snapshot_day,
        window_start: day(Number(snapshot_day.at(-1)) - 1),
        next_cursor: null,
        complete: false,
        published: false,
        pages: new Map(),
        progress: 0,
      };
      runs.set(target.run_id, target);
      return { rows: [target] };
    }
    if (sql.includes('FOR UPDATE')) {
      return { rows: run ? [run] : [] };
    }
    if (sql.includes(' AS unchanged')) {
      const page = run!.pages.get(String(values[1]));
      return { rows: page ? [{ unchanged: page.next === values[2] && page.digest === values[3] }] : [] };
    }
    if (sql.startsWith('INSERT INTO social.poi_guide_pages')) {
      run!.pages.set(String(values[1]), { next: values[2], digest: values[3] });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO social.poi_guide_progress')) {
      const items = JSON.parse(String(values[1])) as PoiGuidePage['items'];
      run!.progress = items.find(item => item.author_id === authorId)?.progress ?? run!.progress;
    }
    else if (sql.startsWith('UPDATE social.poi_guide_runs SET next_cursor')) {
      run!.next_cursor = values[1] as string | null;
      run!.complete = values[1] === null;
    }
    else if (sql.includes('WITH RECURSIVE pages')) {
      expect(sql).toContain('JOIN pages ON page.input_cursor = pages.next_cursor');
      return { rows: [{ complete: run!.pages.has('') && run!.complete }] };
    }
    else if (sql.startsWith('SELECT run_id, to_char')) {
      return { rows: published ? [published] : [] };
    }
    else if (sql.startsWith('INSERT INTO social.poi_guide_corrections')) {
      expect(sql).toContain('FULL JOIN');
      corrections.push([published!.progress, run!.progress]);
    }
    else if (sql.startsWith('INSERT INTO social.poi_guide_grants')) {
      expect(sql).toContain('ON CONFLICT DO NOTHING');
      for (const [index, threshold] of [5, 20, 50].entries()) {
        if (run!.progress >= threshold && !grants.has(index + 1)) {
          grants.set(index + 1, run!.run_id);
        }
      }
    }
    else if (sql.startsWith('UPDATE social.poi_guide_runs SET published_at')) {
      run!.published = true;
      published = run;
    }
    else if (sql.includes('LEFT JOIN social.poi_guide_progress')) {
      if (!published) {
        return { rows: [] };
      }
      const progress = values[0] === authorId ? published.progress : 0;
      const grade = progress >= 5 ? 1 : null;
      return { rows: [{
        state: 'current',
        progress,
        grade,
        calculated_at: published.as_of,
      }] };
    }
    else if (!sql.startsWith('DELETE FROM') && !sql.includes('pg_advisory_xact_lock')) {
      throw new Error(`Unexpected SQL: ${sql}`);
    }
    return { rows: [] };
  }

  const database = {
    transaction: (callback: (client: { query: typeof query }) => Promise<unknown>) => callback({ query }),
  };
  const social = new PoiGuideSocial(database as unknown as ConstructorParameters<typeof PoiGuideSocial>[0]);
  function page(run: PoiGuideRun, progress: number | null, nextCursor: string | null = null): PoiGuidePage {
    return {
      run_id: run.run_id,
      as_of: run.as_of,
      snapshot_day: run.snapshot_day,
      items: progress === null ? [] : [{ author_id: authorId, progress }],
      next_cursor: nextCursor,
    };
  }
  return {
    social,
    page,
    grants,
    corrections,
  };
}

it('publishes 4 → 5 → 4 → 5 with one first award and keeps an absent author at zero', async () => {
  const { social, page, grants, corrections } = fixture();
  expect(await social.readPoiGuideProgress(authorId)).toBeUndefined();
  for (const [date, count, grade, next] of [[2, 4, null, 5], [3, 5, 1, 20], [4, 4, null, 5], [5, 5, 1, 20]] as const) {
    const run = (await social.startPoiGuideSnapshot(day(date)))!;
    await social.stagePoiGuidePage(page(run, count), null);
    await social.stagePoiGuidePage(page(run, count), null);
    expect(await social.publishPoiGuideSnapshot(run.run_id)).toBe(true);
    expect(await social.publishPoiGuideSnapshot(run.run_id)).toBe(true);
    expect(await social.readPoiGuideProgress(authorId)).toMatchObject({
      progress: count,
      grade,
      next_threshold: next,
    });
  }
  expect([...grants]).toEqual([[1, '2']]);
  expect(corrections).toEqual([[4, 5], [5, 4], [4, 5]]);
  expect(await social.readPoiGuideProgress(secondAuthorId)).toMatchObject({ progress: 0, grade: null, next_threshold: 5 });
  const empty = (await social.startPoiGuideSnapshot(day(6)))!;
  await social.stagePoiGuidePage(page(empty, null), null);
  expect(await social.publishPoiGuideSnapshot(empty.run_id)).toBe(true);
  expect(await social.readPoiGuideProgress(authorId)).toMatchObject({ progress: 0, grade: null });
  expect(corrections.at(-1)).toEqual([5, 0]);
});

it('preserves the published day when a staged attempt is incomplete, inconsistent or older', async () => {
  const { social, page, grants } = fixture();
  const old = (await social.startPoiGuideSnapshot(day(2)))!;
  const current = (await social.startPoiGuideSnapshot(day(3)))!;
  const duplicate = (await social.startPoiGuideSnapshot(day(3)))!;
  const incomplete = (await social.startPoiGuideSnapshot(day(4)))!;
  await social.stagePoiGuidePage(page(current, 4), null);
  expect(await social.publishPoiGuideSnapshot(current.run_id)).toBe(true);
  for (const superseded of [old, duplicate]) {
    await social.stagePoiGuidePage(page(superseded, 5), null);
    expect(await social.publishPoiGuideSnapshot(superseded.run_id)).toBe(false);
  }
  await expect(social.stagePoiGuidePage(page(incomplete, 5), 'unseen')).rejects.toThrow();
  await social.stagePoiGuidePage(page(incomplete, 5, 'next'), null);
  await expect(social.stagePoiGuidePage(page(incomplete, 4, 'next'), null)).rejects.toThrow();
  expect(await social.publishPoiGuideSnapshot(incomplete.run_id)).toBe(false);
  expect(await social.readPoiGuideProgress(authorId)).toMatchObject({ progress: 4, grade: null });
  expect(grants.size).toBe(0);
  await social.stagePoiGuidePage({
    ...page(incomplete, null),
    items: [{ author_id: secondAuthorId, progress: 2 }],
  }, 'next');
  expect(await social.publishPoiGuideSnapshot(incomplete.run_id)).toBe(true);
  expect(await social.readPoiGuideProgress(authorId)).toMatchObject({ progress: 5, grade: 1 });
  expect([...grants]).toEqual([[1, incomplete.run_id]]);
});
