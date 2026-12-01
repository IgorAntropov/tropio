import type { INestApplicationContext } from '@nestjs/common';
import { BffProblem } from '../src/http/bff-problem.js';
import { FriendInvitationCatalog } from '../src/publication/friend-invitation-catalog.js';
import { SocialFriendships } from '../src/social/friendships.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import type { TravelEditor } from '../src/travel/travel.service.js';
import { TripFriendInvitations } from '../src/travel/trip-friend-invitations.js';

type Period = { requestId: string; friendshipId: string; tripIds: string[] };
type CommandKey = (tripId: string, friendshipId: string) => string;

export interface FriendInvitationDemo {
  travelers: { id: string; email: string; displayName: string }[];
  senderId: string;
  recipientId: string;
  periods: Period[];
}

const changedInvitation = new Set<BffProblem['code']>([
  'NOT_FOUND',
  'TRIP_REVISION_CONFLICT',
  'TRIP_INVITATION_ENROLLMENT_CLOSED',
  'TRIP_INVITATION_RECIPIENT_UNAVAILABLE',
  'TRIP_INVITATION_CANDIDATE_CHANGED',
]);

async function expectedInvitationHistory(database: TravelDatabase, senderId: string, recipientId: string, tripId: string, key: string, previousKey?: string) {
  return database.transaction(async (client) => {
    const { rows: [command] } = await client.query<{ matches: boolean }>(
      `SELECT (action, trip_id, target_id) = ('send', $3::uuid, $4::uuid) AS matches
       FROM travel.trip_friend_invitation_commands WHERE actor_user_id = $1 AND idempotency_key = $2`,
      [senderId, key, tripId, recipientId],
    );
    if (command) {
      if (!command.matches) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      return;
    }

    const { rows: [latest] } = await client.query<{ id: string; status: string; prior_demo: boolean }>(
      `SELECT i.id, i.status, EXISTS (
         SELECT FROM travel.trip_friend_invitation_commands c
         WHERE c.actor_user_id = $1 AND c.idempotency_key = $4 AND c.action = 'send'
           AND c.trip_id = i.trip_id AND c.target_id = i.recipient_user_id AND c.invitation_id = i.id
       ) AS prior_demo
       FROM travel.trip_friend_invitations i
       WHERE i.organizer_user_id = $1 AND i.trip_id = $2 AND i.recipient_user_id = $3
       ORDER BY i.position DESC LIMIT 1`,
      [senderId, tripId, recipientId, previousKey],
    );
    if (previousKey) {
      return latest?.prior_demo === true && latest.status === 'sent' ? latest.id : undefined;
    }
    return latest ? undefined : null;
  });
}

export async function seedFriendInvitations(
  application: INestApplicationContext,
  demo: FriendInvitationDemo,
  revisions: ReadonlyMap<string, string>,
  owner: (id: string) => TravelEditor,
  commandKey: CommandKey,
) {
  const social = application.get(SocialFriendships);
  const database = application.get(TravelDatabase);
  const catalog = application.get(FriendInvitationCatalog);
  const invitations = application.get(TripFriendInvitations);
  const { senderId, recipientId, periods } = demo;
  const editor = owner(senderId);
  await Promise.all([editor.confirmSession(), owner(recipientId).confirmSession()]);

  for (const [index, period] of periods.entries()) {
    const previous = periods[index - 1];
    if (!await social.seedFriendshipPeriod(senderId, recipientId, period, previous?.friendshipId)) {
      continue;
    }
    for (const tripId of period.tripIds) {
      const tripRevisionId = revisions.get(tripId);
      const key = commandKey(tripId, period.friendshipId);
      const previousKey = previous?.tripIds.includes(tripId) ? commandKey(tripId, previous.friendshipId) : undefined;
      if (!tripRevisionId) {
        continue;
      }
      const previousInvitationId = await expectedInvitationHistory(database, senderId, recipientId, tripId, key, previousKey);
      if (previousInvitationId === undefined) {
        continue;
      }
      try {
        const [candidate] = await invitations.candidateStates(tripId, senderId, [
          { recipient_user_id: recipientId, friendship_id: period.friendshipId },
        ]);
        if (candidate?.status === 'available' && !candidate.invitation_id) {
          await catalog.send(tripId, editor, {
            recipient_user_id: recipientId,
            candidate_version: candidate.candidate_version,
            key,
            expected: { tripRevisionId, previousInvitationId },
          });
        }
      }
      catch (error) {
        if (!(error instanceof BffProblem) || !changedInvitation.has(error.code)) {
          throw error;
        }
      }
    }
  }
}
