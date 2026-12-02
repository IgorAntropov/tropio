import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { uuid } from '../identity/identity-input.js';
import { utcTimestamp } from './conversation-message.js';
import type { MessageRow } from './conversation-message.js';

export type ConversationReceiptStatus = 'sent' | 'delivered' | 'read';

type ReceiptStatus = { message_id: string; status: ConversationReceiptStatus };
type ReaderCounts = { recipient_count: number | null; read_count: number | null };
type Reader = { user_id: string; read_at: string | null };

export function canonicalReceiptIds(ids: unknown) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 50) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return [...new Set(ids.map(id => uuid(id).toLowerCase()))];
}

export async function messageReceiptStatuses(client: PoolClient, conversationId: string, actor: string, ids: string[]) {
  const { rows } = await client.query<ReceiptStatus>(
    `SELECT m.id AS message_id, CASE
       WHEN EXISTS (SELECT 1 FROM messaging.message_receipts r WHERE r.message_id = m.id AND r.read_order IS NOT NULL) THEN 'read'
       WHEN EXISTS (SELECT 1 FROM messaging.message_receipts r WHERE r.message_id = m.id AND r.delivered_at IS NOT NULL) THEN 'delivered'
       ELSE 'sent' END AS status
     FROM unnest($3::uuid[]) WITH ORDINALITY AS target(id, ordinal)
     JOIN messaging.messages m ON (m.conversation_id, m.id, m.sender_id) = ($1, target.id, $2)
     ORDER BY target.ordinal`,
    [conversationId, actor, ids],
  );
  return rows;
}

export async function addOwnReceiptStatuses(client: PoolClient, conversationId: string, actor: string, rows: MessageRow[]) {
  const outgoing = rows.filter(row => row.sender_id === actor);
  if (!outgoing.length) {
    return;
  }
  const statuses = await messageReceiptStatuses(client, conversationId, actor, outgoing.map(row => row.id));
  const byMessage = new Map(statuses.map(row => [row.message_id, row.status]));
  for (const row of outgoing) {
    row.receipt_status = byMessage.get(row.id);
  }
}

export async function acknowledgeMessageDelivery(client: PoolClient, conversationId: string, actor: string, ids: string[]) {
  const { rows } = await client.query<{ sender_id: string; receipt_changed: boolean }>(
    `UPDATE messaging.message_receipts r SET delivered_at = statement_timestamp()
     FROM messaging.messages m
     WHERE (r.conversation_id, r.message_id) = (m.conversation_id, m.id)
       AND r.conversation_id = $1 AND r.recipient_user_id = $2 AND r.message_id = ANY ($3::uuid[])
       AND r.delivered_at IS NULL AND m.sender_id <> $2
     RETURNING m.sender_id, r.read_order IS NULL AS receipt_changed`,
    [conversationId, actor, ids],
  );
  return rows.filter(row => row.receipt_changed).map(row => row.sender_id);
}

export async function recordMessageReads(
  client: PoolClient, conversationId: string, actor: string, previous: string | null, through: string,
) {
  const { rows } = await client.query<{ sender_id: string }>(
    `UPDATE messaging.message_receipts r
     SET read_order = nextval('messaging.message_read_order'), read_at = statement_timestamp()
     FROM messaging.messages m
     WHERE (r.conversation_id, r.message_id) = (m.conversation_id, m.id)
       AND r.conversation_id = $1 AND r.recipient_user_id = $2
       AND m.position > coalesce($3::bigint, 0) AND m.position <= $4
       AND r.read_order IS NULL AND m.sender_id <> $2
     RETURNING m.sender_id`,
    [conversationId, actor, previous, through],
  );
  return rows.map(row => row.sender_id);
}

export async function messageReaderPage(
  client: PoolClient, conversationId: string, actor: string, messageId: string, afterRecipient: string | null, limit: number,
) {
  const { rows: [snapshot] } = await client.query<ReaderCounts & { anchor_order: string | null }>(
    `SELECT CASE WHEN m.receipt_recipients_known THEN count(r.recipient_user_id)::integer END AS recipient_count,
       CASE WHEN m.receipt_recipients_known THEN count(r.read_order)::integer END AS read_count,
       (SELECT anchor.read_order FROM messaging.message_receipts anchor
        WHERE (anchor.message_id, anchor.recipient_user_id) = (m.id, $4)) AS anchor_order
     FROM messaging.messages m LEFT JOIN messaging.message_receipts r ON r.message_id = m.id
     WHERE (m.conversation_id, m.id, m.sender_id) = ($1, $2, $3)
     GROUP BY m.id`,
    [conversationId, messageId, actor, afterRecipient],
  );
  if (!snapshot) {
    throw new BffProblem('NOT_FOUND');
  }
  const { anchor_order, ...counts } = snapshot;
  if (afterRecipient !== null && anchor_order === null) {
    throw new BffProblem('INVALID_REQUEST');
  }
  if (!counts.read_count) {
    return { counts, readers: [] };
  }
  const { rows: readers } = await client.query<Reader>(
    `SELECT recipient_user_id AS user_id, ${utcTimestamp('read_at')} AS read_at
     FROM messaging.message_receipts WHERE message_id = $1
       AND read_order IS NOT NULL AND read_order > coalesce($2::bigint, 0)
     ORDER BY read_order LIMIT $3`,
    [messageId, anchor_order, limit],
  );
  return { counts, readers };
}
