import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { Organizations } from '../commerce/organizations.js';
import { PublishedDepartureOffers } from '../commerce/published-departure-offers.js';
import type { PaidDepartureOffer } from '../contracts/paid-departure-offer.js';
import type {
  GeoManifest,
  GeoPublicationService,
} from '../geo/publication/geo-publication.service.js';
import { BffProblem } from '../http/bff-problem.js';
import { fingerprint } from '../publication/publication-input.js';
import type {
  publishInput,
  unpublishInput,
} from '../publication/publication-input.js';
import {
  claimPaidDepartureOffer,
  paidDepartureOffer,
  storePaidDepartureOffer,
} from './paid-departure-publication.js';
import {
  checkRevision,
  closeActiveTripInvitations,
  failPending,
  manifestColumns,
  publicationEvent,
  publicationTrip,
  revokePublication,
  tripManagementSql,
  withTripManagement,
} from './publication-state.js';
import type { PublicationTrip } from './publication-state.js';
import { TravelDatabase } from './travel-database.js';
import { PAID_DEPARTURE_PUBLICATION_ENABLED } from './travel.config.js';
import {
  enrollmentOpenSql,
  participantCountSql,
} from './trip-applications.js';
import { getDraft } from './travel.service.js';
import type { TravelEditor } from './travel.service.js';

interface Operation {
  id: string;
  status: 'pending' | 'succeeded' | 'failed';
  initiator_user_id: string;
  expected_trip_revision_id: string;
  expected_publication_id: string | null;
  result_trip_revision_id: string | null;
  error_code: string | null;
  expired: boolean;
  request_fingerprint: string;
  publication_id: string | null;
  paid_activation: 'pending' | 'cancelled' | null;
}

const operationColumns = `o.id, o.status, o.initiator_user_id, o.expected_trip_revision_id, o.expected_publication_id,
  o.result_trip_revision_id, o.error_code, o.deadline_at <= clock_timestamp() AS expired, o.request_fingerprint,
  (SELECT publication_id FROM travel.trip_versions WHERE operation_id = o.id) AS publication_id,
  (SELECT CASE WHEN p.withdrawn_at IS NULL THEN 'pending' ELSE 'cancelled' END
   FROM travel.paid_departure_publications p WHERE p.offer_revision_id = o.id AND p.activated_at IS NULL) AS paid_activation`;

function result(op: Operation) {
  const operation_id = op.id;
  if (op.paid_activation === 'cancelled') {
    return { operation_id, status: 'failed' as const, code: 'PUBLICATION_CANCELLED' };
  }
  if (op.status === 'pending' || op.paid_activation === 'pending') {
    return { operation_id, status: 'pending' as const };
  }
  if (op.status === 'failed') {
    return { operation_id, status: op.status, code: op.error_code! };
  }
  return {
    operation_id,
    status: op.status,
    publication_id: op.publication_id!,
    trip_revision_id: op.result_trip_revision_id!,
  };
}

async function previous(
  client: PoolClient, tripId: string, userId: string, kind: string, key: string, hash: string,
) {
  const { rows: [op] } = await client.query<Operation>(
    `SELECT ${operationColumns} FROM travel.route_operations o
     WHERE o.trip_id = $1 AND o.initiator_user_id = $2 AND o.kind = $3 AND o.idempotency_key = $4`,
    [tripId, userId, kind, key],
  );
  if (op && op.request_fingerprint !== hash) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  return op;
}

async function editablePublicationTrip(client: PoolClient, editor: TravelEditor, tripId: string, organizationId: string | null) {
  const trip = await publicationTrip(client, tripId, editor.userId, organizationId);
  if (trip.archived_at) {
    throw new BffProblem('NOT_FOUND');
  }
  await editor.confirmSession();
  return trip;
}

export type Job = { id: string; trip_id: string };
type Verified = Awaited<ReturnType<GeoPublicationService['verify']>>;

export async function publishedMeeting(client: PoolClient, schedule: Verified['startSchedule'], firstDayDate: string | null | undefined) {
  const date = schedule?.local_date ?? firstDayDate;
  if (!schedule || !date) {
    return undefined;
  }
  const { rows: [result] } = await client.query<{ at: Date }>(
    `WITH local_clock AS (
       SELECT $1::date + $2::time AS wall_clock, name AS zone
       FROM pg_catalog.pg_timezone_names WHERE lower(name) = lower($3) LIMIT 1
     ), anchor AS (
       SELECT wall_clock, zone, wall_clock AT TIME ZONE zone AS instant FROM local_clock
     ), matching AS (
       SELECT DISTINCT candidate.at
       FROM anchor
       CROSS JOIN LATERAL unnest(ARRAY[instant - interval '24 hours', instant, instant + interval '24 hours']) samples(at)
       CROSS JOIN LATERAL (
         SELECT (wall_clock - ((samples.at AT TIME ZONE zone) - (samples.at AT TIME ZONE 'UTC'))) AT TIME ZONE 'UTC' AS at
       ) candidate
       WHERE candidate.at AT TIME ZONE zone = wall_clock
     ) SELECT min(at) AS at FROM matching HAVING count(*) = 1`,
    [date, schedule.local_time, schedule.timezone],
  );
  return result && { at: result.at, timezone: schedule.timezone };
}

@Injectable()
export class PublicationService {
  constructor(
    @Inject(TravelDatabase) private readonly database: TravelDatabase,
    @Inject(Organizations) private readonly organizations: Organizations,
    @Inject(PublishedDepartureOffers) private readonly offers: PublishedDepartureOffers,
    @Inject(PAID_DEPARTURE_PUBLICATION_ENABLED) private readonly paidDeparturePublication: boolean,
  ) {}

  private canPublishOrganizationTrip(trip: PublicationTrip) {
    return trip.organization_publication_available || (this.paidDeparturePublication && trip.paid_publication_eligible);
  }

  async claimPaidOffer() {
    if (this.paidDeparturePublication) {
      return this.database.transaction(claimPaidDepartureOffer);
    }
  }

  async acknowledgePaidOffer(offer: PaidDepartureOffer, outcome: 'active' | 'closed') {
    await this.database.transaction(async (client) => {
      const trip = await publicationTrip(client, offer.trip_id);
      if (trip.publication_id !== offer.publication_id || trip.organization_id !== offer.organization_id) {
        return;
      }
      const active = outcome === 'active' && await this.offers.isActive(offer);
      const { rows: [op] } = await client.query<{ initiator_user_id: string }>(
        `UPDATE travel.paid_departure_publications p SET activated_at = CASE WHEN $4::boolean THEN clock_timestamp() END,
           withdrawn_at = CASE WHEN NOT $4 THEN clock_timestamp() END
         FROM travel.route_operations o WHERE p.offer_revision_id = o.id AND (p.trip_id, p.publication_id, p.offer_revision_id) = ($1,$2,$3)
           AND p.activated_at IS NULL AND p.withdrawn_at IS NULL
         RETURNING o.initiator_user_id`,
        [offer.trip_id, offer.publication_id, offer.offer_revision_id, active],
      );
      if (op && active) {
        await client.query('UPDATE travel.trips SET version = version + 1 WHERE id = $1', [offer.trip_id]);
        await publicationEvent(client, offer.trip_id, op.initiator_user_id, offer.offer_revision_id, 'trip.published', offer.publication_id);
        this.database.afterCommit(client, () => this.database.chatAccessChanged.emit('changed', offer.trip_id));
      }
    });
  }

  private managed<T>(
    tripId: string, actorId: string, execute: (client: PoolClient, organizationId: string | null) => Promise<T>,
  ) {
    return withTripManagement(this.database, this.organizations, tripId, actorId, organizationId =>
      this.database.transaction(client => execute(client, organizationId)));
  }

  claim(phase: 'prepare' | 'release') {
    const condition = phase === 'prepare'
      ? `kind = 'publish' AND status = 'pending'
         AND NOT EXISTS (SELECT FROM travel.trip_departure_reschedules r WHERE r.operation_id = route_operations.id)`
      : 'release_requested_at IS NOT NULL AND release_acknowledged_at IS NULL';
    return this.database.transaction(async (client) => {
      const { rows: [job] } = await client.query<Job>(
        `WITH next_job AS (
           SELECT id FROM travel.route_operations WHERE ${condition} AND ${phase}_next_attempt_at <= clock_timestamp()
           ORDER BY ${phase}_next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
         ) UPDATE travel.route_operations o SET ${phase}_attempt_count = ${phase}_attempt_count + 1,
           ${phase}_next_attempt_at = clock_timestamp() + make_interval(secs => power(2, least(5, ${phase}_attempt_count))::int)
         FROM next_job WHERE o.id = next_job.id RETURNING o.id, o.trip_id`,
      );
      return job;
    });
  }

  acknowledgeRelease(job: Job) {
    return this.database.transaction(client => client.query(
      `UPDATE travel.route_operations SET release_acknowledged_at = clock_timestamp(), release_next_attempt_at = NULL
         WHERE id = $1 AND release_requested_at IS NOT NULL AND release_acknowledged_at IS NULL`, [job.id],
    ));
  }

  publish(editor: TravelEditor, tripId: string, key: string, command: ReturnType<typeof publishInput>) {
    const hash = fingerprint(command);
    return this.managed(tripId, editor.userId, async (client, organizationId) => {
      const trip = await editablePublicationTrip(client, editor, tripId, organizationId);
      const prior = await previous(client, tripId, editor.userId, 'publish', key, hash);
      if (prior) {
        return result(prior);
      }
      checkRevision(trip, command.trip_revision_id);
      const { rowCount: rescheduling } = await client.query(
        `SELECT FROM travel.trip_departure_reschedules r JOIN travel.route_operations o ON o.id = r.operation_id
         WHERE r.trip_id = $1 AND (o.status = 'pending'
           OR (o.status = 'succeeded' AND r.adopted_at IS NULL AND o.id = (
             SELECT operation_id FROM travel.trip_versions WHERE (trip_id, publication_id) = ($1, $2)
           )))`, [tripId, trip.publication_id],
      );
      if (rescheduling) {
        throw new BffProblem('TRIP_REVISION_CONFLICT');
      }
      if (trip.visibility !== 'public' || (organizationId && !this.canPublishOrganizationTrip(trip))) {
        throw new BffProblem('INVALID_PUBLICATION_MANIFEST');
      }
      const { rows: days } = await client.query<{ day_id: string; position: number; route_id: string | null }>(
        `SELECT d.id AS day_id, d.position, r.id AS route_id FROM travel.trip_days d LEFT JOIN travel.routes r
         ON r.trip_day_id = d.id AND r.trip_id = d.trip_id AND r.archived_at IS NULL
         WHERE d.trip_id = $1 AND d.archived_at IS NULL ORDER BY d.position`, [tripId],
      );
      if (days.length !== command.routes.length || days.some((day, index) =>
        day.day_id !== command.routes[index]?.day_id || day.route_id !== command.routes[index]?.route_id)) {
        throw new BffProblem('INVALID_PUBLICATION_MANIFEST');
      }
      const id = randomUUID();
      await client.query(
        `INSERT INTO travel.route_operations (id, trip_id, initiator_user_id, kind, expected_trip_revision_id,
         expected_publication_id, idempotency_key, request_fingerprint, deadline_at)
         VALUES ($1,$2,$3,'publish',$4,$5,$6,$7,clock_timestamp() + interval '2 minutes')`,
        [id, tripId, editor.userId, trip.trip_revision_id, trip.publication_id, key, hash],
      );
      await client.query(
        `INSERT INTO travel.route_operation_routes (trip_id, operation_id, day_id, route_id, route_revision_id, day_position)
         SELECT $1,$2,day_id,route_id,route_revision_id,position FROM jsonb_to_recordset($3::jsonb)
           AS routes(day_id uuid, route_id uuid, route_revision_id uuid, position integer)`,
        [tripId, id, JSON.stringify(command.routes.map((route, i) => ({ ...route, position: days[i]!.position })))],
      );
      await client.query(
        `INSERT INTO travel.route_operation_pois (trip_id, operation_id, poi_id) SELECT $1,$2,unnest($3::uuid[])`,
        [tripId, id, command.poi_ids],
      );
      await client.query('UPDATE travel.route_operations SET manifest_sealed_at = clock_timestamp() WHERE id = $1', [id]);
      return { operation_id: id, status: 'pending' as const };
    });
  }

  status(userId: string, tripId: string, operationId: string) {
    return this.managed(tripId, userId, async (client, organizationId) => {
      const { rows: [op] } = await client.query<Operation>(
        `SELECT ${operationColumns} FROM travel.route_operations o JOIN travel.trips t ON t.id = o.trip_id
         WHERE t.id = $1 AND ${tripManagementSql} AND t.archived_at IS NULL AND o.id = $4
           AND o.kind = 'publish' AND o.initiator_user_id = $2
           AND NOT EXISTS (SELECT FROM travel.trip_departure_reschedules r WHERE r.operation_id = o.id)`, [tripId, userId, organizationId, operationId],
      );
      if (!op) {
        throw new BffProblem('NOT_FOUND');
      }
      return result(op);
    });
  }

  unpublish(editor: TravelEditor, tripId: string, key: string, command: ReturnType<typeof unpublishInput>) {
    const hash = fingerprint(command);
    return this.managed(tripId, editor.userId, async (client, organizationId) => {
      const trip = await editablePublicationTrip(client, editor, tripId, organizationId);
      const prior = await previous(client, tripId, editor.userId, 'unpublish', key, hash);
      if (prior) {
        return { publication_id: null, trip_revision_id: prior.result_trip_revision_id! };
      }
      checkRevision(trip, command.trip_revision_id);
      if (command.publication_id !== trip.publication_id) {
        throw new BffProblem('TRIP_REVISION_CONFLICT', { currentTripRevisionId: trip.trip_revision_id });
      }
      const id = randomUUID();
      const revision = await revokePublication(client, trip, editor.userId, id, 'unpublish', this.offers);
      await client.query(
        `INSERT INTO travel.route_operations (id, trip_id, initiator_user_id, kind, status, expected_trip_revision_id,
         expected_publication_id, idempotency_key, request_fingerprint, result_trip_revision_id, finished_at)
         VALUES ($1,$2,$3,'unpublish','succeeded',$4,$5,$6,$7,$8,clock_timestamp())`,
        [id, tripId, editor.userId, trip.trip_revision_id, trip.publication_id, key, hash, revision],
      );
      if (trip.publication_id) {
        this.database.afterCommit(client, () => this.database.chatAccessChanged.emit('changed', tripId));
      }
      return { publication_id: null, trip_revision_id: revision };
    });
  }

  archive(editor: TravelEditor, tripId: string, key: string, command: { trip_revision_id: string }) {
    const hash = fingerprint(command);
    return this.database.transaction(async (client) => {
      const trip = await publicationTrip(client, tripId, editor.userId);
      await editor.confirmSession();
      const { rows: [prior] } = await client.query<{ request_fingerprint: string; response: { publication_id: null; trip_revision_id: string } }>(
        `SELECT request_fingerprint, response FROM travel.draft_commands
         WHERE actor_user_id = $1 AND action = 'trip.archive' AND target_id = $2 AND idempotency_key = $3`,
        [editor.userId, tripId, key],
      );
      if (prior) {
        if (prior.request_fingerprint !== hash) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        return prior.response;
      }
      if (trip.archived_at) {
        throw new BffProblem('NOT_FOUND');
      }
      checkRevision(trip, command.trip_revision_id);
      const revision = await revokePublication(client, trip, editor.userId, key, 'archive', this.offers);
      const response = { publication_id: null, trip_revision_id: revision };
      await client.query(
        `INSERT INTO travel.draft_commands (actor_user_id, action, target_id, idempotency_key, request_fingerprint, trip_id, response)
         VALUES ($1,'trip.archive',$2,$3,$4,$2,$5)`, [editor.userId, tripId, key, hash, response],
      );
      await client.query(
        `INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id) VALUES ($1,$2,'trip.archive',$1)`,
        [tripId, editor.userId],
      );
      this.database.afterCommit(client, () => this.database.chatAccessChanged.emit('changed', tripId));
      return response;
    });
  }

  private async pending<T>(
    job: Job, execute: (client: PoolClient, trip: PublicationTrip, op: Operation, representative: string | null) => Promise<T>,
  ) {
    const scope = await this.database.transaction(async (client) => {
      const { rows: [found] } = await client.query<{ organization_id: string | null; initiator_user_id: string }>(
        `SELECT t.organization_id, o.initiator_user_id FROM travel.route_operations o
         JOIN travel.trips t ON t.id = o.trip_id
         WHERE o.id = $1 AND o.trip_id = $2 AND o.kind = 'publish' AND o.status = 'pending'`, [job.id, job.trip_id],
      );
      return found;
    });
    if (!scope) {
      return null;
    }
    const { organization_id, initiator_user_id } = scope;
    if (!organization_id) {
      return this.finishPending(job, execute, null);
    }
    let authorized = false;
    try {
      return await this.organizations.withDepartureAccess(organization_id, initiator_user_id, async (client) => {
        const representative = await this.organizations.departureRepresentative(client, organization_id);
        authorized = true;
        return this.finishPending(job, execute, representative);
      });
    }
    catch (error) {
      if (authorized || !(error instanceof BffProblem) || error.code !== 'NOT_FOUND') {
        throw error;
      }
      return this.finishPending(job, execute, null);
    }
  }

  private finishPending<T>(
    job: Job, execute: (client: PoolClient, trip: PublicationTrip, op: Operation, representative: string | null) => Promise<T>,
    representative: string | null,
  ) {
    return this.database.transaction(async (client) => {
      const trip = await publicationTrip(client, job.trip_id);
      const { rows: [op] } = await client.query<Operation>(
        `SELECT ${operationColumns} FROM travel.route_operations o WHERE o.id = $1 AND o.trip_id = $2 FOR UPDATE OF o`,
        [job.id, job.trip_id],
      );
      if (!op || op.status !== 'pending') {
        return null;
      }
      const canPublish = trip.organization_id
        ? representative !== null && this.canPublishOrganizationTrip(trip)
        : trip.owner_user_id === op.initiator_user_id;
      const failure = op.expired
        ? 'PUBLICATION_TIMED_OUT'
        : trip.archived_at || trip.visibility !== 'public' || !canPublish
          ? 'PUBLICATION_PRECONDITION_FAILED'
          : trip.trip_revision_id !== op.expected_trip_revision_id || trip.publication_id !== op.expected_publication_id
            ? 'TRIP_REVISION_CONFLICT'
            : null;
      if (failure) {
        await failPending(client, trip.trip_id, failure, job.id);
        return null;
      }
      return execute(client, trip, op, representative);
    });
  }

  manifest(job: Job) {
    return this.pending(job, async (client) => {
      const { rows: [manifest] } = await client.query<GeoManifest>(
        `SELECT o.id AS "operationId", o.trip_id AS "tripId", ${manifestColumns('o.id')}
         FROM travel.route_operations o WHERE o.id = $1 AND o.manifest_sealed_at IS NOT NULL`, [job.id],
      );
      if (!manifest) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return manifest;
    });
  }

  fail(job: Job, code: string) {
    return this.pending(job, client => failPending(client, job.trip_id, code, job.id));
  }

  commit(job: Job, verified: Verified) {
    return this.pending(job, async (client, trip, op, representative) => {
      const draft = await getDraft(client, op.initiator_user_id, trip.trip_id, trip.organization_id);
      const { rows: [state] } = await client.query<{ lifecycle: string; version: string; confirmed_participants: number }>(
        `SELECT lifecycle, version + 1 AS version, seats.confirmed_participants FROM travel.trips t ${participantCountSql} WHERE t.id = $1`, [trip.trip_id],
      );
      if (draft.free_capacity !== null && state!.confirmed_participants > draft.free_capacity) {
        await failPending(client, trip.trip_id, 'PUBLICATION_PRECONDITION_FAILED', job.id);
        return;
      }
      const meeting = await publishedMeeting(client, verified.startSchedule, draft.days[0]?.local_date);
      const snapshot = {
        title: draft.title,
        description: draft.description,
        start_date: draft.start_date,
        end_date: draft.end_date,
        timezone: draft.timezone ?? meeting?.timezone ?? null,
        free_capacity: draft.free_capacity,
        difficulty: draft.difficulty,
        participation_rules: draft.participation_rules,
        admission_mode: draft.admission_mode,
        equipment: draft.equipment,
        lifecycle: state!.lifecycle,
        trip_type: verified.tripType,
        days: draft.days.map(({ position, local_date, description }) => ({ position, local_date, description })),
      };
      const publicationId = randomUUID();
      const offer = trip.paid_publication_eligible
        ? await paidDepartureOffer(client, trip.trip_id, publicationId, job.id, snapshot.timezone, meeting?.at ?? null)
        : undefined;
      if (trip.paid_publication_eligible && !offer) {
        await failPending(client, trip.trip_id, 'PUBLICATION_PRECONDITION_FAILED', job.id);
        return;
      }
      const revision = randomUUID();
      const { rowCount } = await client.query(
        `WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS at)
         UPDATE travel.route_operations SET status = 'succeeded', finished_at = instant.at, result_trip_revision_id = $2
         FROM instant WHERE id = $1 AND instant.at < deadline_at`, [job.id, revision],
      );
      if (!rowCount) {
        await failPending(client, trip.trip_id, 'PUBLICATION_TIMED_OUT', job.id);
        return;
      }
      await client.query(
        `INSERT INTO travel.trip_versions (publication_id, trip_id, trip_version, operation_id, snapshot, cover_id, meeting_at, meeting_timezone)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [publicationId, trip.trip_id, state!.version, job.id, snapshot, draft.cover_id, meeting?.at ?? null, meeting?.timezone ?? null],
      );
      if (offer) {
        await storePaidDepartureOffer(client, offer);
      }
      const { rows: [enrollment] } = await client.query<{ remains_open: boolean }>(
        `SELECT count(*) = 2 AS remains_open FROM travel.trips t JOIN travel.trip_versions v
         ON v.trip_id = t.id AND v.publication_id IN (t.publication_id, $2)
         WHERE t.id = $1 AND ${enrollmentOpenSql}`, [trip.trip_id, publicationId],
      );
      if (!enrollment!.remains_open) {
        await closeActiveTripInvitations(client, trip.trip_id);
      }
      await client.query(
        `UPDATE travel.trips SET publication_id = $2, trip_revision_id = $3, organization_representative_user_id = $4, version = version + 1,
         access_generation = access_generation + 1, updated_at = greatest(updated_at, clock_timestamp()) WHERE id = $1`,
        [trip.trip_id, publicationId, revision, representative],
      );
      await client.query(
        `INSERT INTO travel.trip_catalog_entries (trip_id, publication_id, start_geog, search_text, first_local_date, trip_type, difficulty)
         VALUES ($1,$2,public.ST_SetSRID(public.ST_MakePoint($3,$4),4326)::public.geography,$5,$6,$7,$8)
         ON CONFLICT (trip_id) DO UPDATE SET publication_id = EXCLUDED.publication_id, start_geog = EXCLUDED.start_geog,
           search_text = EXCLUDED.search_text, first_local_date = EXCLUDED.first_local_date,
           trip_type = EXCLUDED.trip_type, difficulty = EXCLUDED.difficulty`,
        [trip.trip_id, publicationId, verified.start.lon, verified.start.lat, draft.title, draft.start_date, verified.tripType, draft.difficulty],
      );
      if (!offer) {
        await publicationEvent(client, trip.trip_id, op.initiator_user_id, job.id, 'trip.published', publicationId);
        this.database.afterCommit(client, () => this.database.chatAccessChanged.emit('changed', trip.trip_id));
      }
    });
  }
}
