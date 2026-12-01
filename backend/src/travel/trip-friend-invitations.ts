import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { publicationTrip } from './publication-state.js';
import { TravelDatabase } from './travel-database.js';
import type { TravelEditor } from './travel.service.js';
import { enrollmentOpenSql } from './trip-applications.js';

type InvitationStatus = 'sent' | 'accepted' | 'declined' | 'revoked' | 'closed';
type CandidateStatus = 'available' | 'sent' | 'declined' | 'pending' | 'joined';
type FriendCandidate = { recipient_user_id: string; friendship_id: string };
type InvitationRow = { invitation_id: string; friendship_id: string; status: InvitationStatus };
type CandidateRow = FriendCandidate & {
  invitation_id: string | null;
  invitation_friendship_id: string | null;
  invitation_status: InvitationStatus | null;
  sent_from_version: string | null;
  pending: boolean;
  joined: boolean;
};
type SendCommand = { recipient_user_id: string; candidate_version: string; key: string };
type SendChecks = {
  confirmPublicRoute(publicationId: string): Promise<boolean>;
  confirmRecipient(recipientId: string): Promise<void>;
  activeFriendshipId(recipientId: string): Promise<string | null>;
};
type InvitationFact = {
  event_id: string;
  event_type: 'trip.friend_invitation.created';
  event_version: 1;
  invitation_id: string;
  trip_id: string;
  organizer_user_id: string;
  recipient_user_id: string;
  occurred_at: string;
};

const openInvitationTripSql = `FROM travel.trips t
  JOIN travel.trip_versions v ON (v.trip_id, v.publication_id) = (t.id, t.publication_id)
  WHERE t.id = $1 AND t.visibility = 'public' AND t.archived_at IS NULL AND ${enrollmentOpenSql}`;

async function assertOwner(client: PoolClient, tripId: string, ownerId: string) {
  const { rowCount } = await client.query('SELECT FROM travel.trips WHERE id = $1 AND owner_user_id = $2', [tripId, ownerId]);
  if (!rowCount) {
    throw new BffProblem('NOT_FOUND');
  }
}

async function lockInvitationCommand(client: PoolClient, actorId: string, key: string) {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext('travel.trip_friend_invitation_commands:' || $1::uuid::text), hashtext($2::uuid::text))`,
    [actorId, key],
  );
}

async function enrollmentOpen(client: PoolClient, tripId: string) {
  const { rowCount } = await client.query(`SELECT ${openInvitationTripSql}`, [tripId]);
  return Boolean(rowCount);
}

async function candidateRows(client: PoolClient, tripId: string, candidates: ReadonlyArray<FriendCandidate>) {
  const { rows } = await client.query<CandidateRow>(
    `SELECT c.recipient_user_id, c.friendship_id, i.id AS invitation_id, i.friendship_id AS invitation_friendship_id,
       i.status AS invitation_status, i.candidate_version AS sent_from_version,
       EXISTS (SELECT FROM travel.trip_applications a
         WHERE a.trip_id = $1 AND a.applicant_user_id = c.recipient_user_id AND a.status = 'pending') AS pending,
       EXISTS (SELECT FROM travel.trip_participants p
         WHERE p.trip_id = $1 AND p.user_id = c.recipient_user_id AND p.status = 'confirmed') AS joined
     FROM unnest($2::uuid[], $3::uuid[]) WITH ORDINALITY AS c(recipient_user_id, friendship_id, ordinal)
     LEFT JOIN LATERAL (
       SELECT id, friendship_id, status, candidate_version FROM travel.trip_friend_invitations
       WHERE trip_id = $1 AND recipient_user_id = c.recipient_user_id ORDER BY position DESC LIMIT 1
     ) i ON true ORDER BY c.ordinal`,
    [tripId, candidates.map(candidate => candidate.recipient_user_id), candidates.map(candidate => candidate.friendship_id)],
  );
  return rows;
}

function candidateState(tripId: string, ownerId: string, row: CandidateRow) {
  const samePeriod = row.invitation_friendship_id === row.friendship_id;
  const invitationStatus = !samePeriod && row.invitation_status === 'sent' ? 'closed' : row.invitation_status;
  const participationStatus = row.joined ? 'joined' : row.pending ? 'pending' : null;
  const invitationCandidateStatus = samePeriod && (invitationStatus === 'sent' || invitationStatus === 'declined')
    ? invitationStatus
    : 'available';
  const status: CandidateStatus = participationStatus ?? invitationCandidateStatus;
  const version = createHash('sha256').update(JSON.stringify([
    tripId.toLowerCase(), ownerId.toLowerCase(), row.recipient_user_id, row.friendship_id,
    row.invitation_id, invitationStatus, participationStatus,
  ])).digest('hex');
  return {
    recipient_user_id: row.recipient_user_id,
    status,
    candidate_version: version,
    invitation_id: samePeriod ? row.invitation_id : null,
  };
}

async function priorSend(client: PoolClient, tripId: string, actorId: string, command: SendCommand) {
  const { rows: [prior] } = await client.query<InvitationRow & { matches: boolean }>(
    `SELECT i.id AS invitation_id, i.friendship_id, i.status,
       (c.action, c.trip_id, c.target_id, c.input) =
         ('send', $3::uuid, $4::uuid, jsonb_build_object('candidate_version', $5::text)) AS matches
     FROM travel.trip_friend_invitation_commands c JOIN travel.trip_friend_invitations i ON i.id = c.invitation_id
     WHERE c.actor_user_id = $1 AND c.idempotency_key = $2`,
    [actorId, command.key, tripId, command.recipient_user_id, command.candidate_version],
  );
  if (prior && !prior.matches) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  return prior;
}

async function recordSend(client: PoolClient, tripId: string, actorId: string, command: SendCommand, invitationId: string) {
  await client.query(
    `INSERT INTO travel.trip_friend_invitation_commands (actor_user_id, idempotency_key, action, trip_id, target_id, input, invitation_id)
     VALUES ($1, $2, 'send', $3, $4, jsonb_build_object('candidate_version', $5::text), $6)`,
    [actorId, command.key, tripId, command.recipient_user_id, command.candidate_version, invitationId],
  );
  return { invitation_id: invitationId, status: 'sent' as const };
}

async function confirmRecipient(checks: SendChecks, recipientId: string) {
  try {
    await checks.confirmRecipient(recipientId);
  }
  catch (error) {
    if (error instanceof BffProblem && error.code === 'NOT_FOUND') {
      throw new BffProblem('TRIP_INVITATION_RECIPIENT_UNAVAILABLE');
    }
    throw error;
  }
}

async function unavailableSend(
  client: PoolClient, tripId: string, command: SendCommand,
  reason: 'TRIP_INVITATION_ENROLLMENT_CLOSED' | 'TRIP_INVITATION_RECIPIENT_UNAVAILABLE',
): Promise<never> {
  const { rowCount } = await client.query(
    `SELECT FROM travel.trip_friend_invitations
     WHERE trip_id = $1 AND recipient_user_id = $2 AND candidate_version = $3 LIMIT 1`,
    [tripId, command.recipient_user_id, command.candidate_version],
  );
  throw new BffProblem(rowCount ? 'TRIP_INVITATION_CANDIDATE_CHANGED' : reason);
}

@Injectable()
export class TripFriendInvitations {
  constructor(@Inject(TravelDatabase) private readonly database: TravelDatabase) {}

  candidateStates(tripId: string, ownerId: string, candidates: ReadonlyArray<FriendCandidate>) {
    return this.database.transaction(async (client) => {
      await assertOwner(client, tripId, ownerId);
      return (await candidateRows(client, tripId, candidates)).map(row => candidateState(tripId, ownerId, row));
    });
  }

  send(tripId: string, editor: TravelEditor, command: SendCommand, checks: SendChecks): Promise<Pick<InvitationRow, 'invitation_id' | 'status'>> {
    return this.database.transaction(async (client) => {
      await editor.confirmSession();
      await assertOwner(client, tripId, editor.userId);
      await lockInvitationCommand(client, editor.userId, command.key);
      const trip = await publicationTrip(client, tripId, editor.userId);
      await editor.confirmSession();
      const prior = await priorSend(client, tripId, editor.userId, command);
      const open = await enrollmentOpen(client, tripId);
      if (prior) {
        const closed = prior.status === 'sent'
          && (!open || prior.friendship_id !== await checks.activeFriendshipId(command.recipient_user_id));
        return { invitation_id: prior.invitation_id, status: closed ? 'closed' : prior.status };
      }

      if (!open || !trip.publication_id) {
        return unavailableSend(client, tripId, command, 'TRIP_INVITATION_ENROLLMENT_CLOSED');
      }
      if (!await checks.confirmPublicRoute(trip.publication_id)) {
        throw new BffProblem('NOT_FOUND');
      }
      await confirmRecipient(checks, command.recipient_user_id);
      const friendshipId = await checks.activeFriendshipId(command.recipient_user_id);
      if (!friendshipId || command.recipient_user_id.toLowerCase() === editor.userId.toLowerCase()) {
        return unavailableSend(client, tripId, command, 'TRIP_INVITATION_RECIPIENT_UNAVAILABLE');
      }
      if (!await enrollmentOpen(client, tripId)) {
        return unavailableSend(client, tripId, command, 'TRIP_INVITATION_ENROLLMENT_CLOSED');
      }

      const row = (await candidateRows(client, tripId, [{ recipient_user_id: command.recipient_user_id, friendship_id: friendshipId }]))[0]!;
      const state = candidateState(tripId, editor.userId, row);
      if (row.invitation_status === 'sent' && state.invitation_id && row.sent_from_version === command.candidate_version) {
        return recordSend(client, tripId, editor.userId, command, state.invitation_id);
      }
      if (state.candidate_version !== command.candidate_version) {
        throw new BffProblem('TRIP_INVITATION_CANDIDATE_CHANGED');
      }
      if (state.status !== 'available' && state.status !== 'declined') {
        throw new BffProblem('TRIP_INVITATION_RECIPIENT_UNAVAILABLE');
      }

      if (row.invitation_status === 'sent') {
        await client.query(
          `UPDATE travel.trip_friend_invitations SET status = 'closed', resolved_at = greatest(created_at, clock_timestamp())
           WHERE id = $1 AND status = 'sent'`, [row.invitation_id],
        );
      }
      const { rows: [invitation] } = await client.query<{ id: string }>(
        `WITH created AS (
           INSERT INTO travel.trip_friend_invitations (trip_id, organizer_user_id, recipient_user_id, friendship_id, candidate_version)
           SELECT t.id, $2, $3, $4, $5 ${openInvitationTripSql} RETURNING id
         ), fact AS (
           INSERT INTO travel.trip_friend_invitation_facts (invitation_id) SELECT id FROM created
         ), audit AS (
           INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
           SELECT $1, $2, 'trip.friend_invitation.send', id FROM created
         ) SELECT id FROM created`,
        [tripId, editor.userId, command.recipient_user_id, friendshipId, command.candidate_version],
      );
      if (!invitation) {
        throw new BffProblem('TRIP_INVITATION_ENROLLMENT_CLOSED');
      }
      return recordSend(client, tripId, editor.userId, command, invitation.id);
    });
  }

  pendingFacts(limit = 128): Promise<InvitationFact[]> {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<Omit<InvitationFact, 'occurred_at'> & { occurred_at: Date }>(
        `SELECT f.event_id, 'trip.friend_invitation.created' AS event_type, 1 AS event_version, f.invitation_id,
           i.trip_id, i.organizer_user_id, i.recipient_user_id, f.occurred_at
         FROM travel.trip_friend_invitation_facts f JOIN travel.trip_friend_invitations i ON i.id = f.invitation_id
         ORDER BY f.occurred_at, f.event_id LIMIT $1`, [limit],
      );
      return rows.map(fact => ({ ...fact, occurred_at: fact.occurred_at.toISOString() }));
    });
  }

  async acknowledgeFacts(eventIds: string[]): Promise<void> {
    await this.database.transaction(async (client) => {
      await client.query('DELETE FROM travel.trip_friend_invitation_facts WHERE event_id = ANY ($1::uuid[])', [eventIds]);
    });
  }
}
