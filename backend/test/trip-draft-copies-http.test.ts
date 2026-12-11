import { randomUUID } from 'node:crypto';
import process from 'node:process';
import {
  afterAll,
  expect,
  it,
} from 'vitest';
import { TravelDatabase } from '../src/travel/travel-database.js';
import { TripDraftCopies } from '../src/travel/trip-draft-copies.js';

const databaseUrl = process.env.TROPIO_TRAVEL_TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('Provide an isolated Travel test database');
}
const database = new TravelDatabase(databaseUrl);
const copies = new TripDraftCopies(database);

afterAll(() => database.onModuleDestroy());

const editor = () => ({ userId: randomUUID(), confirmSession: async () => {} });

async function createSource(ownerId: string) {
  const tripId = randomUUID();
  const tripRevision = randomUUID();
  const routeId = randomUUID();
  const coverId = randomUUID();
  await database.transaction(async (client) => {
    await client.query(
      `INSERT INTO travel.trips (id, owner_user_id, created_by_user_id, title, description, visibility, trip_revision_id,
                                 start_date, end_date, timezone, difficulty, participation_rules, free_capacity, admission_mode)
       VALUES ($1, $2, $2, 'Путешествие', 'Описание', 'public', $3, DATE '2026-12-10', DATE '2026-12-11',
               'Asia/Tomsk', 'Средняя', 'Старые правила', 5, 'open')`,
      [tripId, ownerId, tripRevision],
    );
    await client.query(
      `INSERT INTO travel.trip_days (trip_id, position, local_date, description, notes)
       VALUES ($1, 1, DATE '2026-12-10', 'Описание первого дня', 'Заметки первого дня'),
              ($1, 2, DATE '2026-12-11', NULL, 'Заметки второго дня')`, [tripId],
    );
    await client.query(
      `INSERT INTO travel.routes (id, trip_id, trip_day_id, title, geometry_status)
       SELECT $2, trip_id, id, 'Маршрут дня', 'ready' FROM travel.trip_days WHERE trip_id = $1 AND position = 1`,
      [tripId, routeId],
    );
    await client.query(
      `INSERT INTO travel.trip_equipment (trip_id, position, label, required)
       VALUES ($1, 1, 'Налобный фонарь', true), ($1, 2, 'Термос', false)`, [tripId],
    );
    await client.query(
      `INSERT INTO travel.trip_covers (id, trip_id, content_type, bytes, uploaded_by_user_id)
       VALUES ($1, $2, 'image/png', decode('01', 'hex'), $3)`, [coverId, tripId, ownerId],
    );
    await client.query('UPDATE travel.trips SET cover_id = $2 WHERE id = $1', [tripId, coverId]);
  });
  return {
    tripId,
    tripRevision,
    routeId,
    coverId,
  };
}

async function persistedTrip(tripId: string) {
  return database.transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT title, description, visibility, publication_id, start_date, end_date, timezone, difficulty,
              participation_rules, free_capacity, admission_mode, cover_id,
              (SELECT jsonb_agg(jsonb_build_array(d.position, d.local_date, d.description, d.notes, r.title, r.geometry_status)
                                ORDER BY d.position)
               FROM travel.trip_days d LEFT JOIN travel.routes r ON (r.trip_id, r.trip_day_id) = (d.trip_id, d.id)
               WHERE d.trip_id = t.id) AS days,
              (SELECT jsonb_agg(jsonb_build_array(e.label, e.required) ORDER BY e.position)
               FROM travel.trip_equipment e WHERE e.trip_id = t.id) AS equipment
       FROM travel.trips t WHERE id = $1`, [tripId],
    );
    return rows[0];
  });
}

it('materializes the complete private copy once only after the registered routes are confirmed', async () => {
  const owner = editor();
  const source = await createSource(owner.userId);
  const input = { trip_revision_id: source.tripRevision, include_photos: true };
  const key = randomUUID();
  const [reservation, retry] = await Promise.all([
    copies.reserve(owner, source.tripId, key, input),
    copies.reserve(owner, source.tripId, key, input),
  ]);
  expect(reservation).toEqual(retry);
  expect(reservation.routes).toEqual([{ sourceRouteId: source.routeId, targetRouteId: expect.any(String), dayNumber: 1 }]);
  expect(await persistedTrip(reservation.tripId)).toBeUndefined();
  await expect(copies.reserve(editor(), source.tripId, key, input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(copies.reserve(owner, source.tripId, key, { ...input, include_photos: false }))
    .rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });

  const scope = {
    actorId: owner.userId,
    operationId: reservation.operationId,
    sourceTripId: source.tripId,
    targetTripId: reservation.tripId,
    routes: reservation.routes,
    includePhotos: true,
  };
  await expect(copies.assertAccess(scope)).resolves.toBeUndefined();
  await expect(copies.assertAccess({ ...scope, routes: [] })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(copies.assertAccess({ ...scope, includePhotos: false })).rejects.toMatchObject({ code: 'NOT_FOUND' });

  const geo = {
    routes: [{ targetRouteId: reservation.routes[0]!.targetRouteId, routeRevisionId: randomUUID(), geometryStatus: 'ready' as const }],
    omittedPoiCount: 1,
    copiedPhotoCount: 2,
    omittedPhotoCount: 3,
    ferryDayNumbers: [1],
  };
  await expect(copies.finish(owner, reservation, { ...geo, routes: [] })).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  expect(await persistedTrip(reservation.tripId)).toBeUndefined();
  const [result, replay] = await Promise.all([
    copies.finish(owner, reservation, geo),
    copies.finish(owner, reservation, geo),
  ]);
  expect(result).toEqual({
    trip_id: reservation.tripId,
    omitted_poi_count: 1,
    copied_photo_count: 2,
    omitted_photo_count: 3,
    cover_copied: true,
    cover_omitted: false,
    ferry_day_numbers: [1],
  });
  expect(replay).toEqual(result);
  expect(await persistedTrip(result.trip_id)).toEqual({
    title: 'Копия · Путешествие',
    description: 'Описание',
    visibility: 'private',
    publication_id: null,
    start_date: null,
    end_date: null,
    timezone: 'Asia/Tomsk',
    difficulty: 'Средняя',
    participation_rules: null,
    free_capacity: null,
    admission_mode: 'request',
    cover_id: expect.any(String),
    days: [[1, null, 'Описание первого дня', 'Заметки первого дня', 'Маршрут дня', 'ready'], [2, null, null, 'Заметки второго дня', null, null]],
    equipment: [['Налобный фонарь', true], ['Термос', false]],
  });
  await database.transaction(async (client) => {
    const cover = await client.query('SELECT id, uploaded_by_user_id FROM travel.trip_covers WHERE trip_id = $1', [reservation.tripId]);
    expect(cover.rows).toEqual([{ id: expect.any(String), uploaded_by_user_id: owner.userId }]);
    expect(cover.rows[0]!.id).not.toBe(source.coverId);
    await client.query('UPDATE travel.trips SET trip_revision_id = gen_random_uuid() WHERE id = $1', [source.tripId]);
  });
  expect((await copies.reserve(owner, source.tripId, key, input)).result).toEqual(result);
  await database.transaction(client => client.query('UPDATE travel.trips SET archived_at = now() WHERE id = $1', [result.trip_id]));
  await expect(copies.reserve(owner, source.tripId, key, input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

it('keeps the reserved draft invisible if the saved source revision changes', async () => {
  const owner = editor();
  const source = await createSource(owner.userId);
  const input = { trip_revision_id: source.tripRevision, include_photos: false };
  const key = randomUUID();
  const reservation = await copies.reserve(owner, source.tripId, key, input);
  await database.transaction(client => client.query('UPDATE travel.trips SET trip_revision_id = gen_random_uuid() WHERE id = $1', [source.tripId]));
  await expect(copies.finish(owner, reservation, {
    routes: [],
    omittedPoiCount: 0,
    copiedPhotoCount: 0,
    omittedPhotoCount: 0,
    ferryDayNumbers: [],
  })).rejects.toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });
  expect(await persistedTrip(reservation.tripId)).toBeUndefined();
});

it('skips unavailable ownership evidence for legacy covers', async () => {
  const owner = editor();
  const source = await createSource(owner.userId);
  await database.transaction(async (client) => {
    const { rows: [cover] } = await client.query(
      `INSERT INTO travel.trip_covers (trip_id, content_type, bytes)
       VALUES ($1, 'image/png', decode('02', 'hex')) RETURNING id`, [source.tripId],
    );
    await client.query('UPDATE travel.trips SET cover_id = $2 WHERE id = $1', [source.tripId, cover.id]);
  });
  const reservation = await copies.reserve(owner, source.tripId, randomUUID(), {
    trip_revision_id: source.tripRevision,
    include_photos: true,
  });
  const result = await copies.finish(owner, reservation, {
    routes: [{ targetRouteId: reservation.routes[0]!.targetRouteId, routeRevisionId: null, geometryStatus: 'empty' }],
    omittedPoiCount: 0,
    copiedPhotoCount: 0,
    omittedPhotoCount: 0,
    ferryDayNumbers: [],
  });
  expect(result).toMatchObject({ cover_copied: false, cover_omitted: true });
  expect(await persistedTrip(result.trip_id)).toMatchObject({ cover_id: null });
});

it('uses an exact legacy create receipt to copy a cover only when requested', async () => {
  const owner = editor();
  const tripId = randomUUID();
  await database.transaction(async (client) => {
    await client.query('INSERT INTO travel.trips (id, owner_user_id, created_by_user_id, title) VALUES ($1, $2, $2, \'Поездка\')', [tripId, owner.userId]);
    await client.query('INSERT INTO travel.trip_days (trip_id, position) VALUES ($1, 1)', [tripId]);
    const { rows: [cover] } = await client.query(
      `INSERT INTO travel.trip_covers (trip_id, content_type, bytes)
       VALUES ($1, 'image/png', decode('02', 'hex')) RETURNING id`, [tripId],
    );
    await client.query('UPDATE travel.trips SET cover_id = $2 WHERE id = $1', [tripId, cover.id]);
    await client.query(
      `INSERT INTO travel.draft_commands (actor_user_id, action, target_id, idempotency_key, request_fingerprint, trip_id, response)
       VALUES ($1, 'trip.create', $1, gen_random_uuid(), repeat('0', 64), $2, jsonb_build_object('cover_id', $3::text))`,
      [owner.userId, tripId, cover.id],
    );
  });
  const { rows: [trip] } = await database.transaction(client => client.query('SELECT trip_revision_id FROM travel.trips WHERE id = $1', [tripId]));
  const geo = {
    routes: [],
    omittedPoiCount: 0,
    copiedPhotoCount: 0,
    omittedPhotoCount: 0,
    ferryDayNumbers: [],
  };
  const withoutPhotos = await copies.reserve(owner, tripId, randomUUID(), { trip_revision_id: trip.trip_revision_id, include_photos: false });
  expect(withoutPhotos.routes).toEqual([]);
  const noCover = await copies.finish(owner, withoutPhotos, geo);
  expect(noCover).toMatchObject({ cover_copied: false, cover_omitted: false });
  const withPhotos = await copies.reserve(owner, tripId, randomUUID(), { trip_revision_id: trip.trip_revision_id, include_photos: true });
  const withCover = await copies.finish(owner, withPhotos, geo);
  expect(withCover).toMatchObject({ cover_copied: true, cover_omitted: false });
});
