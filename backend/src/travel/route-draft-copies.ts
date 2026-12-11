import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { TravelDatabase } from './travel-database.js';
import { travelUuid } from './travel-input.js';
import type { TravelEditor } from './travel.service.js';

export interface RouteDraftCopyInput {
  trip_revision_id: string;
  route_revision_id: string;
  include_photos: boolean;
}

export interface RouteDraftCopyGeoResult {
  routeRevisionId: string;
  geometryStatus: 'empty' | 'ready' | 'needs_rebuild';
  omittedPoiCount: number;
  copiedPhotoCount: number;
  omittedPhotoCount: number;
}

export interface RouteDraftCopyResult {
  trip_id: string;
  day_id: string;
  route_id: string;
  route_revision_id: string;
  omitted_poi_count: number;
  copied_photo_count: number;
  omitted_photo_count: number;
}

export interface RouteDraftCopyReservation {
  operationId: string;
  sourceTripId: string;
  sourceRouteId: string;
  tripId: string;
  dayId: string;
  routeId: string;
  result?: RouteDraftCopyResult;
}

interface CopyRow {
  operation_id: string;
  request_fingerprint: string;
  source_trip_revision_id: string;
  source_route_revision_id: string;
  include_photos: boolean;
  trip_id: string;
  day_id: string;
  route_id: string;
  result: RouteDraftCopyResult | null;
}

interface SourceRoute {
  trip_id: string;
  trip_revision_id: string;
  title: string;
  timezone: string | null;
  position: number;
  description: string | null;
  notes: string | null;
  route_title: string | null;
}

interface CopyAccess {
  actorId: string;
  operationId: string;
  sourceTripId: string;
  sourceRouteId: string;
  targetTripId: string;
  targetRouteId: string;
  sourceRevisionId?: string;
  includePhotos?: boolean;
}

const copyColumns = `operation_id, request_fingerprint, source_trip_revision_id, source_route_revision_id,
  include_photos, trip_id, day_id, route_id, result`;

async function personalRoute(client: PoolClient, actorId: string, routeId: string, lock = false): Promise<SourceRoute> {
  if (lock) {
    const locked = await client.query(
      `SELECT t.id FROM travel.trips t
       WHERE t.id = (SELECT r.trip_id FROM travel.routes r WHERE r.id = $1)
         AND t.owner_user_id = $2 AND t.organization_id IS NULL AND t.archived_at IS NULL
       FOR UPDATE`,
      [routeId, actorId],
    );
    if (locked.rowCount !== 1) {
      throw new BffProblem('NOT_FOUND');
    }
  }
  const { rows: [source] } = await client.query<SourceRoute>(
    `SELECT t.id AS trip_id, t.trip_revision_id, t.title, t.timezone,
            d.position, d.description, d.notes, r.title AS route_title
     FROM travel.routes r
     JOIN travel.trip_days d ON (d.trip_id, d.id) = (r.trip_id, r.trip_day_id)
     JOIN travel.trips t ON t.id = r.trip_id
     WHERE r.id = $1 AND t.owner_user_id = $2 AND t.organization_id IS NULL AND t.departure_series_ready
       AND t.archived_at IS NULL AND d.archived_at IS NULL AND r.archived_at IS NULL`,
    [routeId, actorId],
  );
  if (!source) {
    throw new BffProblem('NOT_FOUND');
  }
  return source;
}

function assertSourceRevision(source: SourceRoute, expected: string) {
  if (source.trip_revision_id !== expected) {
    throw new BffProblem('TRIP_REVISION_CONFLICT', { currentTripRevisionId: source.trip_revision_id });
  }
}

async function findOperation(client: PoolClient, actorId: string, operationId: string, sourceRouteId: string, lock = false): Promise<CopyRow> {
  const { rows: [copy] } = await client.query<CopyRow>(
    `SELECT ${copyColumns} FROM travel.route_draft_copies
     WHERE operation_id = $1 AND actor_user_id = $2 AND source_route_id = $3
     ${lock ? 'FOR UPDATE' : ''}`,
    [operationId, actorId, sourceRouteId],
  );
  if (!copy) {
    throw new BffProblem('NOT_FOUND');
  }
  return copy;
}

async function assertResultAccess(client: PoolClient, actorId: string, copy: CopyRow) {
  const target = await personalRoute(client, actorId, copy.route_id);
  if (target.trip_id !== copy.trip_id) {
    throw new BffProblem('NOT_FOUND');
  }
}

function copyReservation(source: SourceRoute, sourceRouteId: string, copy: CopyRow): RouteDraftCopyReservation {
  return {
    operationId: copy.operation_id,
    sourceTripId: source.trip_id,
    sourceRouteId,
    tripId: copy.trip_id,
    dayId: copy.day_id,
    routeId: copy.route_id,
    ...(copy.result ? { result: copy.result } : {}),
  };
}

function copyTitle(source: SourceRoute): string {
  const day = source.position > 1 ? ` · день ${source.position}` : '';
  const maxTitleLength = 120 - day.length;
  return `${Array.from(`Копия маршрута · ${source.title}`).slice(0, maxTitleLength).join('').trimEnd()}${day}`;
}

@Injectable()
export class RouteDraftCopies {
  constructor(@Inject(TravelDatabase) private readonly database: TravelDatabase) {}

  async reserve(editor: TravelEditor, sourceRouteId: string, key: string, input: RouteDraftCopyInput) {
    const routeId = travelUuid(sourceRouteId);
    const commandKey = travelUuid(key);
    const tripRevision = travelUuid(input.trip_revision_id);
    const routeRevision = travelUuid(input.route_revision_id);
    if (typeof input.include_photos !== 'boolean') {
      throw new BffProblem('INVALID_REQUEST');
    }
    const fingerprint = createHash('sha256').update(JSON.stringify([tripRevision, routeRevision, input.include_photos])).digest('hex');
    return this.database.transaction(async (client) => {
      const source = await personalRoute(client, editor.userId, routeId, true);
      await editor.confirmSession();
      const { rows: [existing] } = await client.query<CopyRow>(
        `SELECT ${copyColumns} FROM travel.route_draft_copies
         WHERE (source_route_id, actor_user_id, idempotency_key) = ($1, $2, $3)`,
        [routeId, editor.userId, commandKey],
      );
      if (existing?.result) {
        await assertResultAccess(client, editor.userId, existing);
      }
      if (existing && existing.request_fingerprint !== fingerprint) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      if (existing?.result) {
        return copyReservation(source, routeId, existing);
      }
      assertSourceRevision(source, tripRevision);
      if (existing) {
        return copyReservation(source, routeId, existing);
      }
      const { rows: [copy] } = await client.query<CopyRow>(
        `INSERT INTO travel.route_draft_copies (source_route_id, actor_user_id, idempotency_key, request_fingerprint,
                 source_trip_revision_id, source_route_revision_id, include_photos)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${copyColumns}`,
        [routeId, editor.userId, commandKey, fingerprint, tripRevision, routeRevision, input.include_photos],
      );
      return copyReservation(source, routeId, copy!);
    });
  }

  async assertAccess(input: CopyAccess): Promise<void> {
    return this.database.transaction(async (client) => {
      const source = await personalRoute(client, input.actorId, input.sourceRouteId);
      const copy = await findOperation(client, input.actorId, input.operationId, input.sourceRouteId);
      if (source.trip_id !== input.sourceTripId || copy.trip_id !== input.targetTripId || copy.route_id !== input.targetRouteId
        || (input.sourceRevisionId !== undefined && copy.source_route_revision_id !== input.sourceRevisionId)
        || (input.includePhotos !== undefined && copy.include_photos !== input.includePhotos)) {
        throw new BffProblem('NOT_FOUND');
      }
      if (copy.result) {
        await assertResultAccess(client, input.actorId, copy);
      }
      else {
        assertSourceRevision(source, copy.source_trip_revision_id);
      }
    });
  }

  async finish(editor: TravelEditor, reservation: RouteDraftCopyReservation, geo: RouteDraftCopyGeoResult): Promise<RouteDraftCopyResult> {
    return this.database.transaction(async (client) => {
      const source = await personalRoute(client, editor.userId, reservation.sourceRouteId, true);
      await editor.confirmSession();
      const copy = await findOperation(client, editor.userId, reservation.operationId, reservation.sourceRouteId, true);
      if (source.trip_id !== reservation.sourceTripId || copy.trip_id !== reservation.tripId
        || copy.day_id !== reservation.dayId || copy.route_id !== reservation.routeId) {
        throw new BffProblem('NOT_FOUND');
      }
      if (copy.result) {
        await assertResultAccess(client, editor.userId, copy);
        return copy.result;
      }
      assertSourceRevision(source, copy.source_trip_revision_id);
      const result: RouteDraftCopyResult = {
        trip_id: copy.trip_id,
        day_id: copy.day_id,
        route_id: copy.route_id,
        route_revision_id: travelUuid(geo.routeRevisionId),
        omitted_poi_count: geo.omittedPoiCount,
        copied_photo_count: geo.copiedPhotoCount,
        omitted_photo_count: geo.omittedPhotoCount,
      };
      await client.query(
        `INSERT INTO travel.trips (id, owner_user_id, created_by_user_id, title, timezone, first_route_ready_at)
         VALUES ($1, $2, $2, $3, $4, CASE WHEN $5::boolean THEN clock_timestamp() END)`,
        [copy.trip_id, editor.userId, copyTitle(source), source.timezone, geo.geometryStatus === 'ready'],
      );
      await client.query(
        `INSERT INTO travel.trip_days (id, trip_id, position, description, notes) VALUES ($1, $2, 1, $3, $4)`,
        [copy.day_id, copy.trip_id, source.description, source.notes],
      );
      await client.query(
        `INSERT INTO travel.routes (id, trip_id, trip_day_id, title, geometry_status) VALUES ($1, $2, $3, $4, $5)`,
        [copy.route_id, copy.trip_id, copy.day_id, source.route_title, geo.geometryStatus],
      );
      await client.query(
        `INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id) VALUES ($1, $2, 'route.copy', $3)`,
        [copy.trip_id, editor.userId, copy.operation_id],
      );
      await editor.confirmSession();
      await client.query('UPDATE travel.route_draft_copies SET result = $2::jsonb WHERE operation_id = $1', [copy.operation_id, JSON.stringify(result)]);
      return result;
    });
  }
}
