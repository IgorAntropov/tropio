import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { GeoManifest } from '../geo/publication/geo-publication.service.js';
import { BffProblem } from '../http/bff-problem.js';
import type {
  catalogInput,
  CatalogPosition,
} from '../publication/publication-input.js';
import { paidPublicationVisibleSql } from './paid-departure-publication.js';
import {
  manifestColumns,
  tripOrganizerSql,
} from './publication-state.js';
import { TravelDatabase } from './travel-database.js';
import type { TripCoverFile } from './trip-cover.js';
import type {
  AdmissionMode,
  EquipmentItem,
} from './travel-input.js';
import {
  applicationsOpenSql,
  automaticTripStartSql,
  enrollmentOpenSql,
  participantCountSql,
} from './trip-applications.js';
import { recipientInvitationStatusSql } from './trip-friend-invitations.js';

interface Snapshot {
  equipment?: EquipmentItem[];
  title: string;
  description: string | null;
  start_date: string | null;
  end_date: string | null;
  difficulty: string | null;
  free_capacity: number | null;
  admission_mode?: AdmissionMode;
  trip_type: 'foot' | 'bicycle' | 'car' | 'combined' | null;
  lifecycle: 'planned' | 'in_progress' | 'completed' | 'cancelled';
  days: { position: number; local_date: string | null; description: string | null }[];
}

export interface Candidate extends GeoManifest {
  organization_id?: string | null;
  cover_id: string | null;
  ownerId: string;
  starting_soon: boolean;
  current_lifecycle: Snapshot['lifecycle'];
  applications_open: boolean;
  confirmed_participants: number;
  meeting?: { at: string; timezone: string } | null;
  publication_id: string;
  access_generation: string;
  snapshot: Snapshot;
}

type InvitationCandidate = Candidate & { participation_status: 'owner' | 'joined' | 'pending' | null };

interface FilterOption {
  value: string;
  label: string;
}

export interface FeedPosition {
  id: string;
  published_at: string;
}

export interface FeedCandidate extends Candidate {
  entry_id: string;
  published_at: string;
  completed: boolean;
}

export interface TravelFeedQuery {
  owners: string[] | null;
  after?: FeedPosition | null;
  asOf?: string;
  includeIds?: string[];
  excludeIds?: string[];
  limit: number;
}

export const startingSoonSql = `(t.lifecycle = 'planned' AND COALESCE(
  tstzrange(statement_timestamp(), statement_timestamp() + interval '24 hours', '()') @>
    COALESCE(${automaticTripStartSql}, v.meeting_at, (v.snapshot->>'start_date')::date::timestamp AT TIME ZONE COALESCE(v.snapshot->>'timezone', 'UTC')), false))`;

export const candidateQuery = (distance = '0', additionalProjection = '', additionalJoins = '') => `SELECT ${distance} AS distance_m, t.id AS "tripId", ${tripOrganizerSql} AS "ownerId", t.organization_id, t.access_generation, t.lifecycle AS current_lifecycle, ${startingSoonSql} AS starting_soon, v.publication_id, v.operation_id AS "operationId",
  v.snapshot, v.cover_id, seats.confirmed_participants, ${applicationsOpenSql} AS applications_open, ${manifestColumns('v.operation_id')}${additionalProjection}
  FROM travel.trip_catalog_entries c JOIN travel.trips t ON (t.id,t.publication_id) = (c.trip_id,c.publication_id)
  JOIN travel.trip_versions v ON (v.trip_id,v.publication_id) = (t.id,t.publication_id)
  ${participantCountSql}
  ${additionalJoins}
  WHERE t.visibility = 'public' AND t.archived_at IS NULL
    AND ${paidPublicationVisibleSql('v.publication_id')}`;

const meetingProjection = `, CASE WHEN v.meeting_at IS NOT NULL THEN jsonb_build_object(
  'at', to_char(v.meeting_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'timezone', v.meeting_timezone) END AS meeting`;

const confirmedParticipantJoin = 'JOIN travel.trip_participants p ON p.trip_id = t.id AND p.user_id = $1 AND p.status = \'confirmed\'';

const feedEvents = `CROSS JOIN LATERAL (
  SELECT t.id, v.created_at AS published_at, false AS completed
  UNION ALL
  SELECT completion.id, completion.occurred_at, true FROM (
    SELECT id, occurred_at FROM travel.trip_audit_events
    WHERE trip_id = t.id AND action = 'trip.lifecycle.completed' AND t.lifecycle = 'completed'
    ORDER BY occurred_at DESC, id DESC LIMIT 1
  ) completion
) event`;

@Injectable()
export class PublicCatalog {
  constructor(@Inject(TravelDatabase) private readonly database: TravelDatabase) {}

  filterOptions() {
    return this.database.transaction(async (client) => {
      const regions = await client.query<FilterOption>('SELECT code AS value, label FROM travel.catalog_regions ORDER BY label, code');
      const difficulties = await client.query<FilterOption>('SELECT code AS value, label FROM travel.catalog_difficulties ORDER BY position');
      return { regions: regions.rows, difficulties: difficulties.rows };
    });
  }

  candidate(id: string) {
    return this.database.transaction(async (client) => {
      const { rows: [row] } = await client.query<Candidate>(`${candidateQuery('0', meetingProjection)} AND t.id = $1`, [id]);
      return row;
    });
  }

  withTripReviewContext<T>(tripId: string, operate: (candidate: Candidate | undefined) => Promise<T>) {
    return this.database.transaction(async (client) => {
      await client.query('SELECT id FROM travel.trips WHERE id = $1 FOR SHARE', [tripId]);
      const { rows: [candidate] } = await client.query<Candidate>(
        `${candidateQuery()} AND t.id = $1 AND t.lifecycle = 'completed' AND t.organization_id IS NULL`,
        [tripId],
      );
      return operate(candidate);
    });
  }

  withReviewAccess<T>(candidate: Candidate, reviewerId: string, write: () => Promise<T>) {
    return this.database.transaction(async (client) => {
      const { rowCount: eligible } = await client.query(
        `SELECT id FROM travel.trips WHERE id = $1 AND owner_user_id <> $2 AND organization_id IS NULL
           AND publication_id = $3 AND access_generation = $4
           AND visibility = 'public' AND lifecycle = 'completed' AND archived_at IS NULL
         FOR SHARE`,
        [candidate.tripId, reviewerId, candidate.publication_id, candidate.access_generation],
      );
      if (!eligible) {
        throw new BffProblem('NOT_FOUND');
      }
      const { rowCount: joined } = await client.query(
        `SELECT id FROM travel.trip_participants WHERE trip_id = $1 AND user_id = $2
           AND status = 'confirmed' FOR SHARE`,
        [candidate.tripId, reviewerId],
      );
      if (!joined) {
        throw new BffProblem('NOT_FOUND');
      }
      return write();
    });
  }

  invitation(id: string, viewerId: string | null) {
    return this.database.transaction(async (client) => {
      const { rows: [row] } = await client.query<InvitationCandidate>(
        `SELECT candidate.*, CASE
           WHEN candidate."ownerId" = $2::uuid THEN 'owner'
           WHEN EXISTS (SELECT FROM travel.trip_participants WHERE trip_id = candidate."tripId" AND user_id = $2 AND status = 'confirmed') THEN 'joined'
           WHEN EXISTS (SELECT FROM travel.trip_applications WHERE trip_id = candidate."tripId" AND applicant_user_id = $2 AND status = 'pending') THEN 'pending'
         END AS participation_status
         FROM (${candidateQuery('0', meetingProjection)} AND ${enrollmentOpenSql}
           AND EXISTS (SELECT FROM travel.trip_invitations WHERE id = $1 AND trip_id = t.id AND revoked_at IS NULL)
         ) candidate`, [id, viewerId],
      );
      return row;
    });
  }

  organizerCandidates(ownerId: string, after: string | null, limit: number) {
    type ProfileCandidate = Candidate & { authored: boolean; finished: boolean; guided: boolean };
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<ProfileCandidate>(
        `SELECT candidate.*, details.created_by_user_id = $1 AS authored,
           EXISTS (SELECT FROM travel.active_trip_completions
             WHERE trip_id = candidate."tripId" AND participant_id = $1 AND source_scope = 'published') AS finished,
           EXISTS (SELECT FROM travel.active_trip_completions
             WHERE trip_id = candidate."tripId" AND organizer_id = $1 AND participant_id <> $1 AND source_scope = 'published') AS guided
         FROM (${candidateQuery()} AND t.owner_user_id = $1 AND ($2::uuid IS NULL OR t.id > $2)
           ORDER BY t.id LIMIT $3) candidate
         JOIN travel.trips details ON details.id = candidate."tripId" ORDER BY details.id`,
        [ownerId, after, limit],
      );
      return rows;
    });
  }

  cover(candidate: Candidate, coverId: string) {
    return this.database.transaction(async (client) => {
      const { rows: [image] } = await client.query<TripCoverFile>(
        `SELECT c.bytes, c.content_type FROM travel.trips t
         JOIN travel.trip_versions v ON (v.trip_id, v.publication_id) = (t.id, t.publication_id)
         JOIN travel.trip_covers c ON (c.trip_id, c.id) = (v.trip_id, v.cover_id)
         WHERE t.id = $1 AND c.id = $2 AND t.publication_id = $3 AND t.access_generation = $4
           AND t.visibility = 'public' AND t.archived_at IS NULL`,
        [candidate.tripId, coverId, candidate.publication_id, candidate.access_generation],
      );
      return image;
    });
  }

  participationForViewer(userId: string, ids: string[]) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<Candidate & { pending: boolean; joined: boolean; saved: boolean }>(
        `SELECT candidate.*, personal.* FROM (${candidateQuery()} AND t.id = ANY($2::uuid[])) candidate
         CROSS JOIN LATERAL (SELECT
           EXISTS (SELECT FROM travel.trip_applications WHERE trip_id = candidate."tripId" AND applicant_user_id = $1 AND status = 'pending') AS pending,
           EXISTS (SELECT FROM travel.trip_participants WHERE trip_id = candidate."tripId" AND user_id = $1 AND status = 'confirmed') AS joined,
           EXISTS (SELECT FROM travel.trip_favorites WHERE trip_id = candidate."tripId" AND user_id = $1) AS saved
         ) personal
         WHERE personal.pending OR personal.joined OR personal.saved OR candidate."ownerId" = $1
         ORDER BY candidate."tripId"`, [userId, ids],
      );
      return rows;
    });
  }

  departureCancellationCandidates(ids: string[]) {
    return this.database.transaction(async client => (await client.query<Candidate>(
      `${candidateQuery()} AND t.id = ANY($1::uuid[]) AND t.lifecycle = 'cancelled'`, [ids],
    )).rows);
  }

  organizationCandidates(organizationId: string, ids: string[] | null, after: string | null, limit: number) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<Candidate>(`${candidateQuery()}
         AND t.organization_id = $1 AND t.lifecycle <> 'cancelled'
         AND ($2::uuid[] IS NULL OR t.id = ANY($2)) AND ($3::uuid IS NULL OR t.id > $3)
         ORDER BY t.id LIMIT $4`, [organizationId, ids, after, limit]);
      return rows;
    });
  }

  candidates(filters: ReturnType<typeof catalogInput>['filters'], after: CatalogPosition | null, limit: number) {
    const { q, types, start, end, difficulty, bbox, near, radius, region, organizationId } = filters;
    return this.database.transaction(async (client) => {
      const origin = 'public.ST_SetSRID(public.ST_MakePoint(($9::float8[])[1], ($9::float8[])[2]), 4326)::public.geography';
      const distance = `COALESCE(round(public.ST_Distance(c.start_geog, ${origin}))::int, 0)`;
      const { rows } = await client.query<Candidate & { distance_m: number }>(
        `SELECT * FROM (${candidateQuery(distance)}
         AND (($13::uuid IS NULL AND t.lifecycle = 'planned') OR (t.organization_id = $13 AND t.lifecycle <> 'cancelled'))
         AND ($2::text IS NULL OR strpos(lower(c.search_text), lower($2)) > 0)
         AND (cardinality($3::text[]) = 0 OR c.trip_type = ANY($3))
         AND ($4::date IS NULL OR COALESCE((v.snapshot->>'end_date')::date, c.first_local_date) >= $4)
         AND ($5::date IS NULL OR c.first_local_date <= $5)
         AND ($6::text IS NULL OR c.difficulty = $6 OR (c.difficulty IS NOT NULL AND $6 = COALESCE((
           SELECT difficulty_code FROM travel.catalog_difficulty_aliases
           WHERE alias = replace(lower(c.difficulty), 'ё', 'е')
         ), 'other')))
         AND ($7::float8[] IS NULL OR (
           public.ST_X(c.start_geog::public.geometry) BETWEEN ($7)[1] AND ($7)[3]
           AND public.ST_Y(c.start_geog::public.geometry) BETWEEN ($7)[2] AND ($7)[4]))
         AND ($10::float8 IS NULL OR public.ST_DWithin(c.start_geog, ${origin}, $10 * 1000))
         AND ($12::text IS NULL OR EXISTS (
           SELECT FROM travel.catalog_regions r WHERE r.code = $12
           AND public.ST_Covers(r.boundary, c.start_geog::public.geometry)
         ))
         ) candidates
         WHERE ($1::uuid IS NULL OR (distance_m, "tripId") > ($11::int, $1::uuid))
         ORDER BY distance_m, "tripId" LIMIT $8`,
        [after?.id, q, types, start, end, difficulty, bbox, limit, near, radius, after?.distance, region, organizationId],
      );
      return rows;
    });
  }

  feedCandidates({ owners, after, asOf, includeIds, excludeIds, limit }: TravelFeedQuery) {
    return this.database.transaction(async (client) => {
      const projection = `, event.id AS entry_id, event.completed,
        to_char(event.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at`;
      const { rows } = await client.query<FeedCandidate>(
        `${candidateQuery('0', projection, feedEvents)}
         AND t.organization_id IS NULL AND ($1::uuid[] IS NULL OR t.owner_user_id = ANY($1))
         AND ($2::timestamptz IS NULL OR (event.published_at, event.id) < ($2::timestamptz, $3::uuid))
         AND ($5::timestamptz IS NULL OR event.published_at <= $5)
         AND ($6::uuid[] IS NULL OR event.id = ANY($6))
         AND ($7::uuid[] IS NULL OR NOT event.id = ANY($7))
         ORDER BY event.published_at DESC, event.id DESC LIMIT $4`,
        [owners, after?.published_at ?? null, after?.id ?? null, limit, asOf ?? null, includeIds ?? null, excludeIds ?? null],
      );
      return rows;
    });
  }

  feedTripPositions(includeIds: string[], asOf?: string) {
    return this.database.transaction(async client => (await client.query<{ entry_id: string; published_at: string }>(
      `SELECT event.id AS entry_id,
        to_char(event.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at
       FROM travel.trip_catalog_entries c
       JOIN travel.trips t ON (t.id,t.publication_id) = (c.trip_id,c.publication_id)
       JOIN travel.trip_versions v ON (v.trip_id,v.publication_id) = (t.id,t.publication_id)
       ${feedEvents}
       WHERE t.visibility = 'public' AND t.archived_at IS NULL AND t.organization_id IS NULL AND event.id = ANY($1::uuid[])
         AND ($2::timestamptz IS NULL OR event.published_at <= $2)`,
      [includeIds, asOf ?? null],
    )).rows);
  }

  ratingCandidates(owners: string[], after: string | null, limit: number) {
    return this.database.transaction(async client => (await client.query<Candidate>(
      `${candidateQuery()} AND t.owner_user_id = ANY($1::uuid[]) AND ($2::uuid IS NULL OR t.id > $2)
       ORDER BY t.id LIMIT $3`, [owners, after, limit],
    )).rows);
  }

  meetingReminderCandidates(recipient: string, ids: string[]) {
    type MeetingCandidate = Candidate & { participant_entry_id: string; meeting: NonNullable<Candidate['meeting']> };
    return this.database.transaction(async client => (await client.query<MeetingCandidate>(
      `${candidateQuery('0', meetingProjection + ', p.id AS participant_entry_id', confirmedParticipantJoin)}
       AND t.id = ANY($2::uuid[]) AND v.meeting_at IS NOT NULL AND t.lifecycle <> 'cancelled'`,
      [recipient, ids],
    )).rows);
  }

  participationConfirmationCandidates(recipient: string, ids: string[]) {
    return this.database.transaction(async client => (await client.query<Candidate & { participant_entry_id: string }>(
      `${candidateQuery('0', ', p.id AS participant_entry_id', confirmedParticipantJoin)} AND p.id = ANY($2::uuid[])`,
      [recipient, ids],
    )).rows);
  }

  applicationDeclineCandidates(recipient: string, ids: string[]) {
    return this.database.transaction(async client => (await client.query<Candidate & { application_ids: string[] }>(
      candidateQuery('0', ', declined.application_ids', `
        JOIN (
          SELECT trip_id, array_agg(id) AS application_ids FROM travel.trip_applications
          WHERE applicant_user_id = $1 AND id = ANY($2::uuid[]) AND status = 'declined'
          GROUP BY trip_id
        ) declined ON declined.trip_id = t.id`),
      [recipient, ids],
    )).rows);
  }

  participantRemovalCandidates(recipient: string, ids: string[]) {
    return this.database.transaction(async client => (await client.query<Candidate & { participant_entry_ids: string[] }>(
      candidateQuery('0', ', removed.participant_entry_ids', `
        JOIN (
          SELECT trip_id, array_agg(id) AS participant_entry_ids FROM travel.trip_participants
          WHERE user_id = $1 AND id = ANY($2::uuid[]) AND status = 'removed'
          GROUP BY trip_id
        ) removed ON removed.trip_id = t.id`),
      [recipient, ids],
    )).rows);
  }

  friendInvitationCandidates(recipient: string, ids: string[]) {
    return this.database.transaction(async client => (await client.query<Candidate & { invitation_id: string; friendship_id: string }>(
      `${candidateQuery('0', ', i.id AS invitation_id, i.friendship_id', `
         JOIN travel.trip_friend_invitations i ON i.trip_id = t.id AND i.organizer_user_id = t.owner_user_id
           AND i.recipient_user_id = $1 AND i.id = ANY($2::uuid[])`)} AND ${recipientInvitationStatusSql}`,
      [recipient, ids],
    )).rows);
  }

  confirm(candidates: Candidate[], participantId?: string, participantEntries?: string[]) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ id: string; ownerId: string; publication_id: string; access_generation: string; current_lifecycle: Candidate['current_lifecycle'] }>(
        `SELECT id, ${tripOrganizerSql} AS "ownerId", publication_id, access_generation, lifecycle AS current_lifecycle FROM travel.trips t
         WHERE id = ANY($1::uuid[]) AND visibility = 'public' AND archived_at IS NULL AND publication_id IS NOT NULL
           AND ${paidPublicationVisibleSql('t.publication_id')}
           AND ($2::uuid IS NULL OR EXISTS (SELECT FROM travel.trip_participants p
             WHERE p.trip_id = t.id AND p.user_id = $2 AND p.status = 'confirmed'
               AND ($3::uuid[] IS NULL OR p.id = ANY($3))))`,
        [candidates.map(candidate => candidate.tripId), participantId ?? null, participantEntries ?? null],
      );
      return new Map(rows.map(row => [row.id, row]));
    });
  }
}
