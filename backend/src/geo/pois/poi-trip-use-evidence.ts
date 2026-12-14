import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { GeoDatabase } from '../geo-database.js';
import {
  listPublicPoiEpochs,
  visibleTripPoiSql,
} from './poi-data.js';
import { globalPoiRevisionSql } from './poi-duplicate-policy.js';

type ResolveTrips = (tripIds: readonly string[]) => Promise<ReadonlySet<string>>;

interface TripPoiLink {
  poi_id: string;
  trip_id: string;
  added_by_user_id: string;
}

const placePageSize = 64;
const linkPageSize = 512;

async function candidates(client: PoolClient, after: string | null, minimum: number) {
  const { rows } = await client.query<{ poi_id: string }>(
    `SELECT link.poi_id FROM geo.trip_pois link
     JOIN geo.pois p ON p.id = link.poi_id
     JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
     WHERE ($1::uuid IS NULL OR link.poi_id > $1) AND ${globalPoiRevisionSql('r')}
       AND ${visibleTripPoiSql('link.trip_id', 'link.poi_id')}
     GROUP BY link.poi_id HAVING count(DISTINCT link.added_by_user_id) >= $2
     ORDER BY link.poi_id LIMIT $3`,
    [after, minimum, placePageSize],
  );
  return rows.map(({ poi_id }) => poi_id);
}

async function linkPage(client: PoolClient, poiIds: readonly string[], after: TripPoiLink | null) {
  const { rows } = await client.query<TripPoiLink>(
    `SELECT link.poi_id, link.trip_id, link.added_by_user_id FROM geo.trip_pois link
     WHERE link.poi_id = ANY($1::uuid[])
       AND ($2::uuid IS NULL OR (link.poi_id, link.trip_id) > ($2, $3::uuid))
       AND ${visibleTripPoiSql('link.trip_id', 'link.poi_id')}
     ORDER BY link.poi_id, link.trip_id LIMIT $4`,
    [poiIds, after?.poi_id ?? null, after?.trip_id ?? null, linkPageSize],
  );
  return rows;
}

@Injectable()
export class PoiTripUseEvidence {
  constructor(@Inject(GeoDatabase) private readonly database: GeoDatabase) {}

  page(
    after: string | null,
    minimum: number,
    maximum: number,
    resolveTrips: ResolveTrips,
  ) {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const poiIds = await candidates(client, after, minimum);
      const epochs = await listPublicPoiEpochs(client, poiIds);
      const accounts = new Map([...epochs.keys()].map(id => [id, new Set<string>()]));
      const remaining = new Set(accounts.keys());
      let afterLink: TripPoiLink | null = null;
      while (remaining.size) {
        const links = await linkPage(client, [...remaining], afterLink);
        if (!links.length) {
          break;
        }
        const eligible = await resolveTrips([...new Set(links.map(link => link.trip_id))]);
        for (const link of links) {
          if (eligible.has(link.trip_id) && remaining.has(link.poi_id)) {
            const users = accounts.get(link.poi_id)!;
            users.add(link.added_by_user_id);
            if (users.size === maximum) {
              remaining.delete(link.poi_id);
            }
          }
        }
        if (links.length < linkPageSize) {
          break;
        }
        afterLink = links.at(-1)!;
      }

      return {
        items: [...epochs].flatMap(([poiId, publicEpoch]) => {
          const count = accounts.get(poiId)!.size;
          return count >= minimum ? [{ poiId, publicEpoch, count }] : [];
        }),
        nextPoiId: poiIds.length === placePageSize ? poiIds.at(-1)! : null,
      };
    });
  }
}
