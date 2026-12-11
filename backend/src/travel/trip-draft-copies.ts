import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { TravelDatabase } from './travel-database.js';
import { travelUuid } from './travel-input.js';
import type { TravelEditor } from './travel.service.js';

export interface TripDraftCopyInput {
  trip_revision_id: string;
  include_photos: boolean;
}

interface RouteMapping {
  sourceRouteId: string;
  targetRouteId: string;
  dayNumber: number;
}

export interface TripDraftCopyGeoResult {
  routes: {
    targetRouteId: string;
    routeRevisionId: string | null;
    geometryStatus: 'empty' | 'ready' | 'needs_rebuild';
  }[];
  omittedPoiCount: number;
  copiedPhotoCount: number;
  omittedPhotoCount: number;
  ferryDayNumbers: number[];
}

export interface TripDraftCopyResult {
  trip_id: string;
  omitted_poi_count: number;
  copied_photo_count: number;
  omitted_photo_count: number;
  cover_copied: boolean;
  cover_omitted: boolean;
  ferry_day_numbers: number[];
}

export interface TripDraftCopyReservation {
  operationId: string;
  sourceTripId: string;
  tripId: string;
  routes: RouteMapping[];
  result?: TripDraftCopyResult;
}

interface CopyAccess {
  actorId: string;
  operationId: string;
  sourceTripId: string;
  targetTripId: string;
  includePhotos: boolean;
  routes: RouteMapping[];
}

interface SourceTrip {
  id: string;
  trip_revision_id: string;
  title: string;
  description: string | null;
  difficulty: string | null;
  timezone: string | null;
  cover_id: string | null;
}

interface CopyRow {
  operation_id: string;
  source_trip_id: string;
  source_trip_revision_id: string;
  include_photos: boolean;
  trip_id: string;
  result: TripDraftCopyResult | null;
}

const copyColumns = 'operation_id, source_trip_id, source_trip_revision_id, include_photos, trip_id, result';

async function personalTrip(client: PoolClient, actorId: string, tripId: string, lock = false): Promise<SourceTrip> {
  const { rows: [trip] } = await client.query<SourceTrip>(
    `SELECT id, trip_revision_id, title, description, difficulty, timezone, cover_id FROM travel.trips
     WHERE id = $1 AND owner_user_id = $2 AND organization_id IS NULL AND archived_at IS NULL AND departure_series_ready
     ${lock ? 'FOR UPDATE' : ''}`,
    [tripId, actorId],
  );
  if (!trip) {
    throw new BffProblem('NOT_FOUND');
  }
  return trip;
}

function assertSourceRevision(trip: SourceTrip, expected: string) {
  if (trip.trip_revision_id !== expected) {
    throw new BffProblem('TRIP_REVISION_CONFLICT', { currentTripRevisionId: trip.trip_revision_id });
  }
}

async function findOperation(client: PoolClient, actorId: string, operationId: string, sourceTripId: string, lock = false): Promise<CopyRow> {
  const { rows: [copy] } = await client.query<CopyRow>(
    `SELECT ${copyColumns} FROM travel.trip_draft_copies
     WHERE (operation_id, actor_user_id, source_trip_id) = ($1, $2, $3)
     ${lock ? 'FOR UPDATE' : ''}`,
    [operationId, actorId, sourceTripId],
  );
  if (!copy) {
    throw new BffProblem('NOT_FOUND');
  }
  return copy;
}

async function routeMappings(client: PoolClient, operationId: string) {
  const { rows } = await client.query<RouteMapping>(
    `SELECT source_route_id AS "sourceRouteId", route_id AS "targetRouteId", position AS "dayNumber"
     FROM travel.trip_draft_copy_days WHERE operation_id = $1 AND route_id IS NOT NULL ORDER BY position`,
    [operationId],
  );
  return rows;
}

function sameRoutes(expected: RouteMapping[], actual: RouteMapping[]) {
  return expected.length === actual.length && expected.every((route, index) => {
    const current = actual[index];
    return current?.sourceRouteId === route.sourceRouteId
      && current.targetRouteId === route.targetRouteId
      && current.dayNumber === route.dayNumber;
  });
}

function assertGeoResult(copy: CopyRow, routes: RouteMapping[], geo: TripDraftCopyGeoResult) {
  const targetRoutes = new Set(routes.map(route => route.targetRouteId));
  const dayNumbers = new Set(routes.map(route => route.dayNumber));
  if (geo.routes.length !== routes.length || geo.routes.some(route => !targetRoutes.delete(route.targetRouteId)
    || !['empty', 'ready', 'needs_rebuild'].includes(route.geometryStatus)
    || (route.routeRevisionId === null && route.geometryStatus !== 'empty'))
  || [geo.omittedPoiCount, geo.copiedPhotoCount, geo.omittedPhotoCount].some(count => !Number.isSafeInteger(count) || count < 0)
  || (!copy.include_photos && (geo.copiedPhotoCount !== 0 || geo.omittedPhotoCount !== 0))
  || geo.ferryDayNumbers.some(dayNumber => !dayNumbers.delete(dayNumber))) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  for (const route of geo.routes) {
    if (route.routeRevisionId !== null) {
      travelUuid(route.routeRevisionId);
    }
  }
}

async function copyCover(client: PoolClient, source: SourceTrip, targetTripId: string, actorId: string) {
  const result = await client.query(
    `WITH copied AS (
       INSERT INTO travel.trip_covers (trip_id, content_type, bytes, uploaded_by_user_id)
       SELECT $3, c.content_type, c.bytes, $4
       FROM travel.trip_covers c
       WHERE (c.trip_id, c.id) = ($1, $2)
         AND (c.uploaded_by_user_id = $4 OR (c.uploaded_by_user_id IS NULL AND EXISTS (
           SELECT FROM travel.draft_commands command
           WHERE command.trip_id = c.trip_id AND command.actor_user_id = $4
             AND command.target_id = $4 AND command.action = 'trip.create'
             AND command.response->>'cover_id' = c.id::text
         )))
       RETURNING id
     )
     UPDATE travel.trips t SET cover_id = copied.id FROM copied WHERE t.id = $3`,
    [source.id, source.cover_id, targetTripId, actorId],
  );
  return result.rowCount === 1;
}

@Injectable()
export class TripDraftCopies {
  constructor(@Inject(TravelDatabase) private readonly database: TravelDatabase) {}

  async reserve(editor: TravelEditor, sourceTripId: string, key: string, input: TripDraftCopyInput): Promise<TripDraftCopyReservation> {
    const tripId = travelUuid(sourceTripId);
    const commandKey = travelUuid(key);
    const tripRevision = travelUuid(input.trip_revision_id);
    if (typeof input.include_photos !== 'boolean') {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.database.transaction(async (client) => {
      const trip = await personalTrip(client, editor.userId, tripId, true);
      await editor.confirmSession();
      const { rows: [existing] } = await client.query<CopyRow>(
        `SELECT ${copyColumns} FROM travel.trip_draft_copies
         WHERE (source_trip_id, actor_user_id, idempotency_key) = ($1, $2, $3)`,
        [tripId, editor.userId, commandKey],
      );
      if (existing?.result) {
        await personalTrip(client, editor.userId, existing.trip_id);
      }
      if (existing && (existing.source_trip_revision_id !== tripRevision || existing.include_photos !== input.include_photos)) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      if (!existing?.result) {
        assertSourceRevision(trip, tripRevision);
      }
      const copy = existing ?? await this.createReservation(client, editor.userId, tripId, commandKey, tripRevision, input.include_photos);
      return {
        operationId: copy.operation_id,
        sourceTripId: copy.source_trip_id,
        tripId: copy.trip_id,
        routes: await routeMappings(client, copy.operation_id),
        ...(copy.result ? { result: copy.result } : {}),
      };
    });
  }

  private async createReservation(client: PoolClient, actorId: string, tripId: string, key: string, revision: string, includePhotos: boolean) {
    const { rows: [copy] } = await client.query<CopyRow>(
      `INSERT INTO travel.trip_draft_copies (source_trip_id, actor_user_id, idempotency_key, source_trip_revision_id, include_photos)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${copyColumns}`,
      [tripId, actorId, key, revision, includePhotos],
    );
    await client.query(
      `INSERT INTO travel.trip_draft_copy_days (operation_id, source_trip_id, source_day_id, source_route_id, position, route_id)
       SELECT $1, d.trip_id, d.id, r.id, d.position, CASE WHEN r.id IS NOT NULL THEN gen_random_uuid() END
       FROM travel.trip_days d
       LEFT JOIN travel.routes r ON (r.trip_id, r.trip_day_id) = (d.trip_id, d.id) AND r.archived_at IS NULL
       WHERE d.trip_id = $2 AND d.archived_at IS NULL`,
      [copy!.operation_id, tripId],
    );
    return copy!;
  }

  async assertAccess(input: CopyAccess): Promise<void> {
    return this.database.transaction(async (client) => {
      const trip = await personalTrip(client, input.actorId, input.sourceTripId);
      const copy = await findOperation(client, input.actorId, input.operationId, input.sourceTripId);
      const routes = await routeMappings(client, copy.operation_id);
      if (copy.trip_id !== input.targetTripId || copy.include_photos !== input.includePhotos || !sameRoutes(routes, input.routes)) {
        throw new BffProblem('NOT_FOUND');
      }
      if (copy.result) {
        await personalTrip(client, input.actorId, copy.trip_id);
      }
      else {
        assertSourceRevision(trip, copy.source_trip_revision_id);
      }
    });
  }

  async finish(editor: TravelEditor, reservation: TripDraftCopyReservation, geo: TripDraftCopyGeoResult): Promise<TripDraftCopyResult> {
    return this.database.transaction(async (client) => {
      const source = await personalTrip(client, editor.userId, reservation.sourceTripId, true);
      await editor.confirmSession();
      const copy = await findOperation(client, editor.userId, reservation.operationId, source.id, true);
      const routes = await routeMappings(client, copy.operation_id);
      if (copy.trip_id !== reservation.tripId || !sameRoutes(routes, reservation.routes)) {
        throw new BffProblem('NOT_FOUND');
      }
      if (copy.result) {
        await personalTrip(client, editor.userId, copy.trip_id);
        return copy.result;
      }
      assertSourceRevision(source, copy.source_trip_revision_id);
      assertGeoResult(copy, routes, geo);
      await materializeTrip(client, source, copy, editor.userId, geo);
      const coverRequested = copy.include_photos && source.cover_id !== null;
      const coverCopied = coverRequested && await copyCover(client, source, copy.trip_id, editor.userId);
      const result: TripDraftCopyResult = {
        trip_id: copy.trip_id,
        omitted_poi_count: geo.omittedPoiCount,
        copied_photo_count: geo.copiedPhotoCount,
        omitted_photo_count: geo.omittedPhotoCount,
        cover_copied: coverCopied,
        cover_omitted: coverRequested && !coverCopied,
        ferry_day_numbers: [...geo.ferryDayNumbers].sort((a, b) => a - b),
      };
      await editor.confirmSession();
      await client.query('UPDATE travel.trip_draft_copies SET result = $2::jsonb WHERE operation_id = $1', [copy.operation_id, JSON.stringify(result)]);
      return result;
    });
  }
}

async function materializeTrip(client: PoolClient, source: SourceTrip, copy: CopyRow, actorId: string, geo: TripDraftCopyGeoResult) {
  const title = Array.from(`Копия · ${source.title}`).slice(0, 120).join('').trimEnd();
  await client.query(
    `INSERT INTO travel.trips (id, owner_user_id, created_by_user_id, title, description, difficulty, timezone, first_route_ready_at)
     VALUES ($1, $2, $2, $3, $4, $5, $6, CASE WHEN $7::boolean THEN clock_timestamp() END)`,
    [copy.trip_id, actorId, title, source.description, source.difficulty, source.timezone, geo.routes.some(route => route.geometryStatus === 'ready')],
  );
  await client.query(
    `INSERT INTO travel.trip_days (id, trip_id, position, description, notes)
     SELECT copy.day_id, $2, copy.position, d.description, d.notes
     FROM travel.trip_draft_copy_days copy JOIN travel.trip_days d ON d.id = copy.source_day_id
     WHERE copy.operation_id = $1`,
    [copy.operation_id, copy.trip_id],
  );
  if (geo.routes.length) {
    await client.query(
      `INSERT INTO travel.routes (id, trip_id, trip_day_id, title, geometry_status)
       SELECT copy.route_id, $2, copy.day_id, r.title, geo."geometryStatus"
       FROM travel.trip_draft_copy_days copy JOIN travel.routes r ON r.id = copy.source_route_id
       JOIN jsonb_to_recordset($3::jsonb) AS geo("targetRouteId" uuid, "geometryStatus" text)
         ON geo."targetRouteId" = copy.route_id
       WHERE copy.operation_id = $1`,
      [copy.operation_id, copy.trip_id, JSON.stringify(geo.routes)],
    );
  }
  await client.query(
    `INSERT INTO travel.trip_equipment (trip_id, position, label, required)
     SELECT $2, position, label, required FROM travel.trip_equipment WHERE trip_id = $1`,
    [source.id, copy.trip_id],
  );
  await client.query(
    `INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id) VALUES ($1, $2, 'trip.copy', $3)`,
    [copy.trip_id, actorId, copy.operation_id],
  );
}
