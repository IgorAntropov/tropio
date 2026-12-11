import { randomUUID } from 'node:crypto';
import process from 'node:process';
import {
  afterAll,
  expect,
  it,
} from 'vitest';
import { RouteDraftCopies } from '../src/travel/route-draft-copies.js';
import { TravelDatabase } from '../src/travel/travel-database.js';

const databaseUrl = process.env.TROPIO_TRAVEL_TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('Provide an isolated Travel test database');
}
const database = new TravelDatabase(databaseUrl);
const copies = new RouteDraftCopies(database);

afterAll(() => database.onModuleDestroy());

const editor = () => ({ userId: randomUUID(), confirmSession: async () => {} });

async function source(ownerId: string) {
  const tripId = randomUUID();
  const dayId = randomUUID();
  const routeId = randomUUID();
  const tripRevision = randomUUID();
  await database.transaction(async (client) => {
    await client.query(
      `INSERT INTO travel.trips (id, owner_user_id, created_by_user_id, title, visibility, trip_revision_id, start_date, end_date, timezone)
       VALUES ($1, $2, $2, 'Путешествие', 'public', $3, DATE '2026-12-10', DATE '2026-12-11', 'Asia/Tomsk')`,
      [tripId, ownerId, tripRevision],
    );
    await client.query(
      `INSERT INTO travel.trip_days (trip_id, position, local_date) VALUES ($1, 1, DATE '2026-12-10')`, [tripId],
    );
    await client.query(
      `INSERT INTO travel.trip_days (id, trip_id, position, local_date, description, notes)
       VALUES ($1, $2, 2, DATE '2026-12-11', 'Описание дня', 'Заметки дня')`,
      [dayId, tripId],
    );
    await client.query(
      `INSERT INTO travel.routes (id, trip_id, trip_day_id, title, geometry_status)
       VALUES ($1, $2, $3, 'Именованный маршрут', 'ready')`,
      [routeId, tripId, dayId],
    );
  });
  return { tripId, routeId, tripRevision };
}

const geoResult = () => ({
  routeRevisionId: randomUUID(),
  geometryStatus: 'ready' as const,
  copiedPhotoCount: 0,
  omittedPhotoCount: 0,
  omittedPoiCount: 0,
});

async function persistedTrip(tripId: string) {
  return database.transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT t.visibility, t.publication_id, t.start_date, t.end_date, t.timezone,
              d.id AS day_id, d.position, d.local_date, d.description, d.notes, r.id AS route_id, r.title AS route_title
       FROM travel.trips t JOIN travel.trip_days d ON d.trip_id = t.id
       JOIN travel.routes r ON (r.trip_id, r.trip_day_id) = (d.trip_id, d.id) WHERE t.id = $1`,
      [tripId],
    );
    return rows;
  });
}

it('reserves one hidden copy and exposes exactly one private day after Geo confirms', async () => {
  const owner = editor();
  const { tripId, routeId, tripRevision } = await source(owner.userId);
  const input = { trip_revision_id: tripRevision, route_revision_id: randomUUID(), include_photos: false };
  const key = randomUUID();
  const [reservation, retry] = await Promise.all([
    copies.reserve(owner, routeId, key, input),
    copies.reserve(owner, routeId, key, input),
  ]);
  expect(reservation).toEqual(retry);
  expect(reservation.sourceTripId).toBe(tripId);
  expect(await persistedTrip(reservation.tripId)).toEqual([]);
  await expect(copies.reserve(owner, routeId, key, { ...input, include_photos: true })).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  await expect(copies.reserve(editor(), routeId, key, input)).rejects.toMatchObject({ code: 'NOT_FOUND' });

  const checkAccess = {
    actorId: owner.userId,
    operationId: reservation.operationId,
    sourceTripId: tripId,
    sourceRouteId: routeId,
    targetTripId: reservation.tripId,
    targetRouteId: reservation.routeId,
    sourceRevisionId: input.route_revision_id,
    includePhotos: input.include_photos,
  };
  await expect(copies.assertAccess(checkAccess)).resolves.toBeUndefined();
  await expect(copies.assertAccess({ ...checkAccess, targetRouteId: randomUUID() })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(copies.assertAccess({ ...checkAccess, sourceRevisionId: randomUUID() })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  const geo = geoResult();
  const [result, finishedAgain] = await Promise.all([
    copies.finish(owner, reservation, geo),
    copies.finish(owner, reservation, geo),
  ]);
  expect(finishedAgain).toEqual(result);
  expect(result).toMatchObject({
    trip_id: reservation.tripId,
    day_id: reservation.dayId,
    route_id: reservation.routeId,
    route_revision_id: geo.routeRevisionId,
  });
  expect(await persistedTrip(result.trip_id)).toEqual([{
    visibility: 'private',
    publication_id: null,
    start_date: null,
    end_date: null,
    timezone: 'Asia/Tomsk',
    day_id: reservation.dayId,
    position: 1,
    local_date: null,
    description: 'Описание дня',
    notes: 'Заметки дня',
    route_id: reservation.routeId,
    route_title: 'Именованный маршрут',
  }]);
  await database.transaction(async (client) => {
    const audit = await client.query('SELECT action FROM travel.trip_audit_events WHERE trip_id = $1', [result.trip_id]);
    expect(audit.rows).toEqual([{ action: 'route.copy' }]);
    await client.query('UPDATE travel.trips SET trip_revision_id = gen_random_uuid() WHERE id IN ($1, $2)', [tripId, result.trip_id]);
  });
  expect((await copies.reserve(owner, routeId, key, input)).result).toEqual(result);
  await expect(copies.assertAccess(checkAccess)).resolves.toBeUndefined();
  expect(await copies.finish(owner, reservation, geo)).toEqual(result);
  await database.transaction(client => client.query('UPDATE travel.trips SET archived_at = now() WHERE id = $1', [result.trip_id]));
  await expect(copies.reserve(owner, routeId, key, input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(copies.assertAccess(checkAccess)).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

it('rejects changed source data at finish and keeps the reserved trip hidden', async () => {
  const owner = editor();
  const { tripId, routeId, tripRevision } = await source(owner.userId);
  const input = { trip_revision_id: tripRevision, route_revision_id: randomUUID(), include_photos: true };
  const key = randomUUID();
  const reservation = await copies.reserve(owner, routeId, key, input);
  await database.transaction(client => client.query('UPDATE travel.trips SET trip_revision_id = gen_random_uuid() WHERE id = $1', [tripId]));
  await expect(copies.finish(owner, reservation, geoResult())).rejects.toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });
  await expect(copies.reserve(owner, routeId, key, input)).rejects.toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });
  expect(await persistedTrip(reservation.tripId)).toEqual([]);
});
