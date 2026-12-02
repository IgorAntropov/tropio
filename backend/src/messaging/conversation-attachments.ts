import {
  createHash,
  randomUUID,
} from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import {
  attachmentDownloadName,
  attachmentName,
} from './conversation-attachment-input.js';
import type { ConversationAttachmentUpload } from './conversation-attachment-input.js';
import {
  conversationAttachmentLimits,
  conversationAttachmentTotalLimit,
} from './conversation-attachment-policy.js';
import type { ConversationAttachmentKind } from './conversation-attachment-policy.js';
import { processConversationAttachment } from './conversation-attachment-processing.js';
import { conversationMediaRange } from './conversation-media-input.js';
import {
  deleteConversationMedia,
  getConversationMedia,
  putConversationMedia,
} from './conversation-media-storage.js';
import {
  MESSAGING_DATABASE_URL,
  MessagingDatabase,
} from './messaging-database.js';

export type MessageAttachment = {
  id: string;
  kind: ConversationAttachmentKind;
  name: string;
  size_bytes: number;
  content_type: string;
  duration_ms?: number;
};

type UploadScope = { id: string; conversationId: string; actor: string };
type ObjectGeneration = { conversation_id: string; object_generation: string };
type ReadyAttachment = ObjectGeneration & {
  id: string;
  kind: ConversationAttachmentKind;
  name: string;
  content_type: string;
  byte_length: number;
  duration_ms: number | null;
};
type UploadState = Omit<ReadyAttachment, 'content_type' | 'byte_length'> & {
  content_type: string | null;
  byte_length: number | null;
  owner_id: string;
  input_digest: Buffer;
  expired: boolean;
  lease_active: boolean;
  object_write_attempted: boolean;
};

const draftLifetime = '24 hours';
const leaseLifetime = '2 minutes';
const retirementDelay = '15 minutes';
const storageTransactionTimeout = 'SET LOCAL idle_in_transaction_session_timeout TO \'30s\'';
const canExpire = 'expires_at <= clock_timestamp() AND (lease_until IS NULL OR lease_until <= clock_timestamp())';
const readyColumns = 'id, conversation_id, kind, name, content_type, byte_length, duration_ms, object_generation';

function metadata(row: ReadyAttachment): MessageAttachment {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    size_bytes: row.byte_length,
    content_type: row.content_type,
    ...(row.duration_ms !== null && { duration_ms: row.duration_ms }),
  };
}

function objectKey(conversation: string, id: string, generation: string) {
  return `chat-attachments/${conversation}/${id}/${generation}`;
}

function downloadDisposition(name: string) {
  const encoded = encodeURIComponent(name).replace(/['()*]/g, character => '%' + character.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename*=UTF-8''${encoded}`;
}

export function messageAttachmentsColumn(message: string) {
  return `(SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', a.id, 'kind', a.kind, 'name', a.name, 'size_bytes', a.byte_length, 'content_type', a.content_type,
    'duration_ms', a.duration_ms)) ORDER BY relation.ordinal)
    FROM messaging.message_attachments relation JOIN messaging.conversation_attachments a ON a.id = relation.attachment_id
    WHERE (relation.conversation_id, relation.message_id) = (${message}.conversation_id, ${message}.id))`;
}

export async function publishMessageAttachments(client: PoolClient, conversation: string, sender: string, message: string, ids: string[]) {
  const { rows } = await client.query<ReadyAttachment & { input_size: number }>(
    `UPDATE messaging.conversation_attachments SET expires_at = NULL
     WHERE conversation_id = $1 AND owner_id = $2 AND id = ANY($3::uuid[])
       AND content_type IS NOT NULL AND expires_at > clock_timestamp()
     RETURNING ${readyColumns}, input_size`,
    [conversation, sender, ids],
  );
  if (rows.length !== ids.length) {
    throw new BffProblem('NOT_FOUND');
  }
  if (rows.reduce((total, row) => total + row.input_size, 0) > conversationAttachmentTotalLimit) {
    throw new BffProblem('INVALID_REQUEST');
  }
  await client.query(
    `INSERT INTO messaging.message_attachments (conversation_id, message_id, sender_id, attachment_id, ordinal)
     SELECT $1, $2, $3, item.id, item.ordinal FROM unnest($4::uuid[]) WITH ORDINALITY AS item(id, ordinal)`,
    [conversation, message, sender, ids],
  );
  const byId = new Map(rows.map(row => [row.id, metadata(row)]));
  return ids.map(id => byId.get(id)!);
}

@Injectable()
export class ConversationAttachments implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ConversationAttachments.name);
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
        this.logger.warn('Conversation attachment cleanup will retry');
      }).finally(() => {
        if (!this.stopping) {
          this.scheduleCleanup();
        }
      });
    }, 5 * 60 * 1000).unref();
  }

  async upload({ id, conversationId, actor }: UploadScope, input: ConversationAttachmentUpload, checkWrite: () => Promise<void>) {
    if (!input.bytes.length || input.bytes.length > conversationAttachmentLimits[input.kind]) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const name = attachmentName(input.name);
    const digest = createHash('sha256').update(input.bytes).digest();
    const token = randomUUID();
    const deadline = Date.now() + 120_000;
    const scope = { id, conversationId, actor };
    while (true) {
      const reserved = await this.reserve(scope, input.kind, name, digest, input.bytes.length, token);
      if (reserved && 'file' in reserved) {
        return reserved.file;
      }
      if (reserved && 'generation' in reserved) {
        return this.processAndStore(scope, input, checkWrite, token, reserved.generation);
      }
      if (Date.now() >= deadline) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE', { retryAfter: 1 });
      }
      await delay(200);
    }
  }

  private reserve(scope: UploadScope, kind: ConversationAttachmentKind, name: string, digest: Buffer, bytes: number, token: string):
  Promise<{ file: MessageAttachment } | { generation: string } | undefined> {
    const { id, conversationId, actor } = scope;
    return this.database.transaction(async (client) => {
      await client.query(
        `INSERT INTO messaging.conversation_attachments (id, conversation_id, owner_id, kind, name, input_size, input_digest, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp() + $8::interval) ON CONFLICT (id) DO NOTHING`,
        [id, conversationId, actor, kind, name, bytes, digest, draftLifetime],
      );
      const { rows: [state] } = await client.query<UploadState>(
        `SELECT *, coalesce(expires_at <= clock_timestamp(), false) AS expired,
           coalesce(lease_until > clock_timestamp(), false) AS lease_active
         FROM messaging.conversation_attachments WHERE id = $1 FOR NO KEY UPDATE`,
        [id],
      );
      if (!state) {
        return;
      }
      if (state.conversation_id !== conversationId || state.owner_id !== actor) {
        throw new BffProblem('NOT_FOUND');
      }
      if (state.kind !== kind || state.name !== name || !digest.equals(state.input_digest)) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      if (state.lease_active) {
        return;
      }
      if (state.content_type !== null && state.byte_length !== null && !state.expired) {
        return { file: metadata({ ...state, content_type: state.content_type, byte_length: state.byte_length }) };
      }
      if (state.content_type !== null || state.object_write_attempted) {
        await this.retireObject(client, conversationId, id, state.object_generation, state.object_write_attempted);
      }
      const generation = state.expired || state.object_write_attempted ? randomUUID() : state.object_generation;
      await client.query(
        `UPDATE messaging.conversation_attachments SET lease_token = $2, lease_until = clock_timestamp() + $3::interval,
           expires_at = clock_timestamp() + $4::interval, object_generation = $5, object_write_attempted = false,
           content_type = NULL, byte_length = NULL, duration_ms = NULL WHERE id = $1`,
        [id, token, leaseLifetime, draftLifetime, generation],
      );
      return { generation };
    });
  }

  private async processAndStore(scope: UploadScope, input: ConversationAttachmentUpload, checkWrite: () => Promise<void>, token: string, generation: string) {
    const { id, conversationId } = scope;
    try {
      await checkWrite();
      const result = await processConversationAttachment(input.kind, input.bytes, input.contentType);
      await checkWrite();
      const { rowCount } = await this.database.transaction(client => client.query(
        `UPDATE messaging.conversation_attachments SET object_write_attempted = true
         WHERE (id, lease_token, object_generation) = ($1, $2, $3) AND lease_until > clock_timestamp()`,
        [id, token, generation],
      ));
      if (!rowCount) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return await this.database.transaction(async (client) => {
        await client.query(storageTransactionTimeout);
        const { rowCount: reserved } = await client.query(
          `SELECT id FROM messaging.conversation_attachments
           WHERE (id, lease_token, object_generation) = ($1, $2, $3) AND lease_until > clock_timestamp() FOR NO KEY UPDATE`,
          [id, token, generation],
        );
        if (!reserved) {
          throw new BffProblem('DEPENDENCY_UNAVAILABLE');
        }
        await putConversationMedia(objectKey(conversationId, id, generation), result.bytes, result.contentType);
        const { rows: [saved] } = await client.query<ReadyAttachment>(
          `UPDATE messaging.conversation_attachments SET content_type = $2, byte_length = $3, duration_ms = $4,
             expires_at = clock_timestamp() + $5::interval, lease_token = NULL, lease_until = NULL, object_write_attempted = false
           WHERE id = $1 RETURNING ${readyColumns}`,
          [id, result.contentType, result.bytes.length, result.durationMs ?? null, draftLifetime],
        );
        return metadata(saved!);
      });
    }
    catch (error) {
      await this.database.transaction(client => client.query(
        'UPDATE messaging.conversation_attachments SET lease_token = NULL, lease_until = NULL WHERE id = $1 AND lease_token = $2',
        [id, token],
      )).catch(() => undefined);
      throw error;
    }
  }

  async download(conversation: string, message: string, id: string, asDownload: boolean, range?: string, signal?: AbortSignal) {
    const { rows: [file] } = await this.database.transaction(client => client.query<ReadyAttachment>(
      `SELECT file.* FROM messaging.message_attachments relation
       JOIN messaging.conversation_attachments file ON file.id = relation.attachment_id
       WHERE (relation.conversation_id, relation.message_id, file.id) = ($1, $2, $3) AND file.expires_at IS NULL`,
      [conversation, message, id],
    ));
    if (!file) {
      throw new BffProblem('NOT_FOUND');
    }
    const { byte_length: bytes, content_type: contentType } = file;
    const disposition = asDownload || file.kind === 'pdf'
      ? downloadDisposition(attachmentDownloadName(file.name, contentType))
      : undefined;
    const acceptsRanges = file.kind === 'video';
    const requested = acceptsRanges ? range : undefined;
    const slice = requested === undefined ? undefined : conversationMediaRange(requested, bytes);
    if (requested !== undefined && !slice) {
      return { status: 416, contentRange: `bytes */${bytes}`, acceptsRanges } as const;
    }
    const response = await getConversationMedia(objectKey(conversation, id, file.object_generation), slice?.header, signal);
    if (response.status === 416 && acceptsRanges) {
      await response.body?.cancel().catch(() => undefined);
      return { status: 416, contentRange: `bytes */${bytes}`, acceptsRanges } as const;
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
      acceptsRanges,
      disposition,
      stream: response.body,
    } as const;
  }

  async cleanupExpired() {
    await this.database.transaction(async (client) => {
      const { rows } = await client.query<ObjectGeneration & { id: string; object_write_attempted: boolean; content_type: string | null }>(
        `DELETE FROM messaging.conversation_attachments WHERE id IN (
           SELECT id FROM messaging.conversation_attachments WHERE ${canExpire}
           ORDER BY expires_at, id LIMIT 20 FOR NO KEY UPDATE SKIP LOCKED
         ) RETURNING id, conversation_id, object_generation, object_write_attempted, content_type`,
      );
      for (const file of rows) {
        if (file.content_type || file.object_write_attempted) {
          await this.retireObject(client, file.conversation_id, file.id, file.object_generation, file.object_write_attempted);
        }
      }
    });
    const { rows } = await this.database.transaction(client => client.query<{ object_generation: string }>(
      `SELECT object_generation FROM messaging.conversation_attachment_retired_objects WHERE delete_after <= clock_timestamp()
       ORDER BY delete_after, object_generation LIMIT 20`,
    ));
    for (const { object_generation: generation } of rows) {
      if (this.stopping) {
        return;
      }
      try {
        await this.database.transaction(async (client) => {
          await client.query(storageTransactionTimeout);
          const { rows: [object] } = await client.query<{ conversation_id: string; attachment_id: string }>(
            `SELECT conversation_id, attachment_id FROM messaging.conversation_attachment_retired_objects
             WHERE object_generation = $1 FOR NO KEY UPDATE SKIP LOCKED`,
            [generation],
          );
          if (object) {
            await deleteConversationMedia(objectKey(object.conversation_id, object.attachment_id, generation));
            await client.query('DELETE FROM messaging.conversation_attachment_retired_objects WHERE object_generation = $1', [generation]);
          }
        });
      }
      catch {
        this.logger.warn('Cleanup of a replaced conversation attachment will retry');
      }
    }
  }

  private async retireObject(client: PoolClient, conversation: string, id: string, generation: string, attempted: boolean) {
    await client.query(
      `INSERT INTO messaging.conversation_attachment_retired_objects (object_generation, conversation_id, attachment_id, delete_after)
       VALUES ($1, $2, $3, clock_timestamp() + $4::interval) ON CONFLICT DO NOTHING`,
      [generation, conversation, id, attempted ? retirementDelay : '0 seconds'],
    );
  }
}
