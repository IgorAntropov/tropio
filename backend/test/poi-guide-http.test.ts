import assert from 'node:assert/strict';
import {
  afterAll,
  expect,
  it,
  vi,
} from 'vitest';
import { PoiGuideRefreshWorker } from '../src/profile/poi-guide-refresh-worker.js';
import { PoiTripUseCountRefreshWorker } from '../src/profile/poi-trip-use-count-refresh-worker.js';
import { PoiGuideSocial } from '../src/social/poi-guide-social.js';
import {
  actor,
  categoryId,
  draftBody,
  geoPool,
  json,
  moderator,
  routePath,
  send,
  server,
} from './geo-http-fixture.js';
import type {
  Actor,
  Trip,
} from './geo-http-fixture.js';

type Publication = { poi_id: string; workflow_revision_id: string; has_publication: boolean };
type Clock = { baseline: string; begin: string; before: string; threshold: string; removal: string; absent: string; reopened: string; restored: string };
type OwnOverview = { poi_guide_progress: unknown };

const composeSqlPath = '../migrations/compose-sql.mjs';
const closedTitle = 'Закрытая поездка маяк-9147';
const closedPoints = [{ lat: 56.456789, lon: 84.876543 }, { lat: 56.458765, lon: 84.881234 }];
const guideAutoRefresh = vi.spyOn(PoiGuideRefreshWorker.prototype, 'onApplicationBootstrap').mockImplementation(() => {});
const intervalPruning = vi.spyOn(PoiTripUseCountRefreshWorker.prototype, 'onApplicationBootstrap').mockImplementation(() => {});

afterAll(() => {
  guideAutoRefresh.mockRestore();
  intervalPruning.mockRestore();
});

function uuid(value: string) {
  assert.match(value, /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u);
  return `'${value}'::uuid`;
}

function instant(value: string) {
  assert.match(value, /^\d{4}(?:-\d\d){2}T\d\d(?::\d\d){2}\.\d{6}Z$/u);
  return `'${value}'::timestamptz`;
}

async function fixtureDatabase() {
  const { rows: [database] } = await geoPool.query<{ name: string }>('SELECT current_database() AS name');
  assert.match(database?.name ?? '', /^tropio_poi_guide_test_[0-9a-f]{16}$/u);
  const { composeSql } = await import(composeSqlPath) as {
    composeSql(sql: string, options: { database: string; transaction: boolean }): string;
  };
  return (sql: string) => composeSql(sql, { database: database!.name, transaction: true });
}

async function fixtureClock() {
  const { rows: [row] } = await geoPool.query<{ clock: Clock }>(
    `WITH cutoff AS (SELECT date_trunc('day', clock_timestamp(), 'UTC') AS utc_day),
     instants (key, value) AS (
       SELECT 'baseline', utc_day - interval '144 hours' FROM cutoff UNION ALL
       SELECT 'begin', utc_day - interval '72 hours' FROM cutoff UNION ALL
       SELECT 'before', utc_day - interval '48 hours 1 microsecond' FROM cutoff UNION ALL
       SELECT 'threshold', utc_day - interval '48 hours' FROM cutoff UNION ALL
       SELECT 'removal', utc_day - interval '47 hours' FROM cutoff UNION ALL
       SELECT 'absent', utc_day - interval '24 hours' FROM cutoff UNION ALL
       SELECT 'reopened', utc_day - interval '24 hours' + interval '1 microsecond' FROM cutoff UNION ALL
       SELECT 'restored', utc_day + interval '1 microsecond' FROM cutoff
     )
     SELECT jsonb_object_agg(key, to_char(value AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) AS clock FROM instants`,
  );
  return row!.clock;
}

async function publishPlace(author: Actor, name: string, lon: number) {
  const body = { name, category_id: categoryId, position: { lon, lat: 54.2 } };
  const { poi_id } = await json<Publication>(await send('POST', '/pois', author, { ...body, visibility: 'private' }), 201);
  const path = `/pois/${poi_id}/publication`;
  const draft = await json<Publication>(await send('PUT', path, author, {
    ...body,
    description: null,
    workflow_revision_id: null,
  }), 200);
  const pending = await json<Publication>(await send('POST', `${path}/submit`, author, {
    workflow_revision_id: draft.workflow_revision_id,
  }), 200);
  const approved = await json<Publication>(await send('POST', `${path}/decide`, moderator, {
    workflow_revision_id: pending.workflow_revision_id,
    decision: 'approved',
  }), 200);
  expect(approved.has_publication).toBe(true);
  return poi_id;
}

async function attach(editor: Actor, tripId: string, placeId: string) {
  expect((await send('PUT', `/trips/${tripId}/pois/${placeId}`, editor)).status).toBe(204);
}

async function addFriend(owner: Actor, friend: Actor) {
  const { state } = await json<{ state: string }>(await send('PUT', `/me/friend-requests/with/${friend.id}`, owner), 200);
  expect(state).toBe('sent');
  const { items } = await json<{ items: { request_id: string }[] }>(await send('GET', '/me/friends?kind=incoming', friend), 200);
  expect(items).toHaveLength(1);
  expect((await send('POST', `/me/friend-requests/${items[0]!.request_id}/accept`, friend)).status).toBe(204);
}

it('counts 4 → 5 → 4 → 5 from full UTC snapshots and exposes no details of a closed trip', async () => {
  const worker = server.app.get(PoiGuideRefreshWorker);
  const sql = await fixtureDatabase();
  const clock = await fixtureClock();
  const [author, first, second, third, fourth, fifth, friend, stranger] = await Promise.all([
    actor(), actor(), actor(), actor(), actor(), actor(), actor(), actor(),
  ]);
  const initial = await json<OwnOverview>(await send('GET', '/me/overview', author), 200);
  expect(initial.poi_guide_progress).toEqual({
    code: 'poi_guide',
    state: 'pending',
    progress: null,
    grade: null,
    next_threshold: null,
    calculated_at: null,
  });
  const firstPlace = await publishPlace(author, 'Площадка у долины', 72.21);
  const secondPlace = await publishPlace(author, 'Береговый уступ', 73.11);
  const contributions = await Promise.all([first, second, third, fourth, fifth].map(async (editor, index) => {
    const title = editor === fifth ? closedTitle : `Зачётная поездка ${index + 1}`;
    const { trip_id, trip_revision_id, days } = await json<Trip>(await send('POST', '/trips', editor, { title }), 201);
    if (editor === fifth) {
      const withRoute = await json<Trip>(await send('PUT', `/days/${days[0]!.day_id}/route`, editor, { trip_revision_id }), 200);
      await json(await send('PUT', routePath(withRoute), editor, draftBody(closedPoints, ['foot'])), 200);
    }
    await attach(editor, trip_id, index % 2 === 0 ? firstPlace : secondPlace);
    return trip_id;
  }));
  const closedTripId = contributions[4]!;
  await attach(fourth, contributions[3]!, firstPlace);
  await addFriend(author, friend);
  expect((await send('GET', `/trips/${closedTripId}/draft`, author)).status).toBe(404);

  const tripIds = contributions.map(uuid).join(', ');
  const privateTrip = uuid(closedTripId);
  const privateLink = `(trip_id, poi_id) = (${privateTrip}, ${uuid(firstPlace)})`;
  const baseline = instant(clock.baseline);
  sql(`UPDATE platform.poi_integrity_settings SET cutover_at = ${baseline};
    UPDATE geo.poi_guide_rule_start SET starts_at = ${baseline};
    UPDATE geo.poi_guide_place_periods SET eligible_from = ${baseline}
      WHERE author_id = ${uuid(author.id)} AND eligible_until IS NULL;
    UPDATE travel.poi_trip_ready_intervals SET ready_from = ${baseline} WHERE trip_id IN (${tripIds});
    UPDATE geo.poi_trip_visibility_intervals
      SET visible_from = CASE WHEN trip_id = ${privateTrip} THEN ${instant(clock.begin)} ELSE ${baseline} END
      WHERE trip_id IN (${tripIds}) AND visible_until IS NULL;`);

  const firstGradeGrants = () => sql(`COPY (SELECT count(*) FROM social.poi_guide_grants
    WHERE author_id = ${uuid(author.id)} AND achievement_code = 'poi_guide' AND grade = 1) TO STDOUT;`);
  const privateValues = [closedTripId, closedTitle, fifth.id, ...closedPoints.flatMap(({ lat, lon }) => [String(lat), String(lon)])];
  const assertPrivateTripHidden = (body: object) => {
    const payload = JSON.stringify(body);
    for (const value of privateValues) {
      expect(payload).not.toContain(value);
    }
  };
  async function checkSnapshot(asOf: string, progress: number, grade: 1 | null, grants: number) {
    expect(await worker.refresh(asOf)).toBe(true);
    const response = await send('GET', '/me/overview', author);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toMatch(/\bCookie\b/i);
    const body = await json<OwnOverview>(response, 200);
    expect(body.poi_guide_progress).toEqual({
      code: 'poi_guide',
      state: asOf.slice(0, 10) === new Date().toISOString().slice(0, 10) ? 'current' : 'stale',
      progress,
      grade,
      next_threshold: grade ? 20 : 5,
      calculated_at: asOf,
    });
    assertPrivateTripHidden(body);
    expect(firstGradeGrants()).toBe(String(grants));
  }

  await checkSnapshot(clock.before, 4, null, 0);
  await checkSnapshot(clock.threshold, 5, 1, 1);
  const awardedRun = sql(`COPY (SELECT run_id FROM social.poi_guide_runs
    WHERE as_of = ${instant(clock.threshold)} AND published_at IS NOT NULL) TO STDOUT;`);
  const guide = server.app.get(PoiGuideSocial);
  expect(await Promise.all([
    guide.publishPoiGuideSnapshot(awardedRun), guide.publishPoiGuideSnapshot(awardedRun),
  ])).toEqual([true, true]);
  expect(await worker.refresh(clock.threshold)).toBe(false);
  expect(firstGradeGrants()).toBe('1');

  await geoPool.query('INSERT INTO geo.trip_poi_hides (trip_id, poi_id) VALUES ($1, $2)', [closedTripId, firstPlace]);
  sql(`UPDATE geo.poi_trip_visibility_intervals SET visible_until = ${instant(clock.removal)} WHERE ${privateLink} AND visible_until IS NOT NULL;`);
  await checkSnapshot(clock.absent, 4, null, 1);

  await attach(fifth, closedTripId, firstPlace);
  sql(`UPDATE geo.poi_trip_visibility_intervals SET visible_from = ${instant(clock.reopened)} WHERE ${privateLink} AND visible_until IS NULL;`);
  await checkSnapshot(clock.restored, 5, 1, 1);
  expect(await worker.refresh(clock.restored)).toBe(false);
  expect(await worker.refresh(clock.before)).toBe(false);
  expect(firstGradeGrants()).toBe('1');

  const publicResponses = await Promise.all([
    send('GET', `/users/${author.id}/overview`),
    send('GET', `/users/${author.id}/overview`, friend),
    send('GET', `/users/${author.id}/overview`, stranger),
    ...[friend, stranger, author].map(viewer => send('GET', `/me/visiting/${author.id}`, viewer)),
  ]);
  for (const response of publicResponses) {
    const body = await json<object>(response, 200);
    expect(JSON.stringify(body)).not.toContain('poi_guide');
    assertPrivateTripHidden(body);
  }
}, 60_000);
