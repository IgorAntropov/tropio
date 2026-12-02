import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { requireConversationMessage } from './conversation-message.js';

type ReactionItem = { emoji: string; count: number };
type ReactionRow = { message_id: string; emoji: string | null; count: number | null; own: boolean | null };
export type MessageReactions = { message_id: string; own_emoji: string | null; items: ReactionItem[] };

export async function messageReactions(client: PoolClient, conversationId: string, ids: string[], actor: string) {
  const { rows } = await client.query<ReactionRow>(
    `SELECT m.id AS message_id, reaction.emoji, reaction.count, reaction.own
     FROM unnest($2::uuid[]) WITH ORDINALITY AS target(id, ordinal)
     JOIN messaging.messages m ON (m.conversation_id, m.id) = ($1, target.id)
     LEFT JOIN LATERAL (
       SELECT emoji, count(*)::integer AS count, bool_or(user_id = $3) AS own
       FROM messaging.message_reactions
       WHERE (conversation_id, message_id) = (m.conversation_id, m.id)
       GROUP BY emoji
     ) reaction ON true
     ORDER BY target.ordinal, reaction.count DESC NULLS LAST, reaction.emoji COLLATE "C"`,
    [conversationId, ids, actor],
  );
  const grouped = new Map<string, MessageReactions>();
  for (const { message_id, emoji, count, own } of rows) {
    let item = grouped.get(message_id);
    if (!item) {
      item = { message_id, own_emoji: null, items: [] };
      grouped.set(message_id, item);
    }
    if (emoji !== null && count !== null) {
      item.items.push({ emoji, count });
      if (own) {
        item.own_emoji = emoji;
      }
    }
  }
  if (grouped.size !== ids.length) {
    throw new BffProblem('NOT_FOUND');
  }
  return [...grouped.values()];
}

export async function changeMessageReaction(client: PoolClient, conversationId: string, messageId: string, actor: string, emoji: string | null) {
  const params = [conversationId, messageId, actor];
  const { rowCount } = emoji === null
    ? await client.query(
        'DELETE FROM messaging.message_reactions WHERE (conversation_id, message_id, user_id) = ($1, $2, $3)',
        params,
      )
    : await client.query(
        `INSERT INTO messaging.message_reactions AS current (conversation_id, message_id, user_id, emoji)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (message_id, user_id) DO UPDATE SET emoji = excluded.emoji
       WHERE current.emoji IS DISTINCT FROM excluded.emoji`,
        [...params, emoji],
      );
  return Boolean(rowCount);
}

export async function reactionUsers(client: PoolClient, conversationId: string, messageId: string, after: string | null, emoji: string | null, limit: number) {
  await requireConversationMessage(client, conversationId, messageId);
  const { rows } = await client.query<{ user_id: string; emoji: string }>(
    `SELECT user_id, emoji FROM messaging.message_reactions
     WHERE (conversation_id, message_id) = ($1, $2)
       AND ($3::uuid IS NULL OR user_id > $3)
       AND ($4::text IS NULL OR emoji = $4)
     ORDER BY user_id LIMIT $5`,
    [conversationId, messageId, after, emoji, limit],
  );
  return rows;
}
