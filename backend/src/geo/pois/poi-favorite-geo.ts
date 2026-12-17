import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { GeoDatabase } from '../geo-database.js';
import {
  globallyDiscoverable,
  poiAuthorSourceVersionSql,
} from './poi-data.js';

export type PoiFavoritePlace = { poi_id: string; position_revision_id: string };

interface PoiFavoriteSourcePage {
  author_id: string;
  geo_version: string;
  places: PoiFavoritePlace[];
  next_cursor: string | null;
}

const pageSize = 128;
const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u;

function encodeCursor(authorId: string, version: string, poiId: string) {
  return Buffer.from(`${authorId}:${version}:${poiId}`).toString('base64url');
}

function decodeCursor(authorId: string, cursor?: string) {
  if (cursor === undefined) {
    return null;
  }
  const [cursorAuthor, version, poiId] = Buffer.from(cursor, 'base64url').toString('utf8').split(':');
  if (cursorAuthor !== authorId || !version || !/^(?:0|[1-9]\d{0,18})$/u.test(version)
    || !poiId || !uuidPattern.test(poiId) || encodeCursor(authorId, version, poiId) !== cursor) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { version, poiId };
}

@Injectable()
export class PoiFavoriteGeo {
  constructor(@Inject(GeoDatabase) private readonly database: GeoDatabase) {}

  private readStable<T>(read: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(read));
  }

  readPoiFavoriteSources(authorId: string, cursor?: string): Promise<PoiFavoriteSourcePage> {
    const position = decodeCursor(authorId.toLowerCase(), cursor);
    return this.readStable(async (client) => {
      const { rows: [page] } = await client.query<Omit<PoiFavoriteSourcePage, 'next_cursor'>>(
        `SELECT source.author_id, source.geo_version, page.places
         FROM (SELECT $1::uuid AS author_id, ${poiAuthorSourceVersionSql} AS geo_version) source
         CROSS JOIN LATERAL (
           SELECT coalesce(jsonb_agg(place ORDER BY place.poi_id), '[]'::jsonb) AS places
           FROM (
             SELECT p.id AS poi_id, r.position_revision_id
             FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
             WHERE p.author_user_id = source.author_id AND ${globallyDiscoverable}
               AND ($2::uuid IS NULL OR p.id > $2)
               AND ($3::text IS NULL OR source.geo_version = $3)
             ORDER BY p.id LIMIT $4
           ) place
         ) page`,
        [authorId, position?.poiId ?? null, position?.version ?? null, pageSize + 1],
      );
      if (!page || (position && position.version !== page.geo_version)) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      const places = page.places.slice(0, pageSize);
      const lastPlace = places.at(-1);
      return {
        ...page,
        places,
        next_cursor: lastPlace && page.places.length > pageSize
          ? encodeCursor(page.author_id, page.geo_version, lastPlace.poi_id)
          : null,
      };
    });
  }

  readPoiFavoriteGeoVersion(authorId: string): Promise<string> {
    return this.readStable(async (client) => {
      const { rows: [result] } = await client.query<{ geo_version: string }>(
        `SELECT ${poiAuthorSourceVersionSql} AS geo_version`, [authorId],
      );
      if (!result) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return result.geo_version;
    });
  }

  pendingPoiFavoriteAuthors(limit: number, after?: string): Promise<string[]> {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ author_id: string }>(
        `SELECT author_id FROM geo.poi_favorite_sources WHERE ($2::uuid IS NULL OR author_id > $2)
         ORDER BY author_id LIMIT greatest(0, least($1::int, 100))`, [limit, after ?? null],
      );
      return rows.map(({ author_id }) => author_id);
    });
  }

  acknowledgePoiFavoriteSources(authorId: string, geoVersion: string): Promise<void> {
    return this.database.transaction(async (client) => {
      await client.query('SELECT geo.acknowledge_poi_favorite_source($1, $2)', [authorId, geoVersion]);
    });
  }
}
