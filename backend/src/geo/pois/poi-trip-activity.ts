import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoiActivityFact } from '../../poi-activity-fact.js';
import { GeoDatabase } from '../geo-database.js';
import {
  listPublicPoiPublicationSources,
  lockPoiRows,
  lockTripPoiLayer,
  visibleTripPoiSql,
} from './poi-data.js';

interface TripActivityRow {
  factId: string;
  poiId: string;
  recipientId: string;
  publicEpoch: string;
  occurredAt: string;
  version: 1 | 2;
  actorKeys: string[] | null;
}

type ReadyTrips = (ids: readonly string[]) => Promise<ReadonlySet<string>>;

const pendingLimit = 100;
const activeTripLink = `EXISTS (
  SELECT FROM geo.trip_pois link
  WHERE (link.trip_id, link.poi_id, link.created_at) = (f.trip_id, f.poi_id, f.link_created_at)
    AND ${visibleTripPoiSql('link.trip_id', 'link.poi_id')}
)`;

@Injectable()
export class PoiTripActivity {
  constructor(@Inject(GeoDatabase) private readonly database: GeoDatabase) {}

  async pending(): Promise<PoiActivityFact[]> {
    const { rows } = await this.database.transaction(client => client.query<TripActivityRow>(
      `SELECT f.id AS "factId", f.poi_id AS "poiId", f.public_epoch AS "publicEpoch", f.recipient_id AS "recipientId",
         to_char(f.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "occurredAt",
         f.version, f.actor_keys AS "actorKeys"
       FROM geo.poi_trip_activity_facts f
       WHERE f.next_attempt_at <= statement_timestamp() AND f.occurred_at < date_trunc('day', statement_timestamp(), 'UTC')
       ORDER BY f.next_attempt_at, f.occurred_at, f.id LIMIT $1`, [pendingLimit],
    ));
    return rows.map(({ version, actorKeys, ...fact }): PoiActivityFact => version === 1
      ? { ...fact, version, kind: 'poi_trip_additions' }
      : {
          ...fact,
          version,
          kind: 'poi_trip_additions',
          actorKeys: actorKeys!,
        });
  }

  async acknowledge(ids: readonly string[]) {
    if (ids.length) {
      await this.database.transaction(client => client.query(
        'DELETE FROM geo.poi_trip_activity_facts WHERE id = ANY($1::uuid[])', [ids],
      ));
    }
  }

  async defer(ids: readonly string[]) {
    if (ids.length) {
      await this.database.transaction(client => client.query(
        `UPDATE geo.poi_trip_activity_facts
         SET next_attempt_at = LEAST(statement_timestamp() + interval '15 minutes', occurred_at + interval '168 hours')
         WHERE id = ANY($1::uuid[]) AND next_attempt_at <= statement_timestamp()`, [ids],
      ));
    }
  }

  withActive<T>(
    ids: readonly string[],
    resolveTrips: ReadyTrips,
    operation: (activeIds: ReadonlySet<string>, deferredIds: ReadonlySet<string>) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction(async (client) => {
      await client.query('SET LOCAL idle_in_transaction_session_timeout = \'10s\'');
      await client.query('SET LOCAL lock_timeout = \'2s\'');
      const { rows: targets } = await client.query<{ trip_id: string; poi_id: string }>(
        `SELECT DISTINCT trip_id, poi_id FROM geo.poi_trip_activity_facts WHERE id = ANY($1::uuid[]) ORDER BY trip_id, poi_id`, [ids],
      );
      for (const tripId of new Set(targets.map(({ trip_id }) => trip_id))) {
        await lockTripPoiLayer(client, tripId);
      }
      const poiIds = [...new Set(targets.map(({ poi_id }) => poi_id))];
      await lockPoiRows(client, poiIds);
      const sources = await listPublicPoiPublicationSources(client, poiIds);
      const { rows } = await client.query<{ id: string; poi_id: string; trip_id: string; recipient_id: string; public_epoch: string }>(
        `SELECT f.id, f.poi_id, f.trip_id, f.recipient_id, f.public_epoch
         FROM geo.poi_trip_activity_facts f WHERE f.id = ANY($1::uuid[]) AND ${activeTripLink}`, [ids],
      );
      const current = rows.filter((fact) => {
        const source = sources.get(fact.poi_id);
        return source?.authorId === fact.recipient_id && source.publicEpoch === fact.public_epoch;
      });
      const tripIds = [...new Set(current.map(fact => fact.trip_id))];
      const ready = tripIds.length ? await resolveTrips(tripIds) : new Set<string>();
      const active = new Set<string>();
      const deferred = new Set<string>();
      for (const fact of current) {
        (ready.has(fact.trip_id) ? active : deferred).add(fact.id);
      }
      if (deferred.size) {
        await client.query(
          `UPDATE geo.poi_trip_activity_facts SET next_attempt_at = statement_timestamp() + interval '15 minutes'
           WHERE id = ANY($1::uuid[]) AND next_attempt_at <= statement_timestamp()`, [[...deferred]],
        );
      }
      return operation(active, deferred);
    });
  }
}
