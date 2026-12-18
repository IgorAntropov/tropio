import {
  expect,
  it,
  vi,
} from 'vitest';
import { PlaceExpertGeo } from '../src/geo/pois/place-expert-geo.js';
import { BffProblem } from '../src/http/bff-problem.js';
import { PlaceExpertRefreshWorker } from '../src/profile/place-expert-refresh-worker.js';
import { PlaceExpertSocial } from '../src/social/place-expert-social.js';
import {
  actor,
  categoryId,
  geoPool,
  json,
  moderator,
  send,
  server,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
} from './geo-http-fixture.js';

type Publication = {
  poi_id: string;
  workflow_revision_id: string;
  has_publication: boolean;
};

const publicationPath = (poiId: string) => `/pois/${poiId}/publication`;
const composeSqlPath = '../migrations/compose-sql.mjs';

async function firstGradeGrants(authorId: string) {
  const { rows: [database] } = await geoPool.query<{ name: string }>('SELECT current_database() AS name');
  if (!database || !/^tropio_poi_expert_test_[0-9a-f]{16}$/u.test(database.name)
    || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u.test(authorId)) {
    throw new Error('Grant verification requires the temporary place expert test database and a valid author UUID');
  }
  const { composeSql } = await import(composeSqlPath) as {
    composeSql(sql: string, options: { database: string }): string;
  };
  return composeSql(`COPY (SELECT count(*) FROM social.poi_expert_grants
    WHERE author_id = '${authorId}'::uuid AND achievement_code = 'poi_expert' AND grade = 1) TO STDOUT;`,
  { database: database.name });
}

async function publishPlace(author: Actor, name: string, lon: number) {
  const body = { name, category_id: categoryId, position: { lon, lat: 54.2 } };
  const { poi_id } = await json<Poi>(await send('POST', '/pois', author, { ...body, visibility: 'private' }), 201);
  const draft = await json<Publication>(await send('PUT', publicationPath(poi_id), author, {
    ...body,
    description: null,
    workflow_revision_id: null,
  }), 200);
  return approvePlace(author, draft);
}

async function approvePlace(author: Actor, draft: Publication) {
  const pending = await json<Publication>(await send('POST', `${publicationPath(draft.poi_id)}/submit`, author, {
    workflow_revision_id: draft.workflow_revision_id,
  }), 200);
  const approved = await json<Publication>(await send('POST', `${publicationPath(draft.poi_id)}/decide`, moderator, {
    workflow_revision_id: pending.workflow_revision_id,
    decision: 'approved',
  }), 200);
  expect(approved.has_publication).toBe(true);
  return approved;
}

function visitorOverviews(author: Actor) {
  return Promise.all([
    send('GET', `/users/${author.id}/overview`).then(response => json<Record<string, unknown>>(response, 200)),
    send('GET', `/me/visiting/${author.id}`, visitor)
      .then(response => json<{ overview: Record<string, unknown> }>(response, 200))
      .then(result => result.overview),
  ]);
}

it('omits the grade in the first visitor responses after withdrawing the third place while Social still has grade I', async () => {
  const author = await actor();
  const geo = server.app.get(PlaceExpertGeo);
  const social = server.app.get(PlaceExpertSocial);
  const worker = server.app.get(PlaceExpertRefreshWorker);
  const refresh = worker.refreshPending.bind(worker);
  const paused = vi.spyOn(worker, 'refreshPending').mockResolvedValue(undefined);
  const ownerOverview = () => send('GET', '/me/overview', author).then(response => json(response, 200));
  const awarded = { code: 'poi_expert', grade: 1 };

  try {
    await refresh();
    await publishPlace(author, 'Каменная обсерватория', 72.1);
    await publishPlace(author, 'Старый лесной мост', 72.2);
    const third = await publishPlace(author, 'Дозорная башня у берега', 72.3);
    await refresh();
    const saved = await social.readPlaceExpertProgress(author.id);
    expect(saved).toMatchObject({ progress: 3, grade: 1 });
    expect(await firstGradeGrants(author.id)).toBe('1');
    expect(await ownerOverview()).toMatchObject({
      poi_expert_progress: {
        ...awarded,
        state: 'current',
        progress: 3,
        next_threshold: 10,
      },
    });
    const before = await visitorOverviews(author);
    for (const overview of before) {
      expect(overview.poi_expert).toEqual(awarded);
      expect(overview).not.toHaveProperty('poi_expert_progress');
    }

    using failedRead = vi.spyOn(geo, 'readPlaceExpertCount').mockRejectedValueOnce(new BffProblem('DEPENDENCY_UNAVAILABLE'));
    const degraded = await json<Record<string, unknown>>(await send('GET', `/users/${author.id}/overview`), 200);
    expect(degraded).not.toHaveProperty('poi_expert');
    expect(degraded).toMatchObject({ trips: before[0].trips, rating: before[0].rating, achievements: before[0].achievements });
    expect(failedRead).toHaveBeenCalledWith(author.id);

    const withdrawal = await json<Publication>(await send('POST', `${publicationPath(third.poi_id)}/withdraw`, author, {
      workflow_revision_id: third.workflow_revision_id,
    }), 200);
    expect(withdrawal.has_publication).toBe(false);
    const immediately = await visitorOverviews(author);
    for (const overview of immediately) {
      expect(overview).not.toHaveProperty('poi_expert');
      expect(overview).not.toHaveProperty('poi_expert_progress');
      expect(JSON.stringify(overview)).not.toContain(third.poi_id);
    }
    expect(await geo.readPlaceExpertCount(author.id)).toMatchObject({ eligible_count: 2 });
    expect(await social.readPlaceExpertProgress(author.id)).toEqual(saved);
    expect(await ownerOverview()).toMatchObject({
      poi_expert_progress: {
        ...awarded,
        state: 'stale',
        progress: 3,
        next_threshold: 10,
      },
    });

    await refresh();
    expect(await ownerOverview()).toMatchObject({
      poi_expert_progress: {
        code: 'poi_expert',
        state: 'current',
        progress: 2,
        grade: null,
        next_threshold: 3,
      },
    });
    await approvePlace(author, withdrawal);
    expect(await geo.readPlaceExpertCount(author.id)).toMatchObject({ eligible_count: 3 });
    await refresh();
    expect(await social.readPlaceExpertProgress(author.id)).toMatchObject({ progress: 3, grade: 1 });
    expect(await firstGradeGrants(author.id)).toBe('1');
  }
  finally {
    paused.mockRestore();
  }
}, 30_000);
