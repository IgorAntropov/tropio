import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import {
  matchesPassword,
  randomToken,
  tokenHash,
} from './identity-crypto.js';
import { IdentityDatabase } from './identity-database.js';
import {
  IdentityService,
  loadSession,
  lockAccount,
} from './identity.service.js';

export type AccountDeletionState = 'awaiting_confirmation' | 'processing' | 'confirmation_required' | 'completed';
export type AccountDeletionResult = { operation_id: string; state: AccountDeletionState };
type AcceptedDeletion = AccountDeletionResult & { state: 'processing' | 'completed' };
type PublicRevision = { poi_id: string; public_revision_id: string };
type Operation = AccountDeletionResult & { idempotency_key: string | null; expired: boolean };

export type AccountDeletionIntent = {
  operationId: string;
  authorId: string;
  expectedPreview: PublicRevision[];
  lease: string;
};

export type AccountDeletionWithdrawalEvent = {
  eventId: string;
  operationId: string;
  authorId: string;
  lease: string;
};

async function deletableSession(client: PoolClient, token: string) {
  const session = await loadSession(client, token);
  const { rows: [account] } = await client.query<{ password_hash: string }>(
    `SELECT u.password_hash FROM identity.users u
     WHERE u.id = $1 AND u.email_verified_at IS NOT NULL AND u.password_hash IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM identity.user_roles r WHERE r.user_id = u.id AND r.role_code = 'super_admin')`,
    [session.id],
  );
  if (!account) {
    throw new BffProblem('ACCOUNT_DELETION_SUPPORT_REQUIRED');
  }
  return { id: session.id, sessionId: session.session_id, passwordHash: account.password_hash };
}

async function confirmableOperation(
  client: PoolClient, session: Awaited<ReturnType<typeof deletableSession>>, operationId: string, key: string,
): Promise<Operation> {
  const { rowCount: keyReused } = await client.query(
    `SELECT 1 FROM identity.account_deletion_operations WHERE (user_id, idempotency_key) = ($1, $2) AND id <> $3`,
    [session.id, key, operationId],
  );
  if (keyReused) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  const { rows: [operation] } = await client.query<Operation>(
    `SELECT id AS operation_id, state, idempotency_key, expires_at <= clock_timestamp() AS expired
     FROM identity.account_deletion_operations WHERE (id, user_id, session_id) = ($1, $2, $3)`,
    [operationId, session.id, session.sessionId],
  );
  if (!operation) {
    throw new BffProblem('NOT_FOUND');
  }
  if (operation.state === 'confirmation_required' || (operation.state === 'awaiting_confirmation' && operation.expired)) {
    throw new BffProblem('ACCOUNT_DELETION_PREVIEW_STALE');
  }
  if (operation.idempotency_key !== null && operation.idempotency_key !== key) {
    throw new BffProblem('ACCOUNT_DELETION_IN_PROGRESS');
  }
  return operation;
}

@Injectable()
export class IdentityAccountDeletion {
  constructor(
    @Inject(IdentityDatabase) private readonly database: IdentityDatabase,
    @Inject(IdentityService) private readonly identity: IdentityService,
  ) {}

  async previewOwner(token: string): Promise<string> {
    const authorId = await this.database.transaction(async client => (await deletableSession(client, token)).id);
    await this.identity.limitAccountDeletion(authorId, 'preview');
    return authorId;
  }

  createPreview(token: string, authorId: string, expectedPreview: readonly PublicRevision[]) {
    const operationId = randomUUID();
    const statusToken = randomToken();
    return this.database.transaction(async (client) => {
      await lockAccount(client, authorId);
      const session = await deletableSession(client, token);
      if (session.id !== authorId) {
        throw new BffProblem('SESSION_REQUIRED');
      }
      const { rowCount: pending } = await client.query(
        `SELECT 1 FROM identity.account_deletion_operations WHERE user_id = $1 AND state = 'processing'`,
        [authorId],
      );
      if (pending) {
        throw new BffProblem('ACCOUNT_DELETION_IN_PROGRESS');
      }
      const { rows: [preview] } = await client.query<{ expires_at: Date }>(
        `INSERT INTO identity.account_deletion_operations
           (id, user_id, session_id, expected_preview, status_token_hash, created_at, expires_at)
         SELECT $1, $2, $3, $4::jsonb, $5, statement_timestamp(), statement_timestamp() + interval '15 minutes'
         RETURNING expires_at`,
        [operationId, authorId, session.sessionId, JSON.stringify(expectedPreview), tokenHash(statusToken)],
      );
      return {
        operation_id: operationId,
        published_place_count: expectedPreview.length,
        expires_at: preview!.expires_at.toISOString(),
        status_token: statusToken,
      };
    });
  }

  async accept(token: string, operationIdInput: string, idempotencyKeyInput: string, password: string): Promise<AcceptedDeletion> {
    const operationId = operationIdInput.toLowerCase();
    const idempotencyKey = idempotencyKeyInput.toLowerCase();
    const credential = await this.database.transaction(async (client) => {
      const session = await deletableSession(client, token);
      await confirmableOperation(client, session, operationId, idempotencyKey);
      return session;
    });
    await this.identity.limitAccountDeletion(credential.id, 'confirm');
    if (!await matchesPassword(password, credential.passwordHash)) {
      throw new BffProblem('INVALID_CREDENTIALS');
    }

    return this.database.transaction(async (client) => {
      await lockAccount(client, credential.id);
      const session = await deletableSession(client, token);
      if (session.id !== credential.id || session.sessionId !== credential.sessionId || session.passwordHash !== credential.passwordHash) {
        throw new BffProblem('INVALID_CREDENTIALS');
      }
      const operation = await confirmableOperation(client, session, operationId, idempotencyKey);
      if (operation.state === 'processing' || operation.state === 'completed') {
        return { operation_id: operationId, state: operation.state };
      }
      const { rowCount: pending } = await client.query(
        `SELECT 1 FROM identity.account_deletion_operations WHERE user_id = $1 AND state = 'processing'`,
        [session.id],
      );
      if (pending) {
        throw new BffProblem('ACCOUNT_DELETION_IN_PROGRESS');
      }
      const { rowCount } = await client.query(
        `UPDATE identity.account_deletion_operations SET state = 'processing', idempotency_key = $2
         WHERE id = $1 AND state = 'awaiting_confirmation' AND expires_at > clock_timestamp()`,
        [operationId, idempotencyKey],
      );
      if (!rowCount) {
        throw new BffProblem('ACCOUNT_DELETION_PREVIEW_STALE');
      }
      return { operation_id: operationId, state: 'processing' };
    });
  }

  status(operationId: string, statusToken: string): Promise<AccountDeletionResult> {
    return this.database.transaction(async (client) => {
      const { rows: [result] } = await client.query<AccountDeletionResult>(
        `SELECT id AS operation_id, state FROM identity.account_deletion_operations
         WHERE (id, status_token_hash) = ($1, $2) AND (
           state = 'processing' OR (state = 'awaiting_confirmation' AND expires_at > clock_timestamp())
           OR decided_at + interval '24 hours' > clock_timestamp()
         )`,
        [operationId, tokenHash(statusToken)],
      );
      if (!result) {
        throw new BffProblem('NOT_FOUND');
      }
      return result;
    });
  }

  pruneExpiredReceipts(): Promise<void> {
    return this.database.transaction(async (client) => {
      await client.query(
        `WITH expired AS (
           SELECT id FROM identity.account_deletion_operations WHERE status_token_hash IS NOT NULL AND (
             (state = 'awaiting_confirmation' AND expires_at <= statement_timestamp())
             OR decided_at <= statement_timestamp() - interval '24 hours'
           )
           LIMIT 100 FOR UPDATE SKIP LOCKED
         )
         UPDATE identity.account_deletion_operations SET status_token_hash = NULL, expected_preview = NULL
         FROM expired WHERE account_deletion_operations.id = expired.id`,
      );
    });
  }

  claimIntent(operationId?: string): Promise<AccountDeletionIntent | undefined> {
    return this.database.transaction(async (client) => {
      const { rows: [intent] } = await client.query<AccountDeletionIntent>(
        `WITH candidate AS (
           SELECT id FROM identity.account_deletion_operations
           WHERE state = 'processing' AND ($1::uuid IS NULL OR id = $1)
             AND (lease_until IS NULL OR lease_until <= clock_timestamp())
           ORDER BY coalesce(lease_until, created_at), id LIMIT 1 FOR UPDATE SKIP LOCKED
         )
         UPDATE identity.account_deletion_operations op SET lease_id = $2, lease_until = clock_timestamp() + interval '30 seconds'
         FROM candidate WHERE op.id = candidate.id
         RETURNING op.id AS "operationId", op.user_id AS "authorId", op.expected_preview AS "expectedPreview", op.lease_id AS lease`,
        [operationId ?? null, randomUUID()],
      );
      return intent;
    });
  }

  finishIntent(intent: AccountDeletionIntent, outcome: 'committed' | 'stale'): Promise<AccountDeletionResult> {
    return this.database.transaction(async (client) => {
      await lockAccount(client, intent.authorId);
      const { rows: [finished] } = await client.query<AccountDeletionResult & { decided_at: Date }>(
        `UPDATE identity.account_deletion_operations
         SET state = $4, decided_at = clock_timestamp(), expected_preview = NULL, lease_id = NULL, lease_until = NULL
         WHERE (id, user_id, lease_id) = ($1, $2, $3) AND state = 'processing'
         RETURNING id AS operation_id, state, decided_at`,
        [intent.operationId, intent.authorId, intent.lease, outcome === 'committed' ? 'completed' : 'confirmation_required'],
      );
      if (!finished) {
        const { rows: [result] } = await client.query<AccountDeletionResult>(
          'SELECT id AS operation_id, state FROM identity.account_deletion_operations WHERE (id, user_id) = ($1, $2)',
          [intent.operationId, intent.authorId],
        );
        if (!result) {
          throw new BffProblem('DEPENDENCY_UNAVAILABLE');
        }
        return result;
      }
      if (finished.state === 'completed') {
        await client.query(`UPDATE identity.users SET status = 'deleted', updated_at = clock_timestamp() WHERE id = $1`, [intent.authorId]);
        await client.query(
          'UPDATE identity.sessions SET revoked_at = clock_timestamp() WHERE user_id = $1 AND revoked_at IS NULL',
          [intent.authorId],
        );
        await client.query(
          `INSERT INTO identity.account_deletion_outbox (event_id, operation_id, author_user_id, occurred_at) VALUES ($1, $2, $3, $4)`,
          [randomUUID(), intent.operationId, intent.authorId, finished.decided_at],
        );
        this.database.afterCommit(client, () => this.identity.sessionChanged.emit('changed', intent.authorId));
      }
      return { operation_id: finished.operation_id, state: finished.state };
    });
  }

  claimWithdrawalEvent(): Promise<AccountDeletionWithdrawalEvent | undefined> {
    return this.database.transaction(async (client) => {
      const { rows: [event] } = await client.query<AccountDeletionWithdrawalEvent>(
        `WITH candidate AS (
           SELECT event_id FROM identity.account_deletion_outbox WHERE acknowledged_at IS NULL
             AND (lease_until IS NULL OR lease_until <= clock_timestamp())
           ORDER BY coalesce(lease_until, occurred_at), event_id LIMIT 1 FOR UPDATE SKIP LOCKED
         )
         UPDATE identity.account_deletion_outbox e SET lease_id = $1, lease_until = clock_timestamp() + interval '30 seconds'
         FROM candidate WHERE e.event_id = candidate.event_id
         RETURNING e.event_id AS "eventId", e.operation_id AS "operationId", e.author_user_id AS "authorId", e.lease_id AS lease`,
        [randomUUID()],
      );
      return event;
    });
  }

  ackWithdrawalEvent(event: AccountDeletionWithdrawalEvent): Promise<void> {
    return this.database.transaction(async (client) => {
      await client.query(
        `UPDATE identity.account_deletion_outbox SET acknowledged_at = clock_timestamp(), lease_id = NULL, lease_until = NULL
         WHERE (event_id, lease_id) = ($1, $2) AND acknowledged_at IS NULL`,
        [event.eventId, event.lease],
      );
    });
  }
}
