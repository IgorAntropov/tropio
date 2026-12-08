import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { TravelDatabase } from './travel-database.js';
import {
  date,
  requiredText,
  travelUuid,
} from './travel-input.js';
import type { TravelEditor } from './travel.service.js';

export interface AiImportReservation {
  tripId: string;
  days: readonly { dayId: string; routeId: string }[];
  ready: boolean;
}

interface ImportRow {
  owner_user_id: string;
  trip_id: string;
  day_count: number;
  ready: boolean;
}

interface AiImportDay {
  description: string;
  routeRevisionId: string;
  localDate?: string;
}

async function reservation(client: PoolClient, ownerId: string, versionId: string, lock = false): Promise<AiImportReservation | undefined> {
  const { rows: [found] } = await client.query<ImportRow>(
    `SELECT owner_user_id, trip_id, day_count, ready_at IS NOT NULL AS ready
       FROM travel.ai_draft_imports WHERE version_id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [versionId],
  );
  if (!found) {
    return undefined;
  }
  if (found.owner_user_id !== ownerId) {
    throw new BffProblem('NOT_FOUND');
  }
  const { rows } = await client.query<{ dayId: string; routeId: string; position: number }>(
    `SELECT day_id AS "dayId", route_id AS "routeId", day_position AS position
       FROM travel.ai_draft_import_days WHERE version_id = $1 ORDER BY day_position`,
    [versionId],
  );
  if (rows.length !== found.day_count || rows.some(({ position }, index) => position !== index + 1)) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  const days = rows.map(({ dayId, routeId }) => ({ dayId, routeId }));
  return { tripId: found.trip_id, days, ready: found.ready };
}

@Injectable()
export class AiDraftImports {
  constructor(@Inject(TravelDatabase) private readonly database: TravelDatabase) {}

  async find(ownerId: string, versionId: string): Promise<AiImportReservation | undefined> {
    return this.database.transaction(client => reservation(client, ownerId, travelUuid(versionId)));
  }

  async reserve(editor: TravelEditor, versionId: string, dayCount = 3): Promise<AiImportReservation> {
    const id = travelUuid(versionId);
    if (!Number.isInteger(dayCount) || dayCount < 1 || dayCount > 14) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.database.transaction(async (client) => {
      await editor.confirmSession();
      const { rowCount } = await client.query(
        `INSERT INTO travel.ai_draft_imports (version_id, owner_user_id, day_count) VALUES ($1, $2, $3)
         ON CONFLICT (version_id) DO NOTHING`,
        [id, editor.userId, dayCount],
      );
      if (rowCount === 1) {
        await client.query(
          `INSERT INTO travel.ai_draft_import_days (version_id, day_position)
           SELECT $1, position FROM generate_series(1, $2::integer) AS days(position)`,
          [id, dayCount],
        );
      }
      const result = await reservation(client, editor.userId, id, true);
      if (!result) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      if (result.days.length !== dayCount) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      return result;
    });
  }

  async finish(editor: TravelEditor, versionId: string, title: string, days: readonly AiImportDay[], ferryValidUntil?: number): Promise<string> {
    const id = travelUuid(versionId);
    return this.database.transaction(async (client) => {
      const reserved = await reservation(client, editor.userId, id, true);
      if (!reserved) {
        throw new BffProblem('NOT_FOUND');
      }
      await editor.confirmSession();
      if (reserved.ready) {
        return reserved.tripId;
      }
      if (ferryValidUntil !== undefined && !(Date.now() < ferryValidUntil && Number.isFinite(ferryValidUntil))) {
        throw new BffProblem('AI_PREVIEW_STALE');
      }
      if (days.length !== reserved.days.length) {
        throw new BffProblem('INVALID_REQUEST');
      }
      const descriptions = days.map(day => requiredText(day.description, 4000));
      const routeRevisionIds = days.map(day => travelUuid(day.routeRevisionId));
      const localDates = days.map(day => date(day.localDate ?? null));
      const selectedDates = localDates.filter(value => value !== null);
      if (selectedDates.length && (selectedDates.length !== days.length
        || selectedDates.some((value, index, dates) => index > 0 && dates[index - 1]! > value))) {
        throw new BffProblem('INVALID_TRIP_DATES');
      }
      if (new Set(routeRevisionIds).size !== reserved.days.length) {
        throw new BffProblem('INVALID_REQUEST');
      }
      await client.query(
        `INSERT INTO travel.trips (id, owner_user_id, created_by_user_id, title, start_date, end_date, first_route_ready_at)
         VALUES ($1, $2, $2, $3, $4, $5, clock_timestamp())`,
        [reserved.tripId, editor.userId, requiredText(title, 120), localDates[0], localDates.at(-1)],
      );
      await client.query(
        `INSERT INTO travel.trip_days (id, trip_id, position, description, local_date)
         SELECT d.day_id, $2, d.day_position, ($3::text[])[d.day_position], ($4::date[])[d.day_position]
           FROM travel.ai_draft_import_days d WHERE d.version_id = $1`,
        [id, reserved.tripId, descriptions, localDates],
      );
      await client.query(
        `INSERT INTO travel.routes (id, trip_id, trip_day_id, geometry_status)
         SELECT route_id, $2, day_id, 'ready'
           FROM travel.ai_draft_import_days WHERE version_id = $1`,
        [id, reserved.tripId],
      );
      await client.query(
        `UPDATE travel.ai_draft_import_days
            SET route_revision_id = ($2::uuid[])[day_position] WHERE version_id = $1`,
        [id, routeRevisionIds],
      );
      await client.query(
        `INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
         VALUES ($1, $2, 'trip.ai-preview.confirm', $3)`,
        [reserved.tripId, editor.userId, id],
      );
      await editor.confirmSession();
      const { rowCount } = await client.query(
        `UPDATE travel.ai_draft_imports SET ready_at = clock_timestamp()
           WHERE version_id = $1 AND ($2::double precision IS NULL OR clock_timestamp() < to_timestamp($2 / 1000))`,
        [id, ferryValidUntil ?? null],
      );
      if (rowCount !== 1) {
        throw new BffProblem('AI_PREVIEW_STALE');
      }
      return reserved.tripId;
    });
  }
}
