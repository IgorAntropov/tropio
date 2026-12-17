import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { SocialDatabase } from './profile-social.js';

const grades = [
  { grade: 1, threshold: 10 },
  { grade: 2, threshold: 50 },
  { grade: 3, threshold: 150 },
] as const;
const placeBatchSize = 1000;

export function poiFavoriteGrade(progress: number) {
  return grades.findLast(({ threshold }) => progress >= threshold)?.grade ?? null;
}

interface PoiFavoritePlace {
  poi_id: string;
  position_revision_id: string;
}

interface PoiFavoriteObservation {
  author_id: string;
  geo_version: string;
  reaction_version: string;
  progress: number;
  calculated_at: string;
}

interface PoiFavoriteProgressRow {
  geo_version: string;
  reaction_version: string;
  grade: ReturnType<typeof poiFavoriteGrade>;
  progress: number;
  calculated_at: Date;
}

async function lockAuthor(client: PoolClient, authorId: string) {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtextextended('social.poi_favorite:' || $1::uuid::text, 0))`,
    [authorId],
  );
}

async function readReactionSource(client: PoolClient, authorId: string) {
  const { rows: [source] } = await client.query<{ reaction_version: string; calculated_at: Date }>(
    `SELECT coalesce((SELECT reaction_version FROM social.poi_favorite_sources WHERE author_id = $1), 0)::text AS reaction_version,
       statement_timestamp() AS calculated_at`,
    [authorId],
  );
  return source!;
}

async function readProgress(client: PoolClient, authorId: string) {
  const { rows: [snapshot] } = await client.query<PoiFavoriteProgressRow>(
    `SELECT geo_version::text, reaction_version::text, progress, grade, calculated_at
     FROM social.poi_favorite_progress WHERE author_id = $1`,
    [authorId],
  );
  return snapshot;
}

async function acknowledge(client: PoolClient, authorId: string, version: string) {
  await client.query(
    `UPDATE social.poi_favorite_sources SET pending_since = NULL
     WHERE author_id = $1 AND reaction_version = $2 AND pending_since IS NOT NULL`,
    [authorId, version],
  );
}

export async function markPoiFavoriteReactionChanged(client: PoolClient, authorId: string) {
  await lockAuthor(client, authorId);
  await client.query(
    `INSERT INTO social.poi_favorite_sources AS source (author_id, reaction_version, pending_since)
     VALUES ($1, 1, clock_timestamp())
     ON CONFLICT (author_id) DO UPDATE SET
       reaction_version = source.reaction_version + 1,
       pending_since = coalesce(source.pending_since, excluded.pending_since)`,
    [authorId],
  );
}

@Injectable()
export class PoiFavoriteSocial {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  readPoiFavoriteLikeCount(authorId: string, places: readonly PoiFavoritePlace[]) {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const source = await readReactionSource(client, authorId);
      const uniquePlaces = [...new Map(places.map(place => [place.poi_id + ':' + place.position_revision_id, place])).values()];
      let progress = 0;
      for (let offset = 0; offset < uniquePlaces.length; offset += placeBatchSize) {
        const batch = uniquePlaces.slice(offset, offset + placeBatchSize);
        const { rows: [count] } = await client.query<{ progress: number }>(
          `SELECT count(*)::int AS progress
           FROM unnest($2::uuid[], $3::uuid[]) AS eligible(poi_id, position_revision_id)
           JOIN social.poi_likes reaction USING (poi_id, position_revision_id)
           WHERE reaction.user_id <> $1`,
          [authorId, batch.map(place => place.poi_id), batch.map(place => place.position_revision_id)],
        );
        progress += count!.progress;
      }
      return { reaction_version: source.reaction_version, progress, calculated_at: source.calculated_at.toISOString() };
    });
  }

  applyPoiFavoriteSnapshot({ author_id, geo_version, reaction_version, progress, calculated_at }: PoiFavoriteObservation) {
    return this.database.transaction(async (client) => {
      await lockAuthor(client, author_id);
      const source = await readReactionSource(client, author_id);
      if (source.reaction_version !== reaction_version) {
        return false;
      }
      const previous = await readProgress(client, author_id);
      if (previous && (BigInt(geo_version) < BigInt(previous.geo_version)
        || BigInt(reaction_version) < BigInt(previous.reaction_version))) {
        return false;
      }
      if (previous?.geo_version === geo_version && previous.reaction_version === reaction_version) {
        await acknowledge(client, author_id, reaction_version);
        return true;
      }

      const grade = poiFavoriteGrade(progress);
      await client.query(
        `INSERT INTO social.poi_favorite_progress (author_id, geo_version, reaction_version, progress, grade, calculated_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (author_id) DO UPDATE SET geo_version = excluded.geo_version,
           reaction_version = excluded.reaction_version, progress = excluded.progress,
           grade = excluded.grade, calculated_at = excluded.calculated_at`,
        [author_id, geo_version, reaction_version, progress, grade, calculated_at],
      );
      if (grade !== null) {
        await client.query(
          `INSERT INTO social.poi_favorite_grants (author_id, achievement_code, grade, geo_version, reaction_version, issued_at)
           SELECT $1, 'poi_favorite', reached, $3, $4, $5 FROM unnest($2::smallint[]) AS reached
           ON CONFLICT DO NOTHING`,
          [author_id, grades.filter(({ threshold }) => progress >= threshold).map(item => item.grade), geo_version, reaction_version, calculated_at],
        );
      }
      if (previous && previous.progress !== progress) {
        await client.query(
          `INSERT INTO social.poi_favorite_corrections
             (author_id, previous_geo_version, geo_version, previous_reaction_version, reaction_version,
               previous_progress, progress, previous_grade, grade, calculated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [author_id, previous.geo_version, geo_version, previous.reaction_version, reaction_version,
            previous.progress, progress, previous.grade, grade, calculated_at],
        );
      }
      await acknowledge(client, author_id, reaction_version);
      return true;
    });
  }

  readPoiFavoriteProgress(authorId: string) {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const { reaction_version } = await readReactionSource(client, authorId);
      const snapshot = await readProgress(client, authorId);
      return {
        reaction_version,
        snapshot: snapshot && {
          ...snapshot,
          calculated_at: snapshot.calculated_at.toISOString(),
          next_threshold: grades.find(({ threshold }) => threshold > snapshot.progress)?.threshold ?? null,
        },
      };
    });
  }

  pendingPoiFavoriteAuthors(limit: number, after?: string) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ author_id: string }>(
        `SELECT author_id FROM social.poi_favorite_sources
         WHERE pending_since IS NOT NULL AND ($2::uuid IS NULL OR author_id > $2)
         ORDER BY author_id LIMIT greatest(0, least($1::int, 100))`,
        [limit, after ?? null],
      );
      return rows.map(({ author_id }) => author_id);
    });
  }

  requestInitialPoiFavoriteCalculation(authorId: string) {
    return this.database.transaction(async (client) => {
      await lockAuthor(client, authorId);
      await client.query(
        `INSERT INTO social.poi_favorite_sources (author_id, reaction_version, pending_since)
         SELECT $1, 0, clock_timestamp()
         WHERE NOT EXISTS (SELECT FROM social.poi_favorite_progress WHERE author_id = $1)
         ON CONFLICT DO NOTHING`,
        [authorId],
      );
    });
  }
}
