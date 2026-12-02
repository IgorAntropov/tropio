import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';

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
};

export const messageColumns = `m.id, m.sender_id, m.text, ${utcTimestamp('m.created_at')} AS created_at,
  m.position, m.client_message_id, m.reply_to_message_id,
  CASE WHEN m.reply_to_message_id IS NOT NULL THEN (SELECT jsonb_build_object(
     'message_id', source.id,
     'sender_id', source.sender_id,
     'text', CASE WHEN char_length(source.text) > 160 THEN left(source.text, 159) || '…' ELSE source.text END)
   FROM messaging.messages source WHERE (source.conversation_id, source.id) = (m.conversation_id, m.reply_to_message_id))
  END AS reply_to`;

export function utcTimestamp(column: string) {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export function message(row: MessageRow) {
  const { id, sender_id, text, created_at, position, client_message_id, reply_to } = row;
  return {
    id,
    sender_id,
    text,
    created_at,
    position,
    client_message_id,
    ...(reply_to && { reply_to }),
  };
}

export function messageAuthorIds(rows: MessageRow[]) {
  return rows.flatMap(row => row.reply_to ? [row.sender_id, row.reply_to.sender_id] : [row.sender_id]);
}

export function messageForViewer(saved: ReturnType<typeof message>, viewerId: string) {
  const { client_message_id, ...publicMessage } = saved;
  return { ...publicMessage, ...(saved.sender_id === viewerId && { client_message_id }) };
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
