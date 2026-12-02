import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import type { ConversationLocation } from './conversation-attachment-input.js';
import { messageAttachmentsColumn } from './conversation-attachments.js';
import type { MessageAttachment } from './conversation-attachments.js';
import type { MessageMedia } from './conversation-media.js';
import { messageMediaColumns } from './conversation-media.js';
import type { ConversationReceiptStatus } from './conversation-receipts.js';

type MessageReply = { message_id: string; sender_id: string; text: string };

export type MessageRow = {
  id: string;
  sender_id: string;
  text: string;
  created_at: string;
  position: string;
  client_message_id: string;
  reply_to_message_id: string | null;
  reply_to: MessageReply | null;
  media: MessageMedia | null;
  media_id: string | null;
  attachments: MessageAttachment[] | null;
  location: ConversationLocation | null;
  receipt_status?: ConversationReceiptStatus;
};

export const messageColumns = `m.id, m.sender_id, m.text, ${utcTimestamp('m.created_at')} AS created_at,
  m.position, m.client_message_id, m.reply_to_message_id, m.media_id, ${messageMediaColumns('m.media_id')} AS media,
  m.location, ${messageAttachmentsColumn('m')} AS attachments,
  CASE WHEN m.reply_to_message_id IS NOT NULL THEN (SELECT jsonb_build_object(
     'message_id', source.id,
     'sender_id', source.sender_id,
     'text', CASE
       WHEN char_length(source.text) > 160 THEN left(source.text, 159) || '…'
       WHEN source.text <> '' THEN source.text
       WHEN media.kind = 'voice' THEN 'Голосовое сообщение'
       WHEN media.kind = 'video' THEN 'Круглое видео'
       WHEN source.attachment_count > 0 THEN 'Вложения'
       WHEN source.location IS NOT NULL THEN 'Геопозиция'
       ELSE source.text END)
   FROM messaging.messages source LEFT JOIN messaging.conversation_media media ON media.id = source.media_id
   WHERE (source.conversation_id, source.id) = (m.conversation_id, m.reply_to_message_id))
  END AS reply_to`;

export function utcTimestamp(column: string) {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export function message(row: MessageRow) {
  const { id, sender_id, text, created_at, position, client_message_id, reply_to, media, attachments, location, receipt_status } = row;
  return {
    id,
    sender_id,
    text,
    created_at,
    position,
    client_message_id,
    ...(reply_to && { reply_to }),
    ...(media && { media }),
    ...(attachments && { attachments }),
    ...(location && { location }),
    ...(receipt_status && { receipt_status }),
  };
}

export async function addMessageListens(client: PoolClient, actor: string, rows: MessageRow[]) {
  const voice = rows.filter(row => row.media?.kind === 'voice');
  if (!voice.length) {
    return;
  }
  const { rows: listened } = await client.query<{ message_id: string }>(
    'SELECT message_id FROM messaging.message_media_listens WHERE user_id = $1 AND message_id = ANY ($2::uuid[])',
    [actor, voice.map(row => row.id)],
  );
  const ids = new Set(listened.map(row => row.message_id));
  for (const row of voice) {
    row.media!.listened = ids.has(row.id);
  }
}

export function messageAuthorIds(rows: MessageRow[]) {
  return rows.flatMap(row => row.reply_to ? [row.sender_id, row.reply_to.sender_id] : [row.sender_id]);
}

export function messageForViewer(saved: ReturnType<typeof message>, viewerId: string) {
  const { client_message_id, receipt_status, ...publicMessage } = saved;
  return {
    ...publicMessage,
    ...(saved.sender_id === viewerId && { client_message_id, ...(receipt_status && { receipt_status }) }),
  };
}

export async function requireConversationMessage(client: PoolClient, conversationId: string, messageId: string) {
  const { rowCount } = await client.query(
    'SELECT 1 FROM messaging.messages WHERE (conversation_id, id) = ($1, $2)',
    [conversationId, messageId],
  );
  if (!rowCount) {
    throw new BffProblem('NOT_FOUND');
  }
}

export async function readPosition(client: PoolClient, conversationId: string, actor: string) {
  const { rows: [read] } = await client.query<{ message_position: string }>(
    'SELECT message_position FROM messaging.read_positions WHERE conversation_id = $1 AND user_id = $2',
    [conversationId, actor],
  );
  return read?.message_position ?? null;
}
