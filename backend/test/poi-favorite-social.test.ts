import {
  expect,
  it,
} from 'vitest';
import { PoiFavoriteSocial } from '../src/social/poi-favorite-social.js';

const authorId = '697c84bd-7dde-4f06-908d-a966e4d8ed80';
const calculatedAt = '2026-12-17T10:05:00.000Z';

function fixture() {
  let reactionVersion = '0';
  let snapshot: Record<string, unknown> | undefined;
  const grants = new Map<number, string>();
  const corrections: unknown[][] = [];
  const acknowledgements: unknown[] = [];

  async function query(sql: string, values: unknown[] = []): Promise<{ rows: unknown[] }> {
    if (sql.includes(' AS reaction_version,')) {
      return { rows: [{ reaction_version: reactionVersion, calculated_at: new Date(calculatedAt) }] };
    }
    if (sql.includes('FROM social.poi_favorite_progress')) {
      return { rows: snapshot ? [snapshot] : [] };
    }
    if (sql.startsWith('INSERT INTO social.poi_favorite_progress')) {
      const [, geoVersion, version, progress, grade, timestamp] = values;
      snapshot = {
        geo_version: geoVersion,
        reaction_version: version,
        progress,
        grade,
        calculated_at: new Date(String(timestamp)),
      };
    }
    else if (sql.startsWith('INSERT INTO social.poi_favorite_grants')) {
      expect(sql).toContain('ON CONFLICT DO NOTHING');
      const [, reached, , version] = values;
      for (const grade of reached as number[]) {
        if (!grants.has(grade)) {
          grants.set(grade, String(version));
        }
      }
    }
    else if (sql.startsWith('INSERT INTO social.poi_favorite_corrections')) {
      corrections.push(values);
    }
    else if (sql.startsWith('UPDATE social.poi_favorite_sources')) {
      expect(values[1]).toBe(reactionVersion);
      acknowledgements.push(values[1]);
    }
    else if (!sql.startsWith('SET TRANSACTION') && !sql.includes('pg_advisory_xact_lock')) {
      throw new Error(`Unexpected SQL: ${sql}`);
    }
    return { rows: [] };
  }

  const database = {
    transaction: (callback: (client: { query: typeof query }) => Promise<unknown>) => callback({ query }),
  };
  const social = new PoiFavoriteSocial(database as unknown as ConstructorParameters<typeof PoiFavoriteSocial>[0]);
  function apply(progress: number, version: string, geoVersion = '12') {
    return social.applyPoiFavoriteSnapshot({
      author_id: authorId,
      geo_version: geoVersion,
      reaction_version: version,
      progress,
      calculated_at: calculatedAt,
    });
  }
  return {
    social,
    apply,
    grants,
    corrections,
    acknowledgements,
    setVersion(version: string) {
      reactionVersion = version;
    },
  };
}

it('keeps one first grant through 9 → 10 → 9 → 10 using the Social persistence service', async () => {
  const { social, apply, grants, corrections, acknowledgements, setVersion } = fixture();
  for (const [progress, version, grade, nextThreshold] of [
    [9, '20', null, 10], [10, '21', 1, 50], [9, '22', null, 10], [10, '23', 1, 50],
  ] as const) {
    setVersion(version);
    expect(await apply(progress, version)).toBe(true);
    expect((await social.readPoiFavoriteProgress(authorId)).snapshot).toMatchObject({
      progress,
      grade,
      next_threshold: nextThreshold,
    });
  }
  expect(await apply(10, '23')).toBe(true);
  expect([...grants]).toEqual([[1, '21']]);
  expect(corrections.map(values => values.slice(5, 9))).toEqual([
    [9, 10, null, 1], [10, 9, 1, null], [9, 10, null, 1],
  ]);
  expect(acknowledgements).toEqual(['20', '21', '22', '23', '23']);
});

it('rejects older Geo and reaction versions without replacing progress or acknowledging new work', async () => {
  const { social, apply, grants, acknowledgements, setVersion } = fixture();
  setVersion('20');
  expect(await apply(9, '20')).toBe(true);
  setVersion('21');
  expect(await apply(10, '20', '13')).toBe(false);
  expect(await apply(10, '21', '11')).toBe(false);
  expect((await social.readPoiFavoriteProgress(authorId)).snapshot?.progress).toBe(9);
  expect(grants.size).toBe(0);
  expect(acknowledgements).toEqual(['20']);
});
