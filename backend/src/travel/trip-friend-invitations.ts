import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import {
  checkRevision,
  publicationTrip,
} from './publication-state.js';
import { TravelDatabase } from './travel-database.js';
import type { AdmissionMode } from './travel-input.js';
import type { TravelEditor } from './travel.service.js';
import {
  enrollmentOpenSql,
  joinTrip,
  participantCountSql,
  requestParticipation,
} from './trip-applications.js';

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
type SendCommand = {
  recipient_user_id: string;
  candidate_version: string;
  key: string;
  expected?: { tripRevisionId: string; previousInvitationId: string | null };
};
type SendChecks = {
  confirmPublicRoute(publicationId: string): Promise<boolean>;
  confirmRecipient(recipientId: string): Promise<void>;
  activeFriendshipId(recipientId: string): Promise<string | null>;
};
type ResponseAction = 'apply' | 'accept' | 'decline';
type ResponseCommand = { action: ResponseAction; key: string };
type RecipientChecks = {
  confirmPublicRoute(publicationId: string, tripId: string): Promise<boolean>;
  activeFriendshipId(organizerId: string): Promise<string | null>;
};
type CommandIdentity = {
  actorId: string;
  key: string;
  operation: 'send' | 'respond';
  tripId: string;
  targetId: string;
  input: { candidate_version: string } | { action: ResponseAction };
};
type Participation = 'pending' | 'joined';
type RecipientInvitation = InvitationRow & {
  status: 'sent' | 'accepted' | 'declined';
  trip_id: string;
  publication_id: string;
  organizer_user_id: string;
  admission_mode: AdmissionMode;
  available_seats: number | null;
  result_status: Participation | null;
  resolved_action: ResponseAction | null;
  pending_id: string | null;
  joined_id: string | null;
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

async function savedInvitation(client: PoolClient, command: CommandIdentity) {
  const { rows: [prior] } = await client.query<InvitationRow & { matches: boolean }>(
    `SELECT i.id AS invitation_id, i.friendship_id, i.status,
       (c.action, c.trip_id, c.target_id, c.input) = ($3::text, $4::uuid, $5::uuid, $6::jsonb) AS matches
     FROM travel.trip_friend_invitation_commands c JOIN travel.trip_friend_invitations i ON i.id = c.invitation_id
     WHERE c.actor_user_id = $1 AND c.idempotency_key = $2`,
    [command.actorId, command.key, command.operation, command.tripId, command.targetId, command.input],
  );
  if (prior && !prior.matches) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  return prior;
}

async function recordCommand(client: PoolClient, command: CommandIdentity, invitationId: string) {
  await client.query(
    `INSERT INTO travel.trip_friend_invitation_commands (actor_user_id, idempotency_key, action, trip_id, target_id, input, invitation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [command.actorId, command.key, command.operation, command.tripId, command.targetId, command.input, invitationId],
  );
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

export const recipientInvitationStatusSql = `(i.status IN ('accepted', 'declined') OR (i.status = 'sent' AND ${enrollmentOpenSql}))`;

async function recipientInvitation(client: PoolClient, invitationId: string, recipientId: string) {
  const { rows: [invitation] } = await client.query<RecipientInvitation>(
    `SELECT i.id AS invitation_id, i.trip_id, i.organizer_user_id, i.friendship_id, i.status, i.result_status, i.resolved_action,
       t.publication_id, COALESCE(v.snapshot->>'admission_mode', 'request') AS admission_mode,
       CASE WHEN v.snapshot->>'free_capacity' IS NOT NULL
         THEN greatest(0, (v.snapshot->>'free_capacity')::int - seats.confirmed_participants) END AS available_seats,
       (SELECT a.id FROM travel.trip_applications a
         WHERE a.trip_id = i.trip_id AND a.applicant_user_id = i.recipient_user_id AND a.status = 'pending') AS pending_id,
       (SELECT p.id FROM travel.trip_participants p
         WHERE p.trip_id = i.trip_id AND p.user_id = i.recipient_user_id AND p.status = 'confirmed') AS joined_id
     FROM travel.trip_friend_invitations i JOIN travel.trips t ON t.id = i.trip_id AND t.owner_user_id = i.organizer_user_id
     JOIN travel.trip_versions v ON (v.trip_id, v.publication_id) = (t.id, t.publication_id)
     ${participantCountSql}
     WHERE i.id = $1 AND i.recipient_user_id = $2 AND t.visibility = 'public' AND t.archived_at IS NULL
       AND ${recipientInvitationStatusSql}`,
    [invitationId, recipientId],
  );
  if (!invitation) {
    throw new BffProblem('NOT_FOUND');
  }
  return invitation;
}

async function confirmRecipientFriendship(invitation: RecipientInvitation, recipient: TravelEditor, checks: RecipientChecks) {
  await recipient.confirmSession();
  if (await checks.activeFriendshipId(invitation.organizer_user_id) !== invitation.friendship_id) {
    throw new BffProblem('NOT_FOUND');
  }
}

function allowedActions(invitation: RecipientInvitation): ResponseAction[] {
  if (invitation.status !== 'sent' || invitation.pending_id || invitation.joined_id) {
    return [];
  }
  const participation = invitation.admission_mode === 'open' ? 'accept' : 'apply';
  return invitation.available_seats === 0 ? ['decline'] : [participation, 'decline'];
}

async function responseParticipation(client: PoolClient, invitation: RecipientInvitation, recipientId: string, action: ResponseAction) {
  if (action === 'decline') {
    if (invitation.joined_id || invitation.pending_id) {
      throw new BffProblem('TRIP_INVITATION_PARTICIPATION_EXISTS');
    }
    return null;
  }
  const joins = action === 'accept';
  if (invitation.admission_mode !== (joins ? 'open' : 'request')) {
    throw new BffProblem('TRIP_INVITATION_ADMISSION_CHANGED');
  }
  if (invitation.joined_id) {
    return { status: 'joined' as const, id: invitation.joined_id };
  }
  if (invitation.pending_id) {
    if (joins) {
      throw new BffProblem('TRIP_INVITATION_PARTICIPATION_EXISTS');
    }
    return { status: 'pending' as const, id: invitation.pending_id };
  }
  if (invitation.available_seats === 0) {
    throw new BffProblem('TRIP_INVITATION_FULL');
  }
  const id = joins
    ? await joinTrip(client, invitation.trip_id, recipientId)
    : await requestParticipation(client, invitation.trip_id, recipientId);
  if (!id) {
    throw new BffProblem('NOT_FOUND');
  }
  const status: Participation = joins ? 'joined' : 'pending';
  return { status, id };
}

export class InvitationPublicationChanged extends BffProblem {
  constructor() {
    super('NOT_FOUND');
  }
}

@Injectable()
export class TripFriendInvitations {
  constructor(@Inject(TravelDatabase) private readonly database: TravelDatabase) {}

  assertTripOwner(tripId: string, ownerId: string) {
    return this.database.transaction(client => assertOwner(client, tripId, ownerId));
  }

  recipientTripId(invitationId: string, recipientId: string): Promise<string> {
    return this.database.transaction(async (client) => {
      const { rows: [invitation] } = await client.query<{ trip_id: string }>(
        'SELECT trip_id FROM travel.trip_friend_invitations WHERE id = $1 AND recipient_user_id = $2',
        [invitationId, recipientId],
      );
      if (!invitation) {
        throw new BffProblem('NOT_FOUND');
      }
      return invitation.trip_id;
    });
  }

  candidateStates(tripId: string, ownerId: string, candidates: ReadonlyArray<FriendCandidate>) {
    return this.database.transaction(async (client) => {
      await assertOwner(client, tripId, ownerId);
      return (await candidateRows(client, tripId, candidates)).map(row => candidateState(tripId, ownerId, row));
    });
  }

  send(tripId: string, editor: TravelEditor, command: SendCommand, checks: SendChecks): Promise<Pick<InvitationRow, 'invitation_id' | 'status'>> {
    return this.database.transaction(async (client) => {
      const identity: CommandIdentity = {
        actorId: editor.userId,
        key: command.key,
        operation: 'send',
        tripId,
        targetId: command.recipient_user_id,
        input: { candidate_version: command.candidate_version },
      };
      await editor.confirmSession();
      await assertOwner(client, tripId, editor.userId);
      await lockInvitationCommand(client, editor.userId, command.key);
      const trip = await publicationTrip(client, tripId, editor.userId);
      await editor.confirmSession();
      const prior = await savedInvitation(client, identity);
      const open = await enrollmentOpen(client, tripId);
      if (prior) {
        const closed = prior.status === 'sent'
          && (!open || prior.friendship_id !== await checks.activeFriendshipId(command.recipient_user_id));
        return { invitation_id: prior.invitation_id, status: closed ? 'closed' : prior.status };
      }

      if (command.expected) {
        checkRevision(trip, command.expected.tripRevisionId);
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
      if (command.expected && (row.invitation_id !== command.expected.previousInvitationId
        || (row.invitation_id !== null && row.invitation_status !== 'sent'))) {
        throw new BffProblem('TRIP_INVITATION_CANDIDATE_CHANGED');
      }
      const state = candidateState(tripId, editor.userId, row);
      if (row.invitation_status === 'sent' && state.invitation_id && row.sent_from_version === command.candidate_version) {
        await recordCommand(client, identity, state.invitation_id);
        return { invitation_id: state.invitation_id, status: 'sent' };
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
      await recordCommand(client, identity, invitation.id);
      return { invitation_id: invitation.id, status: 'sent' };
    });
  }

  async recipientState(invitationId: string, recipient: TravelEditor, checks: RecipientChecks) {
    await recipient.confirmSession();
    const read = (client: PoolClient) => recipientInvitation(client, invitationId, recipient.userId);
    const initial = await this.database.transaction(read);
    let publicRoute = false;
    let geoIssue: BffProblem | undefined;
    try {
      publicRoute = await checks.confirmPublicRoute(initial.publication_id, initial.trip_id);
    }
    catch (error) {
      if (!(error instanceof BffProblem) || error.code !== 'DEPENDENCY_UNAVAILABLE') {
        throw error;
      }
      geoIssue = error;
    }
    await confirmRecipientFriendship(initial, recipient, checks);
    const invitation = await this.database.transaction(read);
    if (invitation.publication_id !== initial.publication_id) {
      throw new InvitationPublicationChanged();
    }
    if (geoIssue) {
      throw geoIssue;
    }
    if (!publicRoute) {
      throw new BffProblem('NOT_FOUND');
    }
    return {
      invitation_id: invitation.invitation_id,
      trip_id: invitation.trip_id,
      publication_id: invitation.publication_id,
      organizer_user_id: invitation.organizer_user_id,
      status: invitation.status,
      admission_mode: invitation.admission_mode,
      available_seats: invitation.available_seats,
      result_status: invitation.result_status,
      participation_status: invitation.joined_id ? 'joined' as const : invitation.pending_id ? 'pending' as const : null,
      allowed_actions: allowedActions(invitation),
    };
  }

  respond(invitationId: string, recipient: TravelEditor, command: ResponseCommand, checks: RecipientChecks) {
    return this.database.transaction(async (client) => {
      await recipient.confirmSession();
      const initial = await recipientInvitation(client, invitationId, recipient.userId);
      await lockInvitationCommand(client, recipient.userId, command.key);
      await publicationTrip(client, initial.trip_id);
      const invitation = await recipientInvitation(client, invitationId, recipient.userId);
      if (!await checks.confirmPublicRoute(invitation.publication_id, invitation.trip_id)) {
        throw new BffProblem('NOT_FOUND');
      }
      await confirmRecipientFriendship(invitation, recipient, checks);
      if (invitation.status === 'sent' && !await enrollmentOpen(client, invitation.trip_id)) {
        throw new BffProblem('NOT_FOUND');
      }
      const identity: CommandIdentity = {
        actorId: recipient.userId,
        key: command.key,
        operation: 'respond',
        tripId: invitation.trip_id,
        targetId: invitation.invitation_id,
        input: { action: command.action },
      };
      const prior = await savedInvitation(client, identity);

      if (invitation.status !== 'sent') {
        if (invitation.resolved_action !== command.action) {
          throw new BffProblem('TRIP_INVITATION_ALREADY_ANSWERED');
        }
        if (!prior) {
          await recordCommand(client, identity, invitation.invitation_id);
        }
        return { invitation_id: invitation.invitation_id, status: invitation.status, result_status: invitation.result_status };
      }

      const participation = await responseParticipation(client, invitation, recipient.userId, command.action);
      const status = participation ? 'accepted' as const : 'declined' as const;
      const resultStatus = participation?.status ?? null;
      const { rowCount } = await client.query(
        `WITH answered AS (
           UPDATE travel.trip_friend_invitations SET status = $4, resolved_action = $5, result_status = $6,
             result_entry_id = $7, resolved_at = greatest(created_at, clock_timestamp())
           WHERE id = $2 AND status = 'sent' AND EXISTS (SELECT ${openInvitationTripSql}) RETURNING id
         ) INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
           SELECT $1, $3, 'trip.friend_invitation.respond', id FROM answered`,
        [invitation.trip_id, invitation.invitation_id, recipient.userId, status, command.action, resultStatus, participation?.id ?? null],
      );
      if (!rowCount) {
        throw new BffProblem('NOT_FOUND');
      }
      await recordCommand(client, identity, invitation.invitation_id);
      if (resultStatus === 'joined' && !invitation.joined_id) {
        this.database.afterCommit(client, () => this.database.chatAccessChanged.emit('changed', invitation.trip_id));
      }
      return { invitation_id: invitation.invitation_id, status, result_status: resultStatus };
    });
  }

  revoke(tripId: string, invitationId: string, editor: TravelEditor, activeFriendshipId: SendChecks['activeFriendshipId']): Promise<void> {
    return this.database.transaction(async (client) => {
      await publicationTrip(client, tripId, editor.userId);
      await editor.confirmSession();
      const { rows: [invitation] } = await client.query<{ status: InvitationStatus; recipient_user_id: string; friendship_id: string }>(
        'SELECT status, recipient_user_id, friendship_id FROM travel.trip_friend_invitations WHERE trip_id = $1 AND id = $2',
        [tripId, invitationId],
      );
      if (!invitation) {
        throw new BffProblem('NOT_FOUND');
      }
      if (invitation.status === 'accepted' || invitation.status === 'declined') {
        throw new BffProblem('TRIP_INVITATION_ALREADY_ANSWERED');
      }
      if (invitation.status !== 'sent') {
        return;
      }

      const samePeriod = await enrollmentOpen(client, tripId)
        && await activeFriendshipId(invitation.recipient_user_id) === invitation.friendship_id;
      await client.query(
        `WITH updated AS (
           UPDATE travel.trip_friend_invitations SET status = CASE WHEN $4::boolean AND EXISTS (SELECT ${openInvitationTripSql})
             THEN 'revoked' ELSE 'closed' END, resolved_at = greatest(created_at, clock_timestamp())
           WHERE trip_id = $1 AND id = $2 AND status = 'sent' RETURNING id, status
         ) INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
           SELECT $1, $3, 'trip.friend_invitation.revoke', id FROM updated WHERE status = 'revoked'`,
        [tripId, invitationId, editor.userId, samePeriod],
      );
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
