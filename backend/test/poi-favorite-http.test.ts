import {
  expect,
  it,
  vi,
} from 'vitest';
import { PoiFavoriteRefreshWorker } from '../src/profile/poi-favorite-refresh-worker.js';
import {
  actor,
  categoryId,
  geoPool,
  json,
  moderator,
  send,
  server,
} from './geo-http-fixture.js';
import type { Actor } from './geo-http-fixture.js';

type Publication = {
  poi_id: string;
  workflow_revision_id: string;
  has_publication: boolean;
};

const publicationPath = (poiId: string) => `/pois/${poiId}/publication`;
const composeSqlPath = '../migrations/compose-sql.mjs';

async function firstGradeGrants(authorId: string) {
  const { rows: [database] } = await geoPool.query<{ name: string }>('SELECT current_database() AS name');
  if (!database || !/^tropio_poi_favorite_test_[0-9a-f]{16}$/u.test(database.name)
    || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u.test(authorId)) {
    throw new Error('Grant verification requires the temporary POI favorite test database and a valid author UUID');
  }
  const { composeSql } = await import(composeSqlPath) as {
    composeSql(sql: string, options: { database: string }): string;
  };
  return composeSql(`COPY (SELECT count(*) FROM social.poi_favorite_grants
    WHERE author_id = '${authorId}'::uuid AND achievement_code = 'poi_favorite' AND grade = 1) TO STDOUT;`,
  { database: database.name });
}

async function publishPlace(author: Actor, name: string, lon: number) {
  const body = { name, category_id: categoryId, position: { lon, lat: 54.2 } };
  const { poi_id } = await json<{ poi_id: string }>(await send('POST', '/pois', author, { ...body, visibility: 'private' }), 201);
  const draft = await json<Publication>(await send('PUT', publicationPath(poi_id), author, {
    ...body,
    description: null,
    workflow_revision_id: null,
  }), 200);
  const pending = await json<Publication>(await send('POST', `${publicationPath(poi_id)}/submit`, author, {
    workflow_revision_id: draft.workflow_revision_id,
  }), 200);
  const approved = await json<Publication>(await send('POST', `${publicationPath(poi_id)}/decide`, moderator, {
    workflow_revision_id: pending.workflow_revision_id,
    decision: 'approved',
  }), 200);
  expect(approved.has_publication).toBe(true);
  const { position_revision_id } = await json<{ position_revision_id: string }>(
    await send('GET', `/pois/${poi_id}/discussion`), 200,
  );
  return `/pois/${poi_id}/like?position_revision_id=${position_revision_id}`;
}

it('counts 9 → 10 → 9 → 10 through real reactions with one first award and private progress', async ({ onTestFinished }) => {
  const worker = server.app.get(PoiFavoriteRefreshWorker);
  const refresh = worker.refreshPending.bind(worker);
  const paused = vi.spyOn(worker, 'refreshPending').mockResolvedValue(undefined);
  onTestFinished(() => {
    paused.mockRestore();
  });
  await refresh();
  const author = await actor();
  const travelers: Actor[] = [];
  for (let index = 0; index < 5; index++) {
    travelers.push(await actor());
  }
  const ownerOverview = async () => {
    const response = await send('GET', '/me/overview', author);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toContain('Cookie');
    const result = await json<{ poi_favorite_progress: Record<string, unknown> }>(response, 200);
    return result.poi_favorite_progress;
  };
  const expectCurrent = async (progress: number, grade: 1 | null, nextThreshold: number) => {
    await refresh();
    expect(await ownerOverview()).toMatchObject({
      code: 'poi_favorite',
      state: 'current',
      progress,
      grade,
      next_threshold: nextThreshold,
    });
  };

  const first = await publishPlace(author, 'Тихий берег', 72.1);
  const second = await publishPlace(author, 'Старая переправа', 72.2);
  const third = await publishPlace(author, 'Лесной источник', 72.3);
  for (const traveler of travelers) {
    await json(await send('PUT', first, traveler), 200);
  }
  for (const traveler of travelers.slice(0, 4)) {
    await json(await send('PUT', second, traveler), 200);
  }
  await json(await send('PUT', third, author), 200);
  await expectCurrent(9, null, 10);
  expect(await firstGradeGrants(author.id)).toBe('0');

  const voter = travelers[4]!;
  await Promise.all([send('PUT', third, voter), send('PUT', third, voter)].map(async pending => json(await pending, 200)));
  expect(await ownerOverview()).toMatchObject({ state: 'stale', progress: 9, grade: null });
  await expectCurrent(10, 1, 50);
  expect(await firstGradeGrants(author.id)).toBe('1');

  await json(await send('DELETE', third, voter), 200);
  await json(await send('DELETE', third, voter), 200);
  await expectCurrent(9, null, 10);
  expect(await firstGradeGrants(author.id)).toBe('1');

  await json(await send('PUT', third, voter), 200);
  await expectCurrent(10, 1, 50);
  await expectCurrent(10, 1, 50);
  expect(await firstGradeGrants(author.id)).toBe('1');

  const guest = await json(await send('GET', `/users/${author.id}/overview`), 200);
  const visitor = await json<{ overview: unknown }>(await send('GET', `/me/visiting/${author.id}`, voter), 200);
  const self = await json<{ overview: unknown }>(await send('GET', `/me/visiting/${author.id}`, author), 200);
  for (const response of [guest, visitor.overview, self.overview]) {
    expect(response).not.toHaveProperty('poi_favorite_progress');
    expect(response).not.toHaveProperty('poi_favorite');
  }
}, 60_000);
