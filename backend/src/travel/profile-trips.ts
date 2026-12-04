import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import { paidPublicationVisibleSql } from './paid-departure-publication.js';
import type {
  FeedPosition,
  TravelFeedQuery,
} from './public-catalog.js';
import { TravelDatabase } from './travel-database.js';
import { ORGANIZATION_COMPLETION_ENABLED } from './travel.config.js';
import type { TravelEditor } from './travel.service.js';
import { publishCompletionEvent } from './trip-completion-events.js';

export interface Completion {
  trip_id: string;
  participant_id: string;
  organizer_id: string;
}

export type CompletionFact = (Completion & { organization_id: null })
  | (Omit<Completion, 'organizer_id'> & { organizer_id: null; organization_id: string });

export interface CompletionMilestone extends FeedPosition {
  participant_id: string;
  completed: number;
  source_ids: string[];
}

interface CompletionFactState {
  completion_id: string;
  fact_version: 1 | 2;
  status: 'confirmed' | 'revoked';
}

interface CompletionSourceEntry {
  id: string;
  participant_id: string;
  source_ids: string[];
  kind: 'travel' | 'organizing';
}

interface OrganizerMilestone {
  organizer_id: string;
  threshold: number;
  published_at: string;
  source_ids: string[];
}

export type AuthoredRoute = { route_id: string; trip_id: string; participant_id: string };

interface TripStatistics {
  created: number;
  planned: number;
  in_progress: number;
  completed: number;
  archived: number;
}

@Injectable()
export class ProfileTrips {
  constructor(
    @Inject(TravelDatabase) private readonly database: TravelDatabase,
    @Inject(ORGANIZATION_COMPLETION_ENABLED) private readonly organizationCompletionEnabled = false,
  ) {}

  ownFacts(userId: string) {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const { rows: [stats] } = await client.query<TripStatistics>(
        `SELECT count(*)::int AS created, count(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archived,
           count(*) FILTER (WHERE archived_at IS NULL AND publication_id IS NOT NULL AND lifecycle = 'planned')::int AS planned,
           count(*) FILTER (WHERE archived_at IS NULL AND publication_id IS NOT NULL AND lifecycle = 'in_progress')::int AS in_progress,
           count(*) FILTER (WHERE archived_at IS NULL AND publication_id IS NOT NULL AND lifecycle = 'completed')::int AS completed
         FROM travel.trips WHERE owner_user_id = $1`, [userId],
      );
      const { rows: routes } = await client.query<{ trip_id: string; route_id: string }>(
        `SELECT t.id AS trip_id, r.id AS route_id FROM travel.trips t JOIN travel.routes r ON r.trip_id = t.id
         WHERE t.created_by_user_id = $1 AND t.organization_id IS NULL`, [userId],
      );
      const { rows: [completions] } = await client.query<{ travel: number; organizing: number }>(
        `SELECT (SELECT count(*)::int FROM travel.active_trip_completions WHERE participant_id = $1) AS travel,
           (SELECT count(DISTINCT trip_id)::int FROM travel.active_trip_completions WHERE organizer_id = $1 AND participant_id <> $1) AS organizing`,
        [userId],
      );
      return { stats: stats!, routes, completions: completions! };
    });
  }

  authoredRoutes(owners: string[] | null, privateOwner: string | null) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<AuthoredRoute>(
        `SELECT r.id AS route_id, t.id AS trip_id, t.created_by_user_id AS participant_id
         FROM travel.trips t JOIN travel.routes r ON r.trip_id = t.id
         WHERE t.organization_id IS NULL AND ($1::uuid[] IS NULL OR t.created_by_user_id = ANY($1))
           AND (t.created_by_user_id = $2 OR EXISTS (
             SELECT FROM travel.trips public_trip WHERE public_trip.created_by_user_id = t.created_by_user_id
               AND public_trip.visibility = 'public' AND public_trip.publication_id IS NOT NULL AND public_trip.archived_at IS NULL
               AND ${paidPublicationVisibleSql('public_trip.publication_id')}
           ))`,
        [owners, privateOwner],
      );
      return rows;
    });
  }

  completion(participantId: string, tripId: string) {
    return this.database.transaction(async (client) => {
      const { rows: [fact] } = await client.query<Completion>(
        `SELECT trip_id, participant_id, organizer_id FROM travel.active_trip_completions
         WHERE (trip_id, participant_id) = ($1, $2) AND organizer_id IS NOT NULL`,
        [tripId, participantId],
      );
      return fact;
    });
  }

  completionFactState(participantId: string, tripId: string): Promise<CompletionFactState | undefined> {
    return this.database.transaction(async (client) => {
      const { rows: [fact] } = await client.query<CompletionFactState>(
        `SELECT c.id AS completion_id, CASE WHEN r.completion_id IS NULL THEN 1 ELSE 2 END AS fact_version,
                CASE WHEN r.completion_id IS NULL THEN 'confirmed' ELSE 'revoked' END AS status
         FROM travel.trip_completions c LEFT JOIN travel.trip_completion_revocations r ON r.completion_id = c.id
         WHERE (c.trip_id, c.participant_id) = ($1, $2)`,
        [tripId, participantId],
      );
      return fact;
    });
  }

  completionState(userId: string, tripId: string): Promise<'ready' | 'confirmed' | 'unavailable'> {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ status: 'ready' | 'confirmed' | 'unavailable' }>(
        `SELECT CASE
          WHEN EXISTS (SELECT FROM travel.active_trip_completions WHERE (trip_id, participant_id) = ($1, $2)) THEN 'confirmed'
          WHEN EXISTS (SELECT FROM travel.trip_completions WHERE (trip_id, participant_id) = ($1, $2)) THEN 'unavailable'
          WHEN EXISTS (
            SELECT FROM travel.trips t WHERE t.id = $1 AND t.lifecycle = 'completed' AND t.archived_at IS NULL
              AND (t.organization_id IS NULL OR $3::boolean)
              AND (t.owner_user_id = $2 OR EXISTS (SELECT FROM travel.trip_participants p
                WHERE p.trip_id = t.id AND p.user_id = $2 AND p.status = 'confirmed'))
          ) THEN 'ready'
          ELSE 'unavailable' END AS status`, [tripId, userId, this.organizationCompletionEnabled],
      );
      return rows[0]!.status;
    });
  }

  milestones(counts: number[], query: TravelFeedQuery) {
    return this.completionMilestones(counts, query, false);
  }

  completionMilestonesForBackfill(counts: number[], owners: string[], asOf: string) {
    return this.completionMilestones(counts, { owners, asOf, limit: owners.length * counts.length }, true);
  }

  private completionMilestones(
    counts: number[], { owners, after, asOf, includeIds, excludeIds, limit }: TravelFeedQuery, historical: boolean,
  ) {
    const table = historical ? 'travel.trip_completions' : 'travel.active_trip_completions';
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<CompletionMilestone>(
        `WITH ordered AS (
           SELECT id, participant_id, confirmed_at,
                  row_number() OVER (PARTITION BY participant_id ORDER BY confirmed_at, id)::int AS completed
           FROM ${table}
           WHERE ($2::uuid[] IS NULL OR participant_id = ANY($2))
             AND ($3::timestamptz IS NULL OR confirmed_at <= $3)
             AND ($6::uuid[] IS NULL OR participant_id IN (
               SELECT participant_id FROM ${table} WHERE id = ANY($6)
             ))
         ), selected AS (
           SELECT id, participant_id, confirmed_at, completed FROM ordered WHERE completed = ANY($1::int[])
             AND ($4::timestamptz IS NULL OR (confirmed_at, id) < ($4, $5::uuid))
             AND ($6::uuid[] IS NULL OR id = ANY($6))
             AND ($7::uuid[] IS NULL OR NOT id = ANY($7))
           ORDER BY confirmed_at DESC, id DESC LIMIT $8
         )
         SELECT m.id, m.participant_id, m.completed,
                to_char(m.confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
                ARRAY(SELECT source.trip_id FROM ${table} source WHERE source.participant_id = m.participant_id
                  AND (source.confirmed_at, source.id) <= (m.confirmed_at, m.id)
                  ORDER BY source.confirmed_at, source.id) AS source_ids
         FROM selected m ORDER BY m.confirmed_at DESC, m.id DESC`,
        [counts, owners, asOf ?? null, after?.published_at ?? null, after?.id ?? null, includeIds ?? null, excludeIds ?? null, limit],
      );
      return rows;
    });
  }

  completionFeedBackfillBoundary(): Promise<string> {
    return this.database.transaction(async (client) => {
      const { rows: [result] } = await client.query<{ as_of: string }>(
        `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS as_of
         WHERE NOT EXISTS (SELECT FROM travel.trip_completion_revocations)`,
      );
      if (!result) {
        throw new Error('Trip completion feed backfill requires completion history without revocations');
      }
      return result.as_of;
    });
  }

  completionMilestoneOwners(after: string | null, asOf: string, limit: number): Promise<string[]> {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ participant_id: string }>(
        `SELECT DISTINCT participant_id FROM travel.trip_completions
         WHERE ($1::uuid IS NULL OR participant_id > $1) AND confirmed_at <= $2
         ORDER BY participant_id LIMIT $3`,
        [after, asOf, limit],
      );
      return rows.map(row => row.participant_id);
    });
  }

  publishedCompletionTripIds(userId: string) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ trip_id: string }>(
        `SELECT trip_id FROM travel.active_trip_completions
         WHERE participant_id = $1 AND source_scope = 'published'`, [userId],
      );
      return rows.map(row => row.trip_id);
    });
  }

  organizerMilestones(owners: string[] | null, thresholds: number[]) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<OrganizerMilestone>(
        `WITH first_completions AS (
           SELECT organizer_id, trip_id, min(confirmed_at) AS confirmed_at FROM travel.active_trip_completions
           WHERE organizer_id <> participant_id AND ($1::uuid[] IS NULL OR organizer_id = ANY($1))
           GROUP BY organizer_id, trip_id
         ), ordered AS (
           SELECT organizer_id, trip_id, confirmed_at,
                  row_number() OVER (PARTITION BY organizer_id ORDER BY confirmed_at, trip_id)::int AS threshold
           FROM first_completions
         ), milestones AS (
           SELECT organizer_id, confirmed_at, threshold,
                  array_agg(trip_id) OVER (PARTITION BY organizer_id ORDER BY threshold ROWS UNBOUNDED PRECEDING) AS source_ids
           FROM ordered WHERE threshold <= $3
         )
         SELECT organizer_id, threshold, source_ids, to_char(confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at
         FROM milestones WHERE threshold = ANY($2::int[])`,
        [owners, thresholds, Math.max(...thresholds)],
      );
      return rows;
    });
  }

  completionSourceVisibility(entries: readonly CompletionSourceEntry[]): Promise<Map<string, boolean>> {
    if (!entries.length) {
      return Promise.resolve(new Map());
    }
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ id: string; published: boolean }>(
        `SELECT entry.id, bool_and(source_visibility.published) AS published
         FROM jsonb_to_recordset($1::jsonb) AS entry(id uuid, participant_id uuid, source_ids uuid[], kind text)
         CROSS JOIN LATERAL (
           SELECT count(fact.id) > 0 AS active, bool_or(fact.source_scope = 'published') AS published
           FROM unnest(entry.source_ids) AS source(trip_id)
           LEFT JOIN travel.active_trip_completions fact ON fact.trip_id = source.trip_id
             AND ((entry.kind = 'travel' AND fact.participant_id = entry.participant_id)
               OR (entry.kind = 'organizing' AND fact.organizer_id = entry.participant_id
                 AND fact.participant_id <> entry.participant_id))
           GROUP BY source.trip_id
         ) source_visibility
         GROUP BY entry.id
         HAVING bool_and(source_visibility.active)`,
        [JSON.stringify(entries)],
      );
      return new Map(rows.map(row => [row.id, row.published]));
    });
  }

  confirmCompletion(editor: TravelEditor, tripId: string, correlationId: string = randomUUID()) {
    return this.database.transaction(async (client) => {
      const userId = editor.userId;
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended(\'travel.trip_completions:\' || $1, 0))', [userId]);
      const { rows: [trip] } = await client.query<{
        owner_user_id: string | null;
        organization_id: string | null;
        eligible: boolean;
        source_publication_id: string | null;
      }>(
        `SELECT owner_user_id, organization_id,
                (lifecycle = 'completed' AND archived_at IS NULL AND (organization_id IS NULL OR $2::boolean)) AS eligible,
                CASE WHEN visibility = 'public' THEN publication_id END AS source_publication_id
         FROM travel.trips WHERE id = $1 FOR UPDATE`,
        [tripId, this.organizationCompletionEnabled],
      );
      await editor.confirmSession();
      const { rows: [existing] } = await client.query<CompletionFact & { revoked: boolean }>(
        `SELECT c.trip_id, c.participant_id, c.organizer_id, c.organization_id, r.completion_id IS NOT NULL AS revoked
         FROM travel.trip_completions c LEFT JOIN travel.trip_completion_revocations r ON r.completion_id = c.id
         WHERE (c.trip_id, c.participant_id) = ($1, $2)`,
        [tripId, userId],
      );
      if (existing) {
        const { revoked, ...completion } = existing;
        if (revoked) {
          throw new BffProblem('NOT_FOUND');
        }
        return completion;
      }
      if (!trip?.eligible) {
        throw new BffProblem('NOT_FOUND');
      }
      if (trip.owner_user_id === userId) {
        await client.query(
          'INSERT INTO travel.trip_participants (trip_id, user_id) VALUES ($1, $2) ON CONFLICT (trip_id,user_id) WHERE status = \'confirmed\' DO NOTHING',
          [tripId, userId],
        );
      }
      const { rows: [fact] } = await client.query<CompletionFact & { id: string; occurred_at: Date }>(
        `INSERT INTO travel.trip_completions (
           trip_id, participant_id, participant_entry_id, organizer_id, organization_id, confirmed_at, source_scope, source_publication_id
         )
         SELECT trip_id, user_id, id, $3, $4, greatest(clock_timestamp(), (
           SELECT max(confirmed_at) + interval '1 microsecond' FROM travel.trip_completions WHERE participant_id = $2
         )), $5, $6 FROM travel.trip_participants
         WHERE trip_id = $1 AND user_id = $2 AND status = 'confirmed'
         RETURNING id, trip_id, participant_id, organizer_id, organization_id, clock_timestamp() AS occurred_at`,
        [tripId, userId, trip.owner_user_id, trip.organization_id, trip.source_publication_id ? 'published' : 'closed', trip.source_publication_id],
      );
      if (!fact) {
        throw new BffProblem('NOT_FOUND');
      }
      const { id, occurred_at, ...completion } = fact;
      await client.query(
        `INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id, occurred_at)
         VALUES ($1, $2, 'trip.participant.complete', $3, $4)`,
        [tripId, userId, id, occurred_at],
      );
      await publishCompletionEvent(client, id, completion, 'trip.completion.confirmed', occurred_at, correlationId);
      return completion;
    });
  }
}
