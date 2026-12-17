import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { GeoDatabase } from '../geo-database.js';
import { globallyDiscoverable } from './poi-data.js';

export interface PlaceExpertObservation {
  author_id: string;
  eligible_count: number;
  source_version: string;
  observed_at: string;
}

const sourceVersionSql = `coalesce((SELECT source_version FROM geo.place_expert_sources WHERE author_id = $1), 0)::text`;

@Injectable()
export class PlaceExpertGeo {
  constructor(@Inject(GeoDatabase) private readonly database: GeoDatabase) {}

  private async readStable<T>(read: (client: PoolClient) => Promise<T>): Promise<T> {
    try {
      return await this.database.withStablePoiAuthorVisibility(() => this.database.transaction(read));
    }
    catch {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
  }

  readPlaceExpertCount(authorId: string): Promise<PlaceExpertObservation> {
    return this.readStable(async (client) => {
      const { rows: [result] } = await client.query<Omit<PlaceExpertObservation, 'observed_at'> & { observed_at: Date }>(
        `SELECT $1::uuid AS author_id, count(*)::int AS eligible_count,
            ${sourceVersionSql} AS source_version, statement_timestamp() AS observed_at
         FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
         WHERE p.author_user_id = $1 AND ${globallyDiscoverable}`,
        [authorId],
      );
      if (!result) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return { ...result, observed_at: result.observed_at.toISOString() };
    });
  }

  readPlaceExpertVersion(authorId: string): Promise<string> {
    return this.readStable(async (client) => {
      const { rows: [result] } = await client.query<{ source_version: string }>(
        `SELECT ${sourceVersionSql} AS source_version`,
        [authorId],
      );
      if (!result) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return result.source_version;
    });
  }

  pendingPlaceExpertAuthors(limit: number): Promise<string[]> {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ author_id: string }>(
        `SELECT author_id FROM geo.place_expert_sources WHERE pending_since IS NOT NULL
         ORDER BY pending_since, author_id LIMIT greatest(0, least($1::int, 100))`,
        [limit],
      );
      return rows.map(({ author_id }) => author_id);
    });
  }

  acknowledgePlaceExpertCount(authorId: string, sourceVersion: string): Promise<void> {
    return this.database.transaction(async (client) => {
      await client.query('SELECT geo.acknowledge_place_expert_source($1, $2)', [authorId, sourceVersion]);
    });
  }
}
