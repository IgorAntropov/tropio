import {
  createHash,
  randomUUID,
} from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import type {
  ConversationMediaKind,
  ConversationMediaUpload,
} from './conversation-media-input.js';
import { conversationMediaRange } from './conversation-media-input.js';
import { processConversationMedia } from './conversation-media-processing.js';
import {
  deleteConversationMedia,
  getConversationMedia,
  putConversationMedia,
} from './conversation-media-storage.js';
import {
  MESSAGING_DATABASE_URL,
  MessagingDatabase,
} from './messaging-database.js';

export type MessageMedia = {
  id: string;
  kind: ConversationMediaKind;
  duration_ms: number;
  waveform?: number[];
  listened?: boolean;
};

type UploadRow = {
  id: string;
  kind: ConversationMediaKind;
  duration_ms: number | null;
  waveform: number[] | null;
};

type UploadState = UploadRow & {
  conversation_id: string;
  owner_id: string;
  input_digest: Buffer;
  object_generation: string;
  object_write_attempted: boolean;
  expired: boolean;
  published: boolean;
  lease_active: boolean;
};

type MediaScope = { id: string; conversationId: string; actor: string };

type StoredRow = { kind: ConversationMediaKind; byte_length: number; object_generation: string };

function mediaMetadata(row: UploadRow & { duration_ms: number }): MessageMedia {
  return {
    id: row.id,
    kind: row.kind,
    duration_ms: row.duration_ms,
    ...(row.waveform && { waveform: row.waveform }),
  };
}

function storageKey(conversation: string, media: string, generation: string) {
  return `chat-media/${conversation}/${media}/${generation}.mp4`;
}

const expiredUnpublished = `cm.expires_at <= now() AND (cm.lease_until IS NULL OR cm.lease_until <= now())
  AND NOT EXISTS (SELECT 1 FROM messaging.messages m WHERE m.media_id = cm.id)`;
const leaseLifetime = '2 minutes';
const uploadLifetime = '24 hours';
const retiredObjectDelay = '15 minutes';
const storageTransactionTimeout = 'SET LOCAL idle_in_transaction_session_timeout TO \'30s\'';

export const messageMediaColumns = (column: string) => `(SELECT jsonb_strip_nulls(jsonb_build_object(
  'id', cm.id, 'kind', cm.kind, 'duration_ms', cm.duration_ms, 'waveform', cm.waveform))
  FROM messaging.conversation_media cm WHERE cm.id = ${column} AND cm.duration_ms IS NOT NULL)`;

export async function claimUnpublishedMedia(client: PoolClient, conversationId: string, actor: string, mediaId: string) {
  const { rowCount } = await client.query(
    `UPDATE messaging.conversation_media cm SET expires_at = NULL
     WHERE (cm.conversation_id, cm.owner_id, cm.id) = ($1, $2, $3)
       AND cm.duration_ms IS NOT NULL AND cm.expires_at > clock_timestamp()
       AND NOT EXISTS (SELECT 1 FROM messaging.messages m WHERE m.media_id = cm.id)`,
    [conversationId, actor, mediaId],
  );
  if (!rowCount) {
    throw new BffProblem('NOT_FOUND');
  }
}

@Injectable()
export class ConversationMedia implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ConversationMedia.name);
  private timer?: ReturnType<typeof setTimeout>;
  private cleanup?: Promise<void>;
  private stopping = false;

  constructor(
    @Inject(MessagingDatabase) private readonly database: MessagingDatabase,
    @Inject(MESSAGING_DATABASE_URL) private readonly databaseUrl?: string,
  ) {}

  onApplicationBootstrap() {
    if (this.databaseUrl) {
      this.scheduleCleanup();
    }
  }

  async onModuleDestroy() {
    this.stopping = true;
    clearTimeout(this.timer);
    await this.cleanup;
  }

  private scheduleCleanup() {
    this.timer = setTimeout(() => {
      this.cleanup = this.cleanupExpired().catch(() => {
        this.logger.warn('Conversation recording cleanup will retry');
      }).finally(() => {
        if (!this.stopping) {
          this.scheduleCleanup();
        }
      });
    }, 5 * 60 * 1000).unref();
  }

  async upload(scope: MediaScope, input: ConversationMediaUpload, checkWrite: () => Promise<void>): Promise<MessageMedia> {
    const { id, conversationId, actor } = scope;
    const digest = createHash('sha256').update(input.bytes).digest();
    const token = randomUUID();
    const deadline = Date.now() + 120_000;
    let generation: string | undefined;
    while (true) {
      const claimed = await this.database.transaction(async (client) => {
        let state = await this.uploadState(client, scope, input.kind, digest);
        if (!state) {
          await client.query(
            `INSERT INTO messaging.conversation_media (id, conversation_id, owner_id, kind, input_digest, expires_at)
             VALUES ($1, $2, $3, $4, $5, now() + $6::interval) ON CONFLICT (id) DO NOTHING`,
            [id, conversationId, actor, input.kind, digest, uploadLifetime],
          );
          state = await this.uploadState(client, scope, input.kind, digest);
        }
        if (!state || state.lease_active) {
          return {};
        }
        if (state.duration_ms !== null && (!state.expired || state.published)) {
          return { state: mediaMetadata({ ...state, duration_ms: state.duration_ms }) };
        }
        if (state.expired && !await this.expireObject(client, id, state.object_generation)) {
          return {};
        }
        const { rows: [reserved] } = await client.query<{ object_generation: string }>(
          `UPDATE messaging.conversation_media cm
           SET lease_token = $2, lease_until = now() + $3::interval,
               expires_at = CASE WHEN cm.expires_at > now() THEN cm.expires_at ELSE now() + $4::interval END,
               object_generation = CASE WHEN cm.expires_at <= now() OR cm.object_write_attempted THEN gen_random_uuid() ELSE cm.object_generation END,
               object_write_attempted = false, duration_ms = NULL, byte_length = NULL, waveform = NULL
           WHERE cm.id = $1 AND (cm.duration_ms IS NULL OR cm.expires_at <= now())
             AND (cm.conversation_id, cm.owner_id, cm.kind, cm.input_digest) = ($5, $6, $7, $8)
             AND (cm.object_generation, cm.object_write_attempted) = ($9, $10)
             AND (cm.lease_until IS NULL OR cm.lease_until <= now())
             AND NOT EXISTS (SELECT 1 FROM messaging.messages m WHERE m.media_id = cm.id)
           RETURNING cm.object_generation`,
          [id, token, leaseLifetime, uploadLifetime, conversationId, actor, input.kind, digest, state.object_generation, state.object_write_attempted],
        );
        if (reserved && state.object_write_attempted && !state.expired) {
          await this.retireObject(client, conversationId, id, state.object_generation);
        }
        return { generation: reserved?.object_generation };
      });
      if (claimed.state) {
        return claimed.state;
      }
      if (claimed.generation) {
        generation = claimed.generation;
        break;
      }
      if (Date.now() >= deadline) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      await delay(200);
    }

    try {
      await checkWrite();
      const processed = await processConversationMedia(input.kind, input.bytes, input.contentType);
      await checkWrite();
      const key = storageKey(conversationId, id, generation);
      const { rowCount: marked } = await this.database.transaction(client => client.query(
        `UPDATE messaging.conversation_media SET object_write_attempted = true
         WHERE (id, lease_token, object_generation) = ($1, $2, $3) AND lease_until > now()`,
        [id, token, generation],
      ));
      if (!marked) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return await this.database.transaction(async (client) => {
        await client.query(storageTransactionTimeout);
        const { rowCount } = await client.query(
          `SELECT 1 FROM messaging.conversation_media
           WHERE (id, lease_token, object_generation) = ($1, $2, $3) AND lease_until > now() FOR NO KEY UPDATE`,
          [id, token, generation],
        );
        if (!rowCount) {
          throw new BffProblem('DEPENDENCY_UNAVAILABLE');
        }
        await putConversationMedia(key, processed.bytes, processed.contentType);
        const { rows: [saved] } = await client.query<UploadRow & { duration_ms: number }>(
          `UPDATE messaging.conversation_media
           SET duration_ms = $2, byte_length = $3, waveform = $4::jsonb, expires_at = now() + $5::interval,
               object_write_attempted = false, lease_token = NULL, lease_until = NULL
           WHERE id = $1 RETURNING id, kind, duration_ms, waveform`,
          [id, processed.durationMs, processed.bytes.length, processed.waveform ? JSON.stringify(processed.waveform) : null, uploadLifetime],
        );
        return mediaMetadata(saved!);
      });
    }
    catch (error) {
      await this.database.transaction(client => client.query(
        'UPDATE messaging.conversation_media SET lease_token = NULL, lease_until = NULL WHERE id = $1 AND lease_token = $2',
        [id, token],
      )).catch(() => undefined);
      throw error;
    }
  }

  private async uploadState(client: PoolClient, scope: MediaScope, kind: ConversationMediaKind, digest: Buffer) {
    const { rows: [upload] } = await client.query<UploadState>(
      `SELECT cm.*, coalesce(cm.expires_at <= now(), false) AS expired, coalesce(cm.lease_until > now(), false) AS lease_active,
         EXISTS (SELECT 1 FROM messaging.messages m WHERE m.media_id = cm.id) AS published
       FROM messaging.conversation_media cm WHERE cm.id = $1`,
      [scope.id],
    );
    if (!upload) {
      return;
    }
    if (upload.conversation_id !== scope.conversationId || upload.owner_id !== scope.actor) {
      throw new BffProblem('NOT_FOUND');
    }
    if (upload.kind !== kind || !digest.equals(upload.input_digest)) {
      throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
    }
    return upload;
  }

  async download(conversationId: string, messageId: string, mediaId: string, range?: string, signal?: AbortSignal) {
    const { rows: [stored] } = await this.database.transaction(client => client.query<StoredRow>(
      `SELECT cm.kind, cm.byte_length, cm.object_generation FROM messaging.messages m JOIN messaging.conversation_media cm ON cm.id = m.media_id
       WHERE (m.conversation_id, m.id, m.media_id) = ($1, $2, $3) AND cm.duration_ms IS NOT NULL`,
      [conversationId, messageId, mediaId],
    ));
    if (!stored) {
      throw new BffProblem('NOT_FOUND');
    }
    const contentType = stored.kind === 'voice' ? 'audio/mp4' : 'video/mp4';
    const bytes = stored.byte_length;
    const slice = range === undefined ? undefined : conversationMediaRange(range, bytes);
    if (range !== undefined && !slice) {
      return { status: 416, contentType, contentRange: `bytes */${bytes}` } as const;
    }
    const response = await getConversationMedia(storageKey(conversationId, mediaId, stored.object_generation), slice?.header, signal);
    if (response.status === 416) {
      await response.body?.cancel().catch(() => undefined);
      return { status: 416, contentType, contentRange: `bytes */${bytes}` } as const;
    }
    const status = slice ? 206 : 200;
    const contentLength = slice ? slice.end - slice.start + 1 : bytes;
    const contentRange = slice ? `bytes ${slice.start}-${slice.end}/${bytes}` : undefined;
    if (response.status !== status || !response.body || response.headers.get('content-length') !== String(contentLength)
      || (slice && response.headers.get('content-range') !== contentRange)) {
      await response.body?.cancel().catch(() => undefined);
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    return {
      status,
      contentType,
      contentLength,
      contentRange,
      stream: response.body,
    } as const;
  }

  async markListened(actor: string, conversationId: string, messageId: string) {
    return this.database.transaction(async (client) => {
      const { rowCount } = await client.query(
        `SELECT 1 FROM messaging.messages m JOIN messaging.conversation_media cm ON cm.id = m.media_id
         WHERE (m.conversation_id, m.id) = ($1, $2) AND cm.kind = 'voice'`,
        [conversationId, messageId],
      );
      if (!rowCount) {
        throw new BffProblem('NOT_FOUND');
      }
      await client.query(
        `INSERT INTO messaging.message_media_listens (conversation_id, message_id, user_id)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [conversationId, messageId, actor],
      );
      return { listened: true } as const;
    });
  }

  async cleanupExpired() {
    await this.cleanupRetiredObjects();
    const { rows } = await this.database.transaction(client => client.query<{ id: string }>(
      `SELECT cm.id FROM messaging.conversation_media cm WHERE ${expiredUnpublished}
       ORDER BY cm.expires_at, cm.id LIMIT 20`,
    ));
    for (const { id } of rows) {
      if (this.stopping) {
        return;
      }
      try {
        await this.database.transaction(async (client) => {
          if (await this.expireObject(client, id)) {
            await client.query('DELETE FROM messaging.conversation_media WHERE id = $1', [id]);
          }
        });
      }
      catch {
        this.logger.warn('An expired conversation recording will be retried');
      }
    }
  }

  private async expireObject(client: PoolClient, id: string, generation?: string) {
    await client.query(storageTransactionTimeout);
    const { rows: [pending] } = await client.query<Pick<UploadState, 'conversation_id' | 'object_generation' | 'object_write_attempted'>>(
      `SELECT cm.conversation_id, cm.object_generation, cm.object_write_attempted FROM messaging.conversation_media cm
       WHERE cm.id = $1 AND ($2::uuid IS NULL OR cm.object_generation = $2) AND ${expiredUnpublished}
       FOR NO KEY UPDATE SKIP LOCKED`,
      [id, generation ?? null],
    );
    if (!pending) {
      return false;
    }
    const { rowCount } = await client.query('SELECT 1 FROM messaging.messages WHERE media_id = $1', [id]);
    if (rowCount) {
      return false;
    }
    await deleteConversationMedia(storageKey(pending.conversation_id, id, pending.object_generation));
    if (pending.object_write_attempted) {
      await this.retireObject(client, pending.conversation_id, id, pending.object_generation);
    }
    return true;
  }

  private async retireObject(client: PoolClient, conversationId: string, mediaId: string, generation: string) {
    await client.query(
      `INSERT INTO messaging.conversation_media_retired_objects (object_generation, conversation_id, media_id, delete_after)
       VALUES ($1, $2, $3, statement_timestamp() + $4::interval) ON CONFLICT DO NOTHING`,
      [generation, conversationId, mediaId, retiredObjectDelay],
    );
  }

  private async cleanupRetiredObjects() {
    const { rows } = await this.database.transaction(client => client.query<{ object_generation: string }>(
      `SELECT object_generation FROM messaging.conversation_media_retired_objects WHERE delete_after <= now()
       ORDER BY delete_after, object_generation LIMIT 20`,
    ));
    for (const { object_generation: generation } of rows) {
      if (this.stopping) {
        return;
      }
      try {
        await this.database.transaction(async (client) => {
          await client.query(storageTransactionTimeout);
          const { rows: [object] } = await client.query<{ conversation_id: string; media_id: string }>(
            `SELECT conversation_id, media_id FROM messaging.conversation_media_retired_objects
             WHERE object_generation = $1 FOR NO KEY UPDATE SKIP LOCKED`,
            [generation],
          );
          if (object) {
            await deleteConversationMedia(storageKey(object.conversation_id, object.media_id, generation));
            await client.query('DELETE FROM messaging.conversation_media_retired_objects WHERE object_generation = $1', [generation]);
          }
        });
      }
      catch {
        this.logger.warn('Cleanup of a replaced conversation recording will be retried');
      }
    }
  }
}
