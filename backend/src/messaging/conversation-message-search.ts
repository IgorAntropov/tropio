import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import {
  cursorParts,
  encodeCursor,
  messagePosition,
  scopeFor,
} from './conversation-cursor.js';
import {
  messageColumns,
  readPosition,
} from './conversation-message.js';
import type { MessageRow } from './conversation-message.js';
import type { MessageSearch } from './conversation-search-input.js';

const pageSize = 50;
const contextRadius = 24;

export async function searchConversationMessages(client: PoolClient, actor: string, conversationId: string, input: MessageSearch) {
  const { q, author, from, until, cursor, attachmentKind } = input;
  const { rows: [normalized] } = await client.query<{ needle: string }>('SELECT lower($1::text) AS needle', [q]);
  const needle = normalized!.needle;
  const scope = scopeFor('message-search', conversationId, needle, author, from, until, ...(attachmentKind ? [attachmentKind] : []));
  const after = cursor === undefined ? null : messagePosition(cursorParts(cursor, scope, actor, 1)[0]);
  const files = `SELECT 1 FROM messaging.message_attachments link
    JOIN messaging.conversation_attachments a ON a.id = link.attachment_id
    WHERE (link.conversation_id, link.message_id) = (m.conversation_id, m.id)
      AND ($6::text IS NULL OR a.kind = $6)`;
  const filters = `m.conversation_id = $1
    AND ($2::text = '' OR strpos(lower(m.text), $2) > 0 OR EXISTS (${files} AND strpos(lower(a.name), $2) > 0))
    AND ($3::uuid IS NULL OR m.sender_id = $3)
    AND ($4::timestamptz IS NULL OR m.created_at >= $4)
    AND ($5::timestamptz IS NULL OR m.created_at < $5)
    AND ($6::text IS NULL OR CASE WHEN $6 = 'location' THEN m.location IS NOT NULL ELSE EXISTS (${files}) END)`;
  const values = [conversationId, needle, author ?? null, from ?? null, until ?? null, attachmentKind ?? null];
  const { rows: [total] } = await client.query<{ count: string }>(
    `SELECT count(*) FROM messaging.messages m WHERE ${filters}`,
    values,
  );
  const { rows } = await client.query<MessageRow>(
    `SELECT ${messageColumns} FROM messaging.messages m WHERE ${filters}
     AND ($7::bigint IS NULL OR m.position < $7) ORDER BY m.position DESC LIMIT $8`,
    [...values, after, pageSize + 1],
  );
  const page = rows.slice(0, pageSize);
  return {
    page,
    total_count: Number(total!.count),
    next_cursor: rows.length > pageSize ? encodeCursor(scope, actor, page.at(-1)!.position) : null,
  };
}

function adjacentMessages(client: PoolClient, conversationId: string, position: string, direction: 'older' | 'newer', limit: number) {
  const condition = direction === 'older' ? 'position < $2 ORDER BY position DESC' : 'position > $2 ORDER BY position ASC';
  return client.query<MessageRow>(
    `SELECT ${messageColumns} FROM messaging.messages m WHERE conversation_id = $1 AND ${condition} LIMIT $3`,
    [conversationId, position, limit],
  ).then(({ rows }) => rows);
}

export async function conversationMessageWindow(client: PoolClient, actor: string, conversationId: string, messageId: string, cursor?: string) {
  const scope = scopeFor('message-context', conversationId, messageId);
  const { rows: [anchor] } = await client.query<MessageRow>(
    `SELECT ${messageColumns} FROM messaging.messages m WHERE conversation_id = $1 AND id = $2`,
    [conversationId, messageId],
  );
  if (!anchor) {
    throw new BffProblem('NOT_FOUND');
  }
  let page: MessageRow[];
  let moreOlder: boolean;
  let moreNewer: boolean;
  if (cursor === undefined) {
    const older = await adjacentMessages(client, conversationId, anchor.position, 'older', contextRadius + 1);
    const newer = await adjacentMessages(client, conversationId, anchor.position, 'newer', contextRadius + 1);
    page = [...newer.slice(0, contextRadius).reverse(), anchor, ...older.slice(0, contextRadius)];
    moreOlder = older.length > contextRadius;
    moreNewer = newer.length > contextRadius;
  }
  else {
    const [direction, cursorPosition] = cursorParts(cursor, scope, actor, 2);
    if (direction !== 'older' && direction !== 'newer') {
      throw new BffProblem('INVALID_REQUEST');
    }
    const rows = await adjacentMessages(client, conversationId, messagePosition(cursorPosition), direction, pageSize + 1);
    page = rows.slice(0, pageSize);
    moreOlder = direction === 'older' ? rows.length > pageSize : page.length > 0;
    moreNewer = direction === 'newer' ? rows.length > pageSize : page.length > 0;
    if (direction === 'newer') {
      page.reverse();
    }
  }
  return {
    page,
    read_position: await readPosition(client, conversationId, actor),
    older_cursor: moreOlder && page.length ? encodeCursor(scope, actor, 'older', page.at(-1)!.position) : null,
    newer_cursor: moreNewer && page.length ? encodeCursor(scope, actor, 'newer', page[0]!.position) : null,
  };
}
