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

type InvitationState = { invitation_id: string | null; can_create: boolean };
const createAction = 'trip.invitation.create';

async function ownedInvitation(client: PoolClient, tripId: string, userId: string) {
  const { rows: [state] } = await client.query<InvitationState>(
    `SELECT CASE WHEN eligibility.open THEN i.id END AS invitation_id, eligibility.open AS can_create
     FROM travel.trips t
     LEFT JOIN travel.trip_versions v ON (v.trip_id, v.publication_id) = (t.id, t.publication_id)
     LEFT JOIN travel.trip_invitations i ON i.trip_id = t.id AND i.revoked_at IS NULL
     CROSS JOIN LATERAL (SELECT t.visibility = 'public' AND t.archived_at IS NULL
       AND v.publication_id IS NOT NULL AND ${enrollmentOpenSql} AS open) eligibility
     WHERE t.id = $1 AND t.owner_user_id = $2`, [tripId, userId],
  );
  if (!state) {
    throw new BffProblem('NOT_FOUND');
  }
  return state;
}

@Injectable()
export class TripInvitations {
  constructor(@Inject(TravelDatabase) private readonly database: TravelDatabase) {}

  ownerState(tripId: string, userId: string) {
    return this.database.transaction(client => ownedInvitation(client, tripId, userId));
  }

  create(
    tripId: string, editor: TravelEditor, key: string, confirmPublicRoute: (publicationId: string) => Promise<boolean>,
  ) {
    return this.database.transaction(async (client) => {
      const trip = await publicationTrip(client, tripId, editor.userId);
      await editor.confirmSession();
      const { rows: [prior] } = await client.query<{ matches: boolean }>(
        `SELECT (trip_id, actor_user_id, action) IS NOT DISTINCT FROM ($2::uuid, $3::uuid, $4::text) AS matches
         FROM travel.trip_audit_events WHERE id = $1`, [key, tripId, editor.userId, createAction],
      );
      if (prior && !prior.matches) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      if (!trip.publication_id || !await confirmPublicRoute(trip.publication_id)) {
        throw new BffProblem('TRIP_APPLICATION_UNAVAILABLE');
      }
      const state = await ownedInvitation(client, tripId, editor.userId);
      if (!state.can_create) {
        throw new BffProblem('TRIP_APPLICATION_UNAVAILABLE');
      }
      if (prior) {
        return state;
      }

      let invitationId = state.invitation_id;
      if (!invitationId) {
        const { rows: [created] } = await client.query<{ id: string }>(
          'INSERT INTO travel.trip_invitations (trip_id, inviter_user_id) VALUES ($1, $2) RETURNING id',
          [tripId, editor.userId],
        );
        invitationId = created!.id;
      }
      const { rowCount } = await client.query(
        `INSERT INTO travel.trip_audit_events (id, trip_id, actor_user_id, action, object_id) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO NOTHING`, [key, tripId, editor.userId, createAction, invitationId],
      );
      if (!rowCount) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      return { invitation_id: invitationId, can_create: true };
    });
  }

  revoke(tripId: string, invitationId: string, editor: TravelEditor) {
    return this.database.transaction(async (client) => {
      await publicationTrip(client, tripId, editor.userId);
      await editor.confirmSession();
      const { rows: [invitation] } = await client.query<{ revoked_at: Date | null }>(
        'SELECT revoked_at FROM travel.trip_invitations WHERE trip_id = $1 AND id = $2', [tripId, invitationId],
      );
      if (!invitation) {
        throw new BffProblem('NOT_FOUND');
      }
      if (!invitation.revoked_at) {
        await client.query(
          'UPDATE travel.trip_invitations SET revoked_at = greatest(created_at, clock_timestamp()) WHERE trip_id = $1 AND id = $2',
          [tripId, invitationId],
        );
        await client.query(
          `INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id) VALUES ($1, $2, 'trip.invitation.revoke', $3)`,
          [tripId, editor.userId, invitationId],
        );
      }
    });
  }
}
