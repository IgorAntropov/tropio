import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import type { PublicOrganizer } from '../identity/identity.service.js';
import { feedFingerprint } from './feed-content-input.js';
import { timestamp } from './feed-queries.js';
import {
  cancelPendingPoiLike,
  lockPoiDiscussionLike,
  recordPoiDiscussionActivity,
} from './poi-discussion-activity.js';
import type { PoiActivityDiscussionScope } from './poi-discussion-activity.js';
import { markPoiFavoriteReactionChanged } from './poi-favorite-social.js';
import { SocialDatabase } from './profile-social.js';

export type PoiDiscussionScope = { poiId: string; positionRevisionId: string };
export type PoiCommentPosition = { id: string; created_at: string };
export type PoiCommentRow = PoiCommentPosition & { author_id: string; text: string; edited_at: string | null };
export type PoiPublicAuthors = (ids: string[]) => Promise<Map<string, PublicOrganizer>>;

const columns = `id, author_id, text, ${timestamp('created_at')} AS created_at, ${timestamp('edited_at')} AS edited_at`;
const inDiscussion = '(poi_id, position_revision_id) = ($1, $2)';
const visible = 'deleted_at IS NULL AND hidden_at IS NULL';

function scopeValues(scope: PoiDiscussionScope) {
  return [scope.poiId, scope.positionRevisionId];
}

async function visibleAuthors(client: PoolClient, scope: PoiDiscussionScope, identities: PoiPublicAuthors) {
  const { rows } = await client.query<{ author_id: string }>(
    `SELECT DISTINCT author_id FROM social.poi_comments WHERE ${inDiscussion} AND ${visible}`,
    scopeValues(scope),
  );
  return identities(rows.map(row => row.author_id));
}

async function metrics(client: PoolClient, scope: PoiDiscussionScope, viewerId: string | null, authorIds: string[]) {
  const { rows: [result] } = await client.query<{ likes: number; comments: number; liked: boolean }>(
    `SELECT (SELECT count(*)::int FROM social.poi_likes WHERE ${inDiscussion}) AS likes,
            (SELECT count(*)::int FROM social.poi_comments WHERE ${inDiscussion} AND ${visible} AND author_id = ANY($4::uuid[])) AS comments,
            EXISTS (SELECT 1 FROM social.poi_likes WHERE ${inDiscussion} AND user_id = $3) AS liked`,
    [...scopeValues(scope), viewerId, authorIds],
  );
  return result!;
}

async function commentById(client: PoolClient, scope: PoiDiscussionScope, id: string) {
  const { rows: [row] } = await client.query<PoiCommentRow>(
    `SELECT ${columns} FROM social.poi_comments WHERE ${inDiscussion} AND id = $3 AND ${visible}`,
    [...scopeValues(scope), id],
  );
  if (!row) {
    throw new BffProblem('NOT_FOUND');
  }
  return row;
}

@Injectable()
export class PoiDiscussions {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  statistics(scope: PoiDiscussionScope, identities: PoiPublicAuthors) {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const authors = await visibleAuthors(client, scope, identities);
      const { likes, comments } = await metrics(client, scope, null, [...authors.keys()]);
      return { likes, comments };
    });
  }

  list(scope: PoiDiscussionScope, viewerId: string | null, after: PoiCommentPosition | null, limit: number, identities: PoiPublicAuthors) {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const authors = await visibleAuthors(client, scope, identities);
      const authorIds = [...authors.keys()];
      const { rows } = await client.query<PoiCommentRow>(
        `SELECT ${columns} FROM social.poi_comments WHERE ${inDiscussion} AND ${visible} AND author_id = ANY($3::uuid[])
         AND ($4::timestamptz IS NULL OR (created_at,id) < ($4,$5::uuid)) ORDER BY created_at DESC,id DESC LIMIT $6`,
        [...scopeValues(scope), authorIds, after?.created_at ?? null, after?.id ?? null, limit],
      );
      return { rows, authors, metrics: await metrics(client, scope, viewerId, authorIds) };
    });
  }

  comment(scope: PoiDiscussionScope, id: string) {
    return this.database.transaction(client => commentById(client, scope, id));
  }

  like(scope: PoiActivityDiscussionScope, actorId: string, liked: boolean, confirmSession: () => Promise<void>, identities: PoiPublicAuthors) {
    return this.database.transaction(async (client) => {
      const authors = await visibleAuthors(client, scope, identities);
      await lockPoiDiscussionLike(client, scope, actorId);
      await confirmSession();
      const { rowCount } = await client.query(liked
        ? 'INSERT INTO social.poi_likes (poi_id,position_revision_id,user_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING'
        : `DELETE FROM social.poi_likes WHERE ${inDiscussion} AND user_id = $3`,
      [...scopeValues(scope), actorId]);
      if (rowCount) {
        await (liked ? recordPoiDiscussionActivity(client, scope, actorId) : cancelPendingPoiLike(client, scope, actorId));
        if (actorId !== scope.recipientId) {
          await markPoiFavoriteReactionChanged(client, scope.recipientId);
        }
      }
      return metrics(client, scope, actorId, [...authors.keys()]);
    });
  }

  create(scope: PoiActivityDiscussionScope, actorId: string, key: string, text: string, confirmSession: () => Promise<void>) {
    return this.database.transaction(async (client) => {
      const fingerprint = feedFingerprint([...scopeValues(scope), text]);
      await confirmSession();
      const { rows: [inserted] } = await client.query<PoiCommentRow>(
        `INSERT INTO social.poi_comments (poi_id,position_revision_id,author_id,text,idempotency_key,request_fingerprint)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (author_id,idempotency_key) DO NOTHING RETURNING ${columns}`,
        [...scopeValues(scope), actorId, text, key, fingerprint],
      );
      if (inserted) {
        await recordPoiDiscussionActivity(client, scope, actorId, inserted.id);
        return inserted;
      }
      const { rows: [prior] } = await client.query<{ id: string; request_fingerprint: string }>(
        'SELECT id, request_fingerprint FROM social.poi_comments WHERE author_id = $1 AND idempotency_key = $2',
        [actorId, key],
      );
      if (prior?.request_fingerprint !== fingerprint) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      return commentById(client, scope, prior.id);
    });
  }

  update(scope: PoiDiscussionScope, actorId: string, id: string, text: string, confirmSession: () => Promise<void>) {
    return this.database.transaction(async (client) => {
      await confirmSession();
      const { rows: [updated] } = await client.query<PoiCommentRow>(
        `UPDATE social.poi_comments SET text = $5, edited_at = CASE WHEN text <> $5 THEN clock_timestamp() ELSE edited_at END
         WHERE ${inDiscussion} AND id = $3 AND author_id = $4 AND ${visible} RETURNING ${columns}`,
        [...scopeValues(scope), id, actorId, text],
      );
      if (!updated) {
        throw new BffProblem('NOT_FOUND');
      }
      return updated;
    });
  }

  remove(scope: PoiDiscussionScope, actorId: string, id: string, confirmSession: () => Promise<void>) {
    return this.database.transaction(async (client) => {
      await confirmSession();
      const { rowCount } = await client.query(
        `UPDATE social.poi_comments SET deleted_at = clock_timestamp()
         WHERE ${inDiscussion} AND id = $3 AND author_id = $4 AND deleted_at IS NULL`,
        [...scopeValues(scope), id, actorId],
      );
      if (!rowCount) {
        throw new BffProblem('NOT_FOUND');
      }
    });
  }
}
