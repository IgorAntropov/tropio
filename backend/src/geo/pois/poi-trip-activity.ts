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

type TripActivityRow = Omit<PoiActivityFact, 'kind'> & { tripId: string; linked: boolean };

const pendingLimit = 100;

@Injectable()
export class PoiTripActivity {
  constructor(@Inject(GeoDatabase) private readonly database: GeoDatabase) {}

  async pending(resolveTrips: (ids: readonly string[]) => Promise<ReadonlySet<string>>): Promise<PoiActivityFact[]> {
    const batch = await this.database.transaction(async client => (await client.query<TripActivityRow>(
      `SELECT f.id, f.trip_id AS "tripId", f.poi_id AS "poiId", f.public_epoch AS "publicEpoch", f.recipient_id AS "recipientId",
         to_char(f.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "occurredAt",
         EXISTS (SELECT FROM geo.trip_pois link WHERE (link.trip_id, link.poi_id, link.created_at) = (f.trip_id, f.poi_id, f.link_created_at)
           AND ${visibleTripPoiSql('link.trip_id', 'link.poi_id')}) AS linked
       FROM geo.poi_trip_activity_facts f
       WHERE f.next_attempt_at <= statement_timestamp() AND f.occurred_at < date_trunc('day', statement_timestamp(), 'UTC')
       ORDER BY f.next_attempt_at, f.occurred_at, f.id LIMIT $1`, [pendingLimit],
    )).rows);
    if (!batch.length) {
      return [];
    }

    const linked = [...new Set(batch.filter(fact => fact.linked).map(fact => fact.tripId))];
    const ready = linked.length ? await resolveTrips(linked) : new Set<string>();
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const { rows } = await client.query<{ id: string }>(
        `SELECT f.id FROM geo.poi_trip_activity_facts f JOIN geo.trip_pois link
           ON (link.trip_id, link.poi_id, link.created_at) = (f.trip_id, f.poi_id, f.link_created_at)
         WHERE f.id = ANY($1::uuid[]) AND ${visibleTripPoiSql('link.trip_id', 'link.poi_id')}`,
        [batch.map(fact => fact.id)],
      );
      const active = new Set(rows.map(({ id }) => id));
      const sources = await listPublicPoiPublicationSources(client, [...new Set(batch.map(fact => fact.poiId))]);
      const discarded: string[] = [];
      const deferred: string[] = [];
      const facts: PoiActivityFact[] = [];
      for (const { tripId, linked, ...fact } of batch) {
        const source = sources.get(fact.poiId);
        if (!active.has(fact.id) || source?.authorId !== fact.recipientId || source.publicEpoch !== fact.publicEpoch) {
          discarded.push(fact.id);
        }
        else if (!linked || !ready.has(tripId)) {
          deferred.push(fact.id);
        }
        else {
          facts.push({ ...fact, kind: 'poi_trip_additions' });
        }
      }
      if (discarded.length) {
        await client.query('DELETE FROM geo.poi_trip_activity_facts WHERE id = ANY($1::uuid[])', [discarded]);
      }
      if (deferred.length) {
        await client.query(
          `UPDATE geo.poi_trip_activity_facts SET next_attempt_at = statement_timestamp() + interval '15 minutes'
           WHERE id = ANY($1::uuid[]) AND next_attempt_at <= statement_timestamp()`, [deferred],
        );
      }
      return facts;
    });
  }

  async acknowledge(ids: readonly string[]) {
    if (ids.length) {
      await this.database.transaction(client => client.query(
        'DELETE FROM geo.poi_trip_activity_facts WHERE id = ANY($1::uuid[])', [ids],
      ));
    }
  }

  withActive<T>(ids: readonly string[], operation: (activeIds: ReadonlySet<string>) => Promise<T>): Promise<T> {
    if (!ids.length) {
      return operation(new Set());
    }
    return this.database.transaction(async (client) => {
      const { rows: targets } = await client.query<{ trip_id: string; poi_id: string }>(
        `SELECT DISTINCT trip_id, poi_id FROM geo.poi_trip_activity_facts WHERE id = ANY($1::uuid[]) ORDER BY trip_id, poi_id`, [ids],
      );
      for (const tripId of new Set(targets.map(({ trip_id }) => trip_id))) {
        await lockTripPoiLayer(client, tripId);
      }
      const poiIds = [...new Set(targets.map(({ poi_id }) => poi_id))];
      await lockPoiRows(client, poiIds);
      const sources = await listPublicPoiPublicationSources(client, poiIds);
      const { rows } = await client.query<{ id: string; poi_id: string; recipient_id: string; public_epoch: string }>(
        `SELECT f.id, f.poi_id, f.recipient_id, f.public_epoch FROM geo.poi_trip_activity_facts f JOIN geo.trip_pois link
           ON (link.trip_id, link.poi_id, link.created_at) = (f.trip_id, f.poi_id, f.link_created_at)
         WHERE f.id = ANY($1::uuid[]) AND ${visibleTripPoiSql('link.trip_id', 'link.poi_id')}`, [ids],
      );
      const active = rows.filter((fact) => {
        const source = sources.get(fact.poi_id);
        return source?.authorId === fact.recipient_id && source.publicEpoch === fact.public_epoch;
      });
      return operation(new Set(active.map(({ id }) => id)));
    });
  }
}
