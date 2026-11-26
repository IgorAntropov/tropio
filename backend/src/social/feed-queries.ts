import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';

export type FeedAudience = 'friends' | 'world';
export type FeedEntry = { kind: 'trip' | 'post' | 'progress'; id: string };
export type FeedPosition = { id: string; published_at: string };

export function timestamp(column: string) {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export function friendsWith(author: string, viewer: string, lock = false) {
  return `EXISTS (
    SELECT FROM social.friendships f
    WHERE (f.first_user_id, f.second_user_id) = (least(${author}, ${viewer}::uuid), greatest(${author}, ${viewer}::uuid))
      AND f.ended_at IS NULL
      ${lock ? 'FOR SHARE' : ''}
  )`;
}

export function canRead(alias: string, viewer: string, lock = false) {
  return `(${alias}.author_id = ${viewer} OR ${alias}.audience = 'world' OR ${friendsWith(`${alias}.author_id`, viewer, lock)})`;
}

export function listAudience(alias: string, selected: string) {
  return `CASE ${selected}::text
    WHEN 'world' THEN ${alias}.audience = 'world'
    WHEN 'friends' THEN ${alias}.author_id = $1 OR ${friendsWith(`${alias}.author_id`, '$1')}
    ELSE ${canRead(alias, '$1')}
  END`;
}

export async function readablePost(client: PoolClient, id: string, viewerId: string, lock = false) {
  const { rows: [post] } = await client.query<{ author_id: string }>(
    `SELECT p.author_id FROM social.feed_posts p WHERE p.id = $1
      AND p.deleted_at IS NULL AND p.hidden_at IS NULL AND ${canRead('p', '$2', lock)}
      ${lock ? 'FOR SHARE' : ''}`,
    [id, viewerId],
  );
  if (!post) {
    throw new BffProblem('NOT_FOUND');
  }
  return post;
}
