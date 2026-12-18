import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { Organizations } from '../commerce/organizations.js';
import { BffProblem } from '../http/bff-problem.js';
import {
  tripManagementSql,
  tripOrganizerSql,
  withTripManagement,
} from './publication-state.js';
import type { Candidate } from './public-catalog.js';
import { TravelDatabase } from './travel-database.js';
import type { AdmissionMode } from './travel-input.js';
import type { TravelEditor } from './travel.service.js';

export type RosterAction = 'accept' | 'decline' | 'remove';
interface RosterEntry {
  id: string;
  user_id: string;
  status: 'pending' | 'joined';
}

interface ApplicationFact {
  application_id: string;
  recipient_user_id: string;
  trip_id: string;
  occurred_at: string;
}

interface ParticipationFact {
  participant_entry_id: string;
  recipient_user_id: string;
  trip_id: string;
  occurred_at: string;
}

interface ApplicationNotificationTarget {
  application_id: string;
  applicant_user_id: string;
  trip_id: string;
  trip_title: string;
}

const manageableRosterSql = `t.archived_at IS NULL AND t.lifecycle = 'planned'`;

export const participantCountSql = `CROSS JOIN LATERAL (
  SELECT count(*)::int AS confirmed_participants FROM travel.trip_participants p
  WHERE p.trip_id = t.id AND p.status = 'confirmed' AND p.user_id IS DISTINCT FROM ${tripOrganizerSql}
) seats`;

export const activeCapacitySql = `CASE WHEN v.publication_id IS NULL THEN t.free_capacity ELSE (v.snapshot->>'free_capacity')::int END`;

export const automaticTripStartSql = `(SELECT starts_at FROM travel.automatic_trip_schedule WHERE publication_id = v.publication_id)`;

export const enrollmentOpenSql = `(t.lifecycle = 'planned' AND v.snapshot->>'lifecycle' = 'planned'
  AND NOT EXISTS (SELECT FROM travel.paid_departure_publications paid WHERE paid.publication_id = v.publication_id)
  AND COALESCE(${automaticTripStartSql} > statement_timestamp(),
    CASE WHEN v.meeting_at IS NOT NULL THEN v.meeting_at > statement_timestamp()
       ELSE v.snapshot->>'start_date' IS NULL OR (v.snapshot->>'start_date')::date >=
         (statement_timestamp() AT TIME ZONE COALESCE(v.snapshot->>'timezone', 'UTC'))::date END))`;

export const applicationsOpenSql = `(${enrollmentOpenSql}
  AND (v.snapshot->>'free_capacity' IS NULL OR seats.confirmed_participants < (v.snapshot->>'free_capacity')::int))`;

const openTripForEnrollmentSql = `SELECT t.id FROM travel.trips t
  JOIN travel.trip_versions v ON (v.trip_id, v.publication_id) = (t.id, t.publication_id)
  ${participantCountSql} WHERE t.id = $1 AND ${applicationsOpenSql}`;

export async function requestParticipation(client: PoolClient, tripId: string, userId: string) {
  const { rows: [application] } = await client.query<{ id: string }>(
    `WITH submitted AS (
       INSERT INTO travel.trip_applications (trip_id, applicant_user_id)
       SELECT id, $2 FROM (${openTripForEnrollmentSql}) open_trip RETURNING id, trip_id
     ), audited AS (
       INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
       SELECT $1, $2, 'trip.application.submit', id FROM submitted
     ), fact AS (
       INSERT INTO travel.trip_application_email_facts (application_id, recipient_user_id)
       SELECT a.id, ${tripOrganizerSql} FROM submitted a JOIN travel.trips t ON t.id = a.trip_id
     ) SELECT id FROM submitted`,
    [tripId, userId],
  );
  return application?.id ?? null;
}

export async function joinTrip(client: PoolClient, tripId: string, userId: string, acceptingOrganizer?: string) {
  const { rows: [participant] } = await client.query<{ id: string }>(
    `WITH joined AS (
       INSERT INTO travel.trip_participants (trip_id, user_id)
       SELECT id, $2 FROM (${openTripForEnrollmentSql}) open_trip RETURNING id
     ), accepted AS (
       UPDATE travel.trip_applications SET status = 'accepted', decided_at = clock_timestamp()
       WHERE trip_id = $1 AND applicant_user_id = $2 AND status = 'pending' AND EXISTS (SELECT FROM joined) RETURNING id
     ), confirmation AS (
       INSERT INTO travel.trip_participant_confirmation_facts (participant_entry_id, recipient_user_id)
       SELECT id, $2 FROM joined WHERE $3::uuid IS NOT NULL AND EXISTS (SELECT FROM accepted)
     ), audited AS (
       INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
       SELECT $1, COALESCE($3::uuid, $2), 'trip.participant.join', id FROM joined
       UNION ALL SELECT $1, COALESCE($3::uuid, $2), 'trip.application.accept', id FROM accepted
     ) SELECT id FROM joined`,
    [tripId, userId, acceptingOrganizer ?? null],
  );
  return participant?.id ?? null;
}

async function ownedRosterState(client: PoolClient, tripId: string, owner: string, organizationId: string | null, write = false) {
  const lock = await client.query(
    `SELECT FROM travel.trips t WHERE t.id = $1 AND ${tripManagementSql} FOR ${write ? 'UPDATE' : 'SHARE'}`,
    [tripId, owner, organizationId],
  );
  if (!lock.rowCount) {
    throw new BffProblem('NOT_FOUND');
  }
  const { rows: [state] } = await client.query<{ occupied_slots: number; capacity: number | null; can_accept: boolean; can_manage: boolean; publication_id: string | null; access_generation: string }>(
    `SELECT t.publication_id, t.access_generation, seats.confirmed_participants AS occupied_slots,
       ${activeCapacitySql} AS capacity,
       ${manageableRosterSql} AS can_manage,
       t.publication_id IS NOT NULL AND ${applicationsOpenSql} AS can_accept
     FROM travel.trips t LEFT JOIN travel.trip_versions v ON (t.id,t.publication_id) = (v.trip_id,v.publication_id)
     ${participantCountSql} WHERE t.id = $1`, [tripId],
  );
  return state!;
}

@Injectable()
export class TripApplications {
  constructor(
    @Inject(TravelDatabase) private readonly database: TravelDatabase,
    @Inject(Organizations) private readonly organizations: Organizations,
  ) {}

  private managed<T>(
    tripId: string, actorId: string, execute: (client: PoolClient, organizationId: string | null) => Promise<T>,
  ) {
    return withTripManagement(this.database, this.organizations, tripId, actorId, organizationId =>
      this.database.transaction(client => execute(client, organizationId)));
  }

  applicationFacts() {
    return this.database.transaction(async client => (await client.query<ApplicationFact>(
      `SELECT f.application_id, f.recipient_user_id, a.trip_id, f.occurred_at::text AS occurred_at
       FROM travel.trip_application_email_facts f
       JOIN travel.trip_applications a ON a.id = f.application_id
       ORDER BY f.occurred_at, f.application_id LIMIT 128`,
    )).rows);
  }

  async acknowledgeApplicationFacts(ids: string[]) {
    await this.database.transaction(async (client) => {
      await client.query('DELETE FROM travel.trip_application_email_facts WHERE application_id = ANY ($1::uuid[])', [ids]);
    });
  }

  applicationDeclineFacts() {
    return this.database.transaction(async client => (await client.query<ApplicationFact>(
      `SELECT f.application_id, a.applicant_user_id AS recipient_user_id, a.trip_id, f.occurred_at::text AS occurred_at
       FROM travel.trip_application_decline_facts f
       JOIN travel.trip_applications a ON a.id = f.application_id
       ORDER BY f.occurred_at, f.application_id LIMIT 128`,
    )).rows);
  }

  async acknowledgeApplicationDeclineFacts(ids: string[]) {
    await this.database.transaction(async (client) => {
      await client.query('DELETE FROM travel.trip_application_decline_facts WHERE application_id = ANY ($1::uuid[])', [ids]);
    });
  }

  participationConfirmationFacts() {
    return this.database.transaction(async client => (await client.query<ParticipationFact>(
      `SELECT f.participant_entry_id, f.recipient_user_id, p.trip_id, f.occurred_at::text AS occurred_at
       FROM travel.trip_participant_confirmation_facts f
       JOIN travel.trip_participants p ON p.id = f.participant_entry_id
       ORDER BY f.occurred_at, f.participant_entry_id LIMIT 128`,
    )).rows);
  }

  async acknowledgeParticipationConfirmationFacts(ids: string[]) {
    await this.database.transaction(async (client) => {
      await client.query('DELETE FROM travel.trip_participant_confirmation_facts WHERE participant_entry_id = ANY ($1::uuid[])', [ids]);
    });
  }

  participantRemovalFacts() {
    return this.database.transaction(async client => (await client.query<ParticipationFact>(
      `SELECT f.participant_entry_id, p.user_id AS recipient_user_id, p.trip_id, f.occurred_at::text AS occurred_at
       FROM travel.trip_participant_removal_facts f
       JOIN travel.trip_participants p ON p.id = f.participant_entry_id
       ORDER BY f.occurred_at, f.participant_entry_id LIMIT 128`,
    )).rows);
  }

  async acknowledgeParticipantRemovalFacts(ids: string[]) {
    await this.database.transaction(async (client) => {
      await client.query('DELETE FROM travel.trip_participant_removal_facts WHERE participant_entry_id = ANY ($1::uuid[])', [ids]);
    });
  }

  applicationNotificationAccess(organizer: string, ids: string[]) {
    return this.database.transaction(async client => (await client.query<ApplicationNotificationTarget>(
      `SELECT a.id AS application_id, a.applicant_user_id, t.id AS trip_id, t.title AS trip_title
       FROM travel.trip_applications a JOIN travel.trips t ON t.id = a.trip_id
       WHERE a.id = ANY ($2::uuid[]) AND a.status = 'pending' AND ${tripOrganizerSql} = $1 AND ${manageableRosterSql}
       ORDER BY a.id`, [organizer, ids],
    )).rows);
  }

  canSendApplicationEmail(applicationId: string, tripId: string, recipientId: string) {
    return this.database.transaction(async (client) => {
      const { rowCount } = await client.query(
        `SELECT 1 FROM travel.trip_applications a
         JOIN travel.trips t ON t.id = a.trip_id
         JOIN travel.trip_versions v ON (v.trip_id, v.publication_id) = (t.id, t.publication_id)
         WHERE a.id = $1 AND t.id = $2 AND ${tripOrganizerSql} = $3 AND a.status = 'pending'
           AND t.visibility = 'public' AND t.archived_at IS NULL AND ${enrollmentOpenSql}`,
        [applicationId, tripId, recipientId],
      );
      return rowCount === 1;
    });
  }

  roster(userId: string, tripId: string) {
    return this.managed(tripId, userId, async (client, organizationId) => {
      const state = await ownedRosterState(client, tripId, userId, organizationId);
      const { rows: items } = await client.query<RosterEntry>(
        `SELECT id, user_id, status FROM (
           SELECT id, applicant_user_id AS user_id, 'pending' AS status, created_at AS since
           FROM travel.trip_applications WHERE trip_id = $1 AND status = 'pending'
           UNION ALL SELECT p.id, p.user_id, 'joined', p.joined_at
           FROM travel.trip_participants p JOIN travel.trips t ON t.id = p.trip_id
           WHERE p.trip_id = $1 AND p.status = 'confirmed' AND p.user_id IS DISTINCT FROM ${tripOrganizerSql}
         ) roster ORDER BY since, id`, [tripId],
      );
      return {
        occupied_slots: state.occupied_slots,
        capacity: state.capacity,
        can_accept: state.can_accept,
        can_manage: state.can_manage,
        items,
      };
    });
  }

  decide(editor: TravelEditor, tripId: string, entryId: string, action: RosterAction, confirmPublicRoute: (publicationId: string | null, generation: string) => Promise<void>) {
    return this.managed(tripId, editor.userId, async (client, organizationId) => {
      const state = await ownedRosterState(client, tripId, editor.userId, organizationId, true);
      await editor.confirmSession();
      if (action === 'remove') {
        const { rows: [participant] } = await client.query<{ status: string; paid: boolean }>(
          `SELECT p.status, EXISTS (
             SELECT FROM travel.paid_participation_receipts r WHERE r.participant_id = p.id
           ) AS paid
           FROM travel.trip_participants p WHERE p.trip_id = $1 AND p.id = $2`, [tripId, entryId],
        );
        if (!participant) {
          throw new BffProblem('NOT_FOUND');
        }
        if (participant.status === 'removed') {
          return;
        }
        if (!state.can_manage || participant.paid) {
          throw new BffProblem('TRIP_APPLICATION_UNAVAILABLE');
        }
        await client.query(
          `WITH removed AS (
             UPDATE travel.trip_participants SET status = 'removed'
             WHERE id = $1 AND status = 'confirmed' RETURNING id
           ) INSERT INTO travel.trip_participant_removal_facts (participant_entry_id)
           SELECT id FROM removed`, [entryId],
        );
        this.database.afterCommit(client, () => this.database.chatAccessChanged.emit('changed', tripId));
      }
      else {
        const { rows: [application] } = await client.query<{ status: string; applicant_user_id: string }>(
          'SELECT status, applicant_user_id FROM travel.trip_applications WHERE trip_id = $1 AND id = $2', [tripId, entryId],
        );
        if (!application) {
          throw new BffProblem('NOT_FOUND');
        }
        if (application.status === (action === 'accept' ? 'accepted' : 'declined')) {
          return;
        }
        if (!state.can_manage || application.status !== 'pending') {
          throw new BffProblem('TRIP_APPLICATION_UNAVAILABLE');
        }
        if (action === 'accept') {
          if (!state.can_accept) {
            throw new BffProblem('TRIP_APPLICATION_UNAVAILABLE');
          }
          await confirmPublicRoute(state.publication_id, state.access_generation);
          await editor.confirmSession();
          if (!await joinTrip(client, tripId, application.applicant_user_id, editor.userId)) {
            throw new BffProblem('TRIP_APPLICATION_UNAVAILABLE');
          }
          this.database.afterCommit(client, () => this.database.chatAccessChanged.emit('changed', tripId));
          return;
        }
        await client.query(
          `WITH declined AS (
             UPDATE travel.trip_applications SET status = 'declined', decided_at = clock_timestamp()
             WHERE id = $1 AND status = 'pending' RETURNING id, decided_at
           ) INSERT INTO travel.trip_application_decline_facts (application_id, occurred_at)
           SELECT id, decided_at FROM declined`, [entryId],
        );
      }
      await client.query(
        'INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id) VALUES ($1,$2,$3,$4)',
        [tripId, editor.userId, action === 'remove' ? 'trip.participant.remove' : 'trip.application.decline', entryId],
      );
    });
  }

  submit(candidate: Candidate, applicant: TravelEditor, mode: AdmissionMode, confirmPublicRoute: () => Promise<void>, invitationId?: string) {
    return this.database.transaction(async (client) => {
      const { rows: [current] } = await client.query<{ lifecycle: Candidate['current_lifecycle'] }>(
        `SELECT lifecycle FROM travel.trips t WHERE id = $1 AND publication_id = $2 AND access_generation = $3 AND ${tripOrganizerSql} = $4
           AND visibility = 'public' AND archived_at IS NULL FOR UPDATE`,
        [candidate.tripId, candidate.publication_id, candidate.access_generation, candidate.ownerId],
      );
      if (!current) {
        return null;
      }
      await applicant.confirmSession();
      await confirmPublicRoute();
      if (current.lifecycle === 'cancelled' || candidate.ownerId === applicant.userId) {
        throw new BffProblem('TRIP_APPLICATION_UNAVAILABLE');
      }
      const { rows: [state] } = await client.query<{ open: boolean; pending: boolean; joined: boolean; invitation_open: boolean }>(
        `SELECT ${applicationsOpenSql} AS open,
           ($3::uuid IS NULL OR (${enrollmentOpenSql}
             AND EXISTS (SELECT FROM travel.trip_invitations WHERE id = $3 AND trip_id = $1 AND revoked_at IS NULL))) AS invitation_open,
           EXISTS (SELECT FROM travel.trip_participants WHERE trip_id = $1 AND user_id = $2 AND status = 'confirmed') AS joined,
           EXISTS (SELECT FROM travel.trip_applications WHERE trip_id = $1 AND applicant_user_id = $2 AND status = 'pending') AS pending
         FROM travel.trips t JOIN travel.trip_versions v ON (v.trip_id, v.publication_id) = (t.id, t.publication_id)
         ${participantCountSql} WHERE t.id = $1`,
        [candidate.tripId, applicant.userId, invitationId ?? null],
      );
      if (invitationId && !state?.invitation_open) {
        throw new BffProblem('NOT_FOUND');
      }
      if (state?.joined) {
        return 'joined' as const;
      }
      if (state?.pending && mode === 'request') {
        return 'pending' as const;
      }
      if (!state?.open || mode !== (candidate.snapshot.admission_mode ?? 'request')) {
        throw new BffProblem('TRIP_APPLICATION_UNAVAILABLE');
      }
      const saved = mode === 'open'
        ? await joinTrip(client, candidate.tripId, applicant.userId)
        : await requestParticipation(client, candidate.tripId, applicant.userId);
      if (!saved) {
        throw new BffProblem(invitationId ? 'NOT_FOUND' : 'TRIP_APPLICATION_UNAVAILABLE');
      }
      if (mode === 'open') {
        this.database.afterCommit(client, () => this.database.chatAccessChanged.emit('changed', candidate.tripId));
        return 'joined' as const;
      }
      return 'pending' as const;
    });
  }
}
