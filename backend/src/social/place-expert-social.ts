import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { SocialDatabase } from './profile-social.js';

const grades = [
  { grade: 1, threshold: 3 },
  { grade: 2, threshold: 10 },
  { grade: 3, threshold: 25 },
] as const;

export function placeExpertGrade(eligibleCount: number) {
  return grades.findLast(({ threshold }) => eligibleCount >= threshold)?.grade ?? null;
}

interface PlaceExpertObservation {
  author_id: string;
  eligible_count: number;
  source_version: string;
  observed_at: string;
}

interface PlaceExpertProgressRow {
  progress: number;
  grade: ReturnType<typeof placeExpertGrade>;
  source_version: string;
  calculated_at: Date;
}

async function readProgress(client: PoolClient, authorId: string) {
  const { rows: [progress] } = await client.query<PlaceExpertProgressRow>(
    'SELECT progress, grade, source_version::text, calculated_at FROM social.poi_expert_progress WHERE author_id = $1',
    [authorId],
  );
  return progress;
}

@Injectable()
export class PlaceExpertSocial {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  applyPlaceExpertCount({ author_id, eligible_count, source_version, observed_at }: PlaceExpertObservation) {
    return this.database.transaction(async (client) => {
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('social.poi_expert:' || $1::uuid::text, 0))`,
        [author_id],
      );
      const previous = await readProgress(client, author_id);
      if (previous && BigInt(previous.source_version) >= BigInt(source_version)) {
        return;
      }

      const grade = placeExpertGrade(eligible_count);
      await client.query(
        `INSERT INTO social.poi_expert_progress (author_id, progress, grade, source_version, calculated_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (author_id) DO UPDATE SET
           progress = excluded.progress, grade = excluded.grade,
           source_version = excluded.source_version, calculated_at = excluded.calculated_at`,
        [author_id, eligible_count, grade, source_version, observed_at],
      );

      if (grade !== null) {
        await client.query(
          `INSERT INTO social.poi_expert_grants (author_id, achievement_code, grade, source_version, issued_at)
           SELECT $1, 'poi_expert', reached, $3, $4 FROM unnest($2::smallint[]) AS reached
           ON CONFLICT DO NOTHING`,
          [author_id, grades.filter(({ threshold }) => eligible_count >= threshold).map(item => item.grade), source_version, observed_at],
        );
      }

      if (previous && previous.progress !== eligible_count) {
        await client.query(
          `INSERT INTO social.poi_expert_corrections
             (author_id, previous_source_version, source_version, previous_progress, progress, previous_grade, grade, reason, calculated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'geo_eligibility_changed', $8)`,
          [author_id, previous.source_version, source_version, previous.progress, eligible_count, previous.grade, grade, observed_at],
        );
      }
    });
  }

  readPlaceExpertProgress(authorId: string) {
    return this.database.transaction(async (client) => {
      const snapshot = await readProgress(client, authorId);
      if (!snapshot) {
        return undefined;
      }
      return {
        ...snapshot,
        calculated_at: snapshot.calculated_at.toISOString(),
        next_threshold: grades.find(({ threshold }) => threshold > snapshot.progress)?.threshold ?? null,
      };
    });
  }
}
