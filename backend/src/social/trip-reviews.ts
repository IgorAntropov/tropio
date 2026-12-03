import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { feedText } from './feed-content-input.js';
import { timestamp } from './feed-queries.js';
import { SocialDatabase } from './profile-social.js';

export type TripReviewPosition = { id: string; created_at: string };
export type TripReviewRow = TripReviewPosition & {
  author_id: string;
  stars: number;
  text: string;
  text_hidden: boolean;
  updated_at: string;
};
type Rating = { average: number | null; count: number };
type ReviewInput = { stars: number; text: string };
type ReviewSaveOptions = { initialOnly?: boolean; confirmWrite: () => Promise<void> };

const reviewFields = `id, author_id, stars,
  CASE WHEN text_hidden_at IS NULL THEN review_text ELSE '' END AS text,
  text_hidden_at IS NOT NULL AS text_hidden,
  ${timestamp('created_at')} AS created_at, ${timestamp('updated_at')} AS updated_at`;

async function rating(client: PoolClient, tripId: string): Promise<Rating> {
  const { rows: [result] } = await client.query<Rating>(
    'SELECT avg(stars)::float8 AS average, count(*)::int AS count FROM social.trip_reviews WHERE trip_id = $1', [tripId],
  );
  return result!;
}

async function findOwn(client: PoolClient, tripId: string, authorId: string | null, lock = false) {
  const { rows: [own] } = await client.query<TripReviewRow>(
    `SELECT ${reviewFields} FROM social.trip_reviews WHERE trip_id = $1 AND author_id = $2 ${lock ? 'FOR UPDATE' : ''}`,
    [tripId, authorId],
  );
  return own ?? null;
}

@Injectable()
export class TripReviews {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  async textVisibility(tripId: string, reviewIds: string[]) {
    if (reviewIds.length === 0) {
      return new Map<string, boolean>();
    }
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ id: string; hidden: boolean }>(
        `SELECT id, text_hidden_at IS NOT NULL AS hidden FROM social.trip_reviews
         WHERE trip_id = $1 AND id = ANY($2::uuid[])`,
        [tripId, reviewIds],
      );
      return new Map(rows.map(({ id, hidden }) => [id, hidden]));
    });
  }

  list(tripId: string, viewerId: string | null, after: TripReviewPosition | null, limit: number) {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const { rows } = await client.query<TripReviewRow>(
        `SELECT ${reviewFields} FROM social.trip_reviews
         WHERE trip_id = $1 AND ($2::timestamptz IS NULL OR (created_at, id) < ($2, $3::uuid))
         ORDER BY created_at DESC, id DESC LIMIT $4`,
        [tripId, after?.created_at ?? null, after?.id ?? null, limit],
      );
      return {
        items: rows,
        own: viewerId ? await findOwn(client, tripId, viewerId) : null,
        rating: await rating(client, tripId),
      };
    });
  }

  save(tripId: string, authorId: string, input: ReviewInput, options: ReviewSaveOptions) {
    if (!Number.isInteger(input.stars) || input.stars < 1 || input.stars > 5) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const text = feedText(input.text, 2000, true);
    return this.database.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`trip-review:${tripId}:${authorId}`]);
      const previous = await findOwn(client, tripId, authorId, true);
      await options.confirmWrite();
      if (previous && (options.initialOnly || (previous.stars === input.stars && (previous.text_hidden || previous.text === text)))) {
        return { review: previous, rating: await rating(client, tripId) };
      }
      const { rows: [review] } = previous
        ? await client.query<TripReviewRow>(
            `UPDATE social.trip_reviews SET stars = $2,
               review_text = CASE WHEN text_hidden_at IS NULL THEN $3 ELSE review_text END,
               updated_at = greatest(updated_at + interval '1 microsecond', clock_timestamp())
             WHERE id = $1 RETURNING ${reviewFields}`, [previous.id, input.stars, text],
          )
        : await client.query<TripReviewRow>(
            `INSERT INTO social.trip_reviews (trip_id,author_id,stars,review_text)
             VALUES ($1,$2,$3,$4) RETURNING ${reviewFields}`, [tripId, authorId, input.stars, text],
          );
      if (previous && previous.stars !== input.stars) {
        await client.query(
          'INSERT INTO social.trip_review_rating_changes (review_id,previous_stars,stars) VALUES ($1,$2,$3)',
          [previous.id, previous.stars, input.stars],
        );
      }
      return { review: review!, rating: await rating(client, tripId) };
    });
  }
}
