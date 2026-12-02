import type { PoolClient } from 'pg';

export type MessageRow = {
  id: string;
  sender_id: string;
  text: string;
  created_at: string;
  position: string;
  client_message_id: string;
};

export const messageColumns = `id, sender_id, text, ${utcTimestamp('created_at')} AS created_at, position, client_message_id`;

export function utcTimestamp(column: string) {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export function message(row: MessageRow) {
  const { id, sender_id, text, created_at, position, client_message_id } = row;
  return {
    id,
    sender_id,
    text,
    created_at,
    position,
    client_message_id,
  };
}

export function messageForViewer(saved: ReturnType<typeof message>, viewerId: string) {
  const { client_message_id, ...publicMessage } = saved;
  return { ...publicMessage, ...(saved.sender_id === viewerId && { client_message_id }) };
}

export async function readPosition(client: PoolClient, conversationId: string, actor: string) {
  const { rows: [read] } = await client.query<{ message_position: string }>(
    'SELECT message_position FROM messaging.read_positions WHERE conversation_id = $1 AND user_id = $2',
    [conversationId, actor],
  );
  return read?.message_position ?? null;
}
