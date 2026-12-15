import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { PoiActivityFact } from '../poi-activity-fact.js';
import { timestamp } from './feed-queries.js';
import type {
  PoiDiscussionScope,
  PoiPublicAuthors,
} from './poi-discussions.js';
import { SocialDatabase } from './profile-social.js';

export type PoiActivityDiscussionScope = PoiDiscussionScope & { recipientId: string; publicEpoch: string };

type VisibleCommentTarget = { poiId: string; positionRevisionId: string; commentId: string };
interface ActivityRow {
  factId: string;
  kind: 'poi_likes' | 'poi_comment';
  recipientId: string;
  poiId: string;
  publicEpoch: string;
  occurredAt: string;
  commentId: string | null;
  positionRevisionId: string;
  version: 1 | 2;
  actorKeys: string[] | null;
}

const pendingLimit = 100;
const pendingColumns = `fact.id AS "factId", fact.kind, fact.recipient_id AS "recipientId", fact.poi_id AS "poiId", fact.public_epoch AS "publicEpoch",
  ${timestamp('fact.occurred_at')} AS "occurredAt", fact.comment_id AS "commentId", fact.position_revision_id AS "positionRevisionId",
  fact.version, fact.actor_keys AS "actorKeys"`;
const visibleComment = `EXISTS (
  SELECT FROM social.poi_comments c WHERE c.id = fact.comment_id AND c.deleted_at IS NULL AND c.hidden_at IS NULL
)`;
const visibleLike = `EXISTS (
  SELECT FROM social.poi_likes l WHERE (l.poi_id, l.position_revision_id, l.user_id) = (fact.poi_id, fact.position_revision_id, fact.actor_id)
)`;

export async function lockPoiDiscussionLike(client: PoolClient, scope: PoiDiscussionScope, actorId: string, shared = false) {
  await client.query(shared
    ? 'SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))'
    : 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`social.poi_like:${scope.poiId}:${scope.positionRevisionId}:${actorId}`]);
}

export async function recordPoiDiscussionActivity(
  client: PoolClient, scope: PoiActivityDiscussionScope, actorId: string, commentId: string | null = null,
) {
  if (actorId === scope.recipientId) {
    return;
  }
  await client.query(
    `INSERT INTO social.poi_discussion_activity_facts (kind, recipient_id, poi_id, position_revision_id, public_epoch, actor_id, comment_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
    [commentId === null ? 'poi_likes' : 'poi_comment', scope.recipientId, scope.poiId, scope.positionRevisionId, scope.publicEpoch, actorId, commentId],
  );
}

export async function cancelPendingPoiLike(client: PoolClient, scope: PoiDiscussionScope, actorId: string) {
  await client.query(
    `DELETE FROM social.poi_discussion_activity_facts WHERE kind = 'poi_likes'
       AND (poi_id, position_revision_id, actor_id) = ($1,$2,$3)`,
    [scope.poiId, scope.positionRevisionId, actorId],
  );
}

@Injectable()
export class PoiDiscussionActivity {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  async pending(): Promise<PoiActivityFact[]> {
    return this.database.transaction(async (client) => {
      await client.query(
        `DELETE FROM social.poi_discussion_activity_facts WHERE id IN (
           SELECT fact.id FROM social.poi_discussion_activity_facts fact WHERE fact.kind = 'poi_comment' AND NOT ${visibleComment}
           ORDER BY fact.occurred_at, fact.id LIMIT $1
         )`, [pendingLimit],
      );
      const { rows } = await client.query<ActivityRow>(
        `(SELECT ${pendingColumns} FROM social.poi_discussion_activity_facts fact
          WHERE fact.kind = 'poi_comment' AND ${visibleComment}
          ORDER BY fact.occurred_at, fact.id LIMIT $1)
         UNION ALL
         (SELECT ${pendingColumns} FROM social.poi_discussion_activity_facts fact
          WHERE fact.kind = 'poi_likes' AND fact.occurred_at < date_trunc('day', statement_timestamp(), 'UTC')
          ORDER BY fact.occurred_at, fact.id LIMIT $1)`, [pendingLimit],
      );
      return rows.map(({ version, kind, actorKeys, commentId, positionRevisionId, ...fact }): PoiActivityFact => {
        if (version === 2) {
          return {
            ...fact,
            version,
            kind: 'poi_likes',
            actorKeys: actorKeys!,
            positionRevisionId,
          };
        }
        return commentId
          ? {
              ...fact,
              version,
              kind,
              commentId,
              positionRevisionId,
            }
          : { ...fact, version, kind };
      });
    });
  }

  async acknowledge(ids: readonly string[]) {
    if (ids.length) {
      await this.database.transaction(client => client.query(
        'DELETE FROM social.poi_discussion_activity_facts WHERE id = ANY($1::uuid[])', [ids],
      ));
    }
  }

  withActive<T>(ids: readonly string[], operation: (activeIds: ReadonlySet<string>) => Promise<T>): Promise<T> {
    if (!ids.length) {
      return operation(new Set());
    }
    return this.database.transaction(async (client) => {
      await client.query('SET LOCAL idle_in_transaction_session_timeout = \'10s\'');
      await client.query('SET LOCAL lock_timeout = \'2s\'');
      const { rows: likes } = await client.query<PoiDiscussionScope & { actorId: string }>(
        `SELECT poi_id AS "poiId", position_revision_id AS "positionRevisionId", actor_id AS "actorId"
         FROM social.poi_discussion_activity_facts WHERE id = ANY($1::uuid[]) AND kind = 'poi_likes'
         ORDER BY poi_id, position_revision_id, actor_id`, [ids],
      );
      for (const like of likes) {
        await lockPoiDiscussionLike(client, like, like.actorId, true);
      }
      await client.query(
        `SELECT c.id FROM social.poi_comments c JOIN social.poi_discussion_activity_facts fact ON fact.comment_id = c.id
         WHERE fact.id = ANY($1::uuid[]) ORDER BY c.id FOR SHARE OF c`, [ids],
      );
      const { rows } = await client.query<{ id: string }>(
        `SELECT fact.id FROM social.poi_discussion_activity_facts fact WHERE fact.id = ANY($1::uuid[]) AND
         ((fact.kind = 'poi_likes' AND ${visibleLike}) OR (fact.kind = 'poi_comment' AND ${visibleComment}))`, [ids],
      );
      return operation(new Set(rows.map(({ id }) => id)));
    });
  }

  async visibleComments(targets: readonly VisibleCommentTarget[], identities?: PoiPublicAuthors): Promise<Set<string>> {
    if (!targets.length) {
      return new Set();
    }
    const rows = await this.database.transaction(async client => (await client.query<{ id: string; author_id: string }>(
      `SELECT c.id, c.author_id
       FROM social.poi_comments c JOIN jsonb_to_recordset($1::jsonb) AS target("commentId" uuid, "poiId" uuid, "positionRevisionId" uuid)
         ON (c.id, c.poi_id, c.position_revision_id) = (target."commentId", target."poiId", target."positionRevisionId")
       WHERE c.deleted_at IS NULL AND c.hidden_at IS NULL`, [JSON.stringify(targets)],
    )).rows);
    const authors = identities && rows.length ? await identities([...new Set(rows.map(({ author_id }) => author_id))]) : undefined;
    return new Set(rows.filter(row => !authors || authors.has(row.author_id)).map(row => row.id));
  }
}
