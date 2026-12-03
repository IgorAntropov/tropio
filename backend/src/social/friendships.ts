import { EventEmitter } from 'node:events';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { timestamp } from './feed-queries.js';
import { SocialDatabase } from './profile-social.js';

export type FriendshipList = 'friends' | 'incoming' | 'sent';
export type FriendRequestAction = 'accept' | 'decline' | 'revoke';
type FriendshipState = FriendshipList | 'none';
type FriendRequest = {
  sender_id: string;
  recipient_id: string;
  resolved_action: FriendRequestAction | null;
};
type Candidate = { user_id: string; request_id: string | null };
type MutationGuard = {
  confirmSession(): Promise<void>;
  confirmAvailable(userId: string): Promise<void>;
};
type SendCommand = MutationGuard & { key: string };
type DemoFriendship = { requestId: string; friendshipId: string };

async function lockPair(client: PoolClient, userId: string, otherId: string) {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtextextended(
       'social.friend_requests:' || least($1::uuid, $2::uuid)::text || ':' || greatest($1::uuid, $2::uuid)::text, 0))`,
    [userId, otherId],
  );
}

async function lockSendCommand(client: PoolClient, senderId: string, key: string) {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext('social.friend_request_commands:' || $1::text), hashtext($2::text))`,
    [senderId, key],
  );
}

async function prepareSend(client: PoolClient, senderId: string, recipientId: string, command: SendCommand) {
  const { rows: [prior] } = await client.query<{ recipient_id: string }>(
    'SELECT recipient_id FROM social.friend_request_commands WHERE sender_id = $1 AND idempotency_key = $2',
    [senderId, command.key],
  );
  if (prior && prior.recipient_id !== recipientId) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  await command.confirmAvailable(recipientId);
  if (prior) {
    return true;
  }
  await client.query(
    'INSERT INTO social.friend_request_commands (sender_id, idempotency_key, recipient_id) VALUES ($1, $2, $3)',
    [senderId, command.key, recipientId],
  );
  return false;
}

async function relationship(client: PoolClient, userId: string, otherId: string) {
  const { rows: [row] } = await client.query<{ state: FriendshipState }>(
    `WITH pending AS (
       SELECT sender_id FROM social.friend_requests
       WHERE (first_user_id, second_user_id) = (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))
         AND resolved_at IS NULL
     )
     SELECT CASE WHEN EXISTS (
       SELECT 1 FROM social.friendships
       WHERE (first_user_id, second_user_id) = (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))
         AND ended_at IS NULL
     ) THEN 'friends'
       WHEN EXISTS (SELECT 1 FROM pending WHERE sender_id = $1) THEN 'sent'
       WHEN EXISTS (SELECT 1 FROM pending) THEN 'incoming'
       ELSE 'none'
     END AS state`,
    [userId, otherId],
  );
  return row!.state;
}

async function requestById(client: PoolClient, requestId: string) {
  const { rows: [request] } = await client.query<FriendRequest>(
    'SELECT sender_id, recipient_id, resolved_action FROM social.friend_requests WHERE id = $1',
    [requestId],
  );
  return request;
}

async function activeFriendship(client: PoolClient, firstUserId: string, secondUserId: string) {
  const { rows: [friendship] } = await client.query<{ id: string }>(
    `SELECT id FROM social.friendships
     WHERE (first_user_id, second_user_id) = (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))
       AND ended_at IS NULL`,
    [firstUserId, secondUserId],
  );
  return friendship?.id ?? null;
}

async function closeFriendship(client: PoolClient, friendshipId: string) {
  const { rowCount } = await client.query(
    `UPDATE social.friendships SET ended_at = greatest(confirmed_at, clock_timestamp())
     WHERE id = $1 AND ended_at IS NULL`,
    [friendshipId],
  );
  return rowCount === 1;
}

async function recordRequest(client: PoolClient, senderId: string, recipientId: string, requestId?: string) {
  await client.query(
    'INSERT INTO social.friend_requests (id, sender_id, recipient_id) VALUES (COALESCE($3::uuid, gen_random_uuid()), $1, $2)',
    [senderId, recipientId, requestId],
  );
}

async function resolveRequest(client: PoolClient, requestId: string, request: Pick<FriendRequest, 'sender_id' | 'recipient_id'>, action: FriendRequestAction, friendshipId?: string) {
  if (action === 'accept') {
    await client.query(
      `INSERT INTO social.friendships (id, first_user_id, second_user_id)
       VALUES (COALESCE($3::uuid, gen_random_uuid()), least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))
       ON CONFLICT (first_user_id, second_user_id) WHERE ended_at IS NULL DO NOTHING`,
      [request.sender_id, request.recipient_id, friendshipId],
    );
  }
  await client.query(
    'UPDATE social.friend_requests SET resolved_action = $2, resolved_at = greatest(clock_timestamp(), created_at) WHERE id = $1',
    [requestId, action],
  );
}

function assertCanRespond(request: FriendRequest | undefined, actorId: string, action: FriendRequestAction): asserts request is FriendRequest {
  if (!request || (action === 'revoke' ? request.sender_id : request.recipient_id) !== actorId) {
    throw new BffProblem('NOT_FOUND');
  }
}

async function pairHasHistory(client: PoolClient, userId: string, otherId: string) {
  const { rowCount } = await client.query(
    `SELECT 1 FROM social.friend_requests
       WHERE (first_user_id, second_user_id) = (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))
     UNION ALL SELECT 1 FROM social.friendships
       WHERE (first_user_id, second_user_id) = (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))
     LIMIT 1`,
    [userId, otherId],
  );
  return rowCount === 1;
}

@Injectable()
export class SocialFriendships {
  public readonly chatAccessChanged = new EventEmitter<{ changed: [firstUserId: string, secondUserId: string] }>();

  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  state(userId: string, otherId: string) {
    return this.database.transaction(client => relationship(client, userId, otherId));
  }

  activeFriendshipId(firstUserId: string, secondUserId: string): Promise<string | null> {
    return this.database.transaction(client => activeFriendship(client, firstUserId, secondUserId));
  }

  seedFriendshipPeriod(senderId: string, recipientId: string, period: DemoFriendship, previousId?: string) {
    if (senderId === recipientId) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.database.transaction(async (client) => {
      await lockPair(client, senderId, recipientId);
      const request = await requestById(client, period.requestId);
      const { rows: [record] } = await client.query<{ matches: boolean; active: boolean }>(
        `SELECT (first_user_id, second_user_id) = (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid)) AS matches,
           ended_at IS NULL AS active FROM social.friendships WHERE id = $3`,
        [senderId, recipientId, period.friendshipId],
      );
      if ((request && (request.sender_id !== senderId || request.recipient_id !== recipientId)) || (record && !record.matches)) {
        throw new BffProblem('INVALID_REQUEST');
      }
      if (request || record) {
        return record?.active === true && request?.resolved_action === 'accept';
      }
      if (previousId) {
        if (await activeFriendship(client, senderId, recipientId) !== previousId) {
          return false;
        }
        await closeFriendship(client, previousId);
      }
      else if (await pairHasHistory(client, senderId, recipientId)) {
        return false;
      }
      await recordRequest(client, senderId, recipientId, period.requestId);
      await resolveRequest(client, period.requestId, { sender_id: senderId, recipient_id: recipientId }, 'accept', period.friendshipId);
      this.database.afterCommit(client, () => this.chatAccessChanged.emit('changed', senderId, recipientId));
      return true;
    });
  }

  activeFriendshipIds(userId: string, peers: string[]) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ user_id: string; id: string }>(
        `SELECT second_user_id AS user_id, id FROM social.friendships
           WHERE first_user_id = $1 AND second_user_id = ANY($2::uuid[]) AND ended_at IS NULL
         UNION ALL
         SELECT first_user_id AS user_id, id FROM social.friendships
           WHERE second_user_id = $1 AND first_user_id = ANY($2::uuid[]) AND ended_at IS NULL`,
        [userId, peers],
      );
      return new Map(rows.map(({ user_id, id }) => [user_id, id]));
    });
  }

  endFriendship(actorId: string, friendshipId: string): Promise<void> {
    return this.database.transaction(async (client) => {
      const { rows: [friendship] } = await client.query<{ first_user_id: string; second_user_id: string }>(
        `SELECT first_user_id, second_user_id FROM social.friendships
         WHERE id = $1 AND $2::uuid IN (first_user_id, second_user_id)`,
        [friendshipId, actorId],
      );
      if (!friendship) {
        throw new BffProblem('NOT_FOUND');
      }

      await lockPair(client, friendship.first_user_id, friendship.second_user_id);
      if (await closeFriendship(client, friendshipId)) {
        this.database.afterCommit(client, () => this.chatAccessChanged.emit('changed', friendship.first_user_id, friendship.second_user_id));
      }
    });
  }

  states(viewerId: string, ids: string[]) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ id: string; state: FriendshipState }>(
        `SELECT person.id, CASE WHEN f.id IS NOT NULL THEN 'friends'
                WHEN r.sender_id = $1 THEN 'sent' WHEN r.id IS NOT NULL THEN 'incoming' ELSE 'none' END AS state
         FROM unnest($2::uuid[]) AS person(id)
         LEFT JOIN social.friendships f ON (f.first_user_id, f.second_user_id) =
           (least($1::uuid, person.id), greatest($1::uuid, person.id)) AND f.ended_at IS NULL
         LEFT JOIN social.friend_requests r ON (r.first_user_id, r.second_user_id) =
           (least($1::uuid, person.id), greatest($1::uuid, person.id)) AND r.resolved_at IS NULL`,
        [viewerId, ids],
      );
      return new Map(rows.map(row => [row.id, row.state]));
    });
  }

  activeFriendIds(userId: string, connection?: PoolClient) {
    const read = async (client: PoolClient) => {
      const { rows } = await client.query<{ user_id: string }>(
        `SELECT second_user_id AS user_id FROM social.friendships WHERE first_user_id = $1 AND ended_at IS NULL
         UNION ALL
         SELECT first_user_id AS user_id FROM social.friendships WHERE second_user_id = $1 AND ended_at IS NULL`,
        [userId],
      );
      return rows.map(row => row.user_id);
    };
    return connection ? read(connection) : this.database.transaction(read);
  }

  milestones(owners: string[] | null, thresholds: number[]) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ participant_id: string; threshold: number; published_at: string }>(
        `WITH participant AS (
           SELECT first_user_id AS id, confirmed_at, ended_at FROM social.friendships WHERE $1::uuid[] IS NULL OR first_user_id = ANY($1)
           UNION ALL
           SELECT second_user_id AS id, confirmed_at, ended_at FROM social.friendships WHERE $1::uuid[] IS NULL OR second_user_id = ANY($1)
         ), changes AS (
           SELECT f.id, event.occurred_at, sum(event.delta) AS delta FROM participant f
           CROSS JOIN LATERAL (VALUES (f.confirmed_at, 1), (f.ended_at, -1)) event(occurred_at, delta)
           WHERE event.occurred_at IS NOT NULL
           GROUP BY f.id, event.occurred_at
         ), totals AS (
           SELECT id, occurred_at, sum(delta) OVER (PARTITION BY id ORDER BY occurred_at) AS active FROM changes
         )
         SELECT id AS participant_id, threshold, ${timestamp('min(occurred_at)')} AS published_at
         FROM totals JOIN unnest($2::int[]) AS threshold ON active >= threshold
         GROUP BY id, threshold`,
        [owners, thresholds],
      );
      return rows;
    });
  }

  friendCandidates(userId: string, cursor: string | undefined, limit: number) {
    return this.database.transaction(async client => (await client.query<{ user_id: string; friendship_id: string }>(
      `SELECT user_id, friendship_id FROM (
         SELECT second_user_id AS user_id, id AS friendship_id FROM social.friendships
           WHERE first_user_id = $1 AND ended_at IS NULL AND ($2::uuid IS NULL OR second_user_id > $2)
         UNION ALL
         SELECT first_user_id AS user_id, id AS friendship_id FROM social.friendships
           WHERE second_user_id = $1 AND ended_at IS NULL AND ($2::uuid IS NULL OR first_user_id > $2)
       ) AS peers ORDER BY user_id LIMIT $3`,
      [userId, cursor, limit],
    )).rows);
  }

  async candidates(userId: string, kind: FriendshipList, cursor: string | undefined, limit: number): Promise<Candidate[]> {
    if (kind === 'friends') {
      const peers = await this.friendCandidates(userId, cursor, limit);
      return peers.map(({ user_id }) => ({ user_id, request_id: null }));
    }
    return this.database.transaction(async (client) => {
      const isIncoming = kind === 'incoming';
      const ownerColumn = isIncoming ? 'recipient_id' : 'sender_id';
      const otherColumn = isIncoming ? 'sender_id' : 'recipient_id';
      const result = await client.query<Candidate>(
        `SELECT ${otherColumn} AS user_id, id AS request_id FROM social.friend_requests
         WHERE ${ownerColumn} = $1 AND resolved_at IS NULL AND ($2::uuid IS NULL OR ${otherColumn} > $2)
         ORDER BY ${otherColumn} LIMIT $3`,
        [userId, cursor, limit],
      );
      return result.rows;
    });
  }

  send(senderId: string, recipientId: string, source?: SendCommand | string) {
    if (senderId === recipientId) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.database.transaction(async (client) => {
      const command = typeof source === 'object' ? source : undefined;
      const seedRequestId = typeof source === 'string' ? source : undefined;
      if (command) {
        await lockSendCommand(client, senderId, command.key);
      }
      await lockPair(client, senderId, recipientId);
      await command?.confirmSession();
      const replay = command ? await prepareSend(client, senderId, recipientId, command) : false;
      if (seedRequestId) {
        const existing = await requestById(client, seedRequestId);
        if (existing && (existing.sender_id !== senderId || existing.recipient_id !== recipientId)) {
          throw new BffProblem('INVALID_REQUEST');
        }
      }

      const state = await relationship(client, senderId, recipientId);
      if (replay || state !== 'none' || (seedRequestId && await pairHasHistory(client, senderId, recipientId))) {
        return state;
      }

      await recordRequest(client, senderId, recipientId, seedRequestId);
      return 'sent';
    });
  }

  respond(actorId: string, requestId: string, action: FriendRequestAction, guard?: MutationGuard) {
    return this.database.transaction(async (client) => {
      const previous = await requestById(client, requestId);
      assertCanRespond(previous, actorId, action);
      await lockPair(client, previous.sender_id, previous.recipient_id);
      await guard?.confirmSession();

      const request = await requestById(client, requestId);
      assertCanRespond(request, actorId, action);
      if (request.resolved_action === action) {
        return;
      }
      if (request.resolved_action !== null) {
        throw new BffProblem('FRIEND_REQUEST_ALREADY_HANDLED');
      }

      if (action === 'accept') {
        await guard?.confirmAvailable(request.sender_id);
      }
      await resolveRequest(client, requestId, request, action);
      if (action === 'accept') {
        this.database.afterCommit(client, () => this.chatAccessChanged.emit('changed', request.sender_id, request.recipient_id));
      }
    });
  }
}
