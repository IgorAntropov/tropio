import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { GeoDatabase } from '../geo-database.js';
import {
  advanceHead,
  getPoiRow,
  isPublicPoi,
} from './poi-data.js';
import {
  globalPoiRevisionSql,
  poiAuthorAvailableSql,
} from './poi-duplicate-policy.js';
import { revokePoiPublication } from './poi-publication-moderation.js';
import { nextRevision } from './poi.service.js';

type PublicRevision = { poi_id: string; public_revision_id: string };
type WithdrawalOutcome = 'committed' | 'stale';

const withdrawalBatchSize = 25;

function serializePreview(preview: readonly PublicRevision[]): string {
  return JSON.stringify(preview.map(({ poi_id, public_revision_id }) => ({ poi_id, public_revision_id })));
}

async function publishedRevisions(client: PoolClient, authorId: string): Promise<PublicRevision[]> {
  const { rows } = await client.query<PublicRevision>(
    `SELECT p.id AS poi_id, r.id AS public_revision_id
     FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
     WHERE p.author_user_id = $1 AND ${globalPoiRevisionSql('r')} AND ${poiAuthorAvailableSql('p')}
     ORDER BY p.id`,
    [authorId],
  );
  return rows;
}

async function withdrawPlace(client: PoolClient, poiId: string, expectedRevision: string | undefined, wasGlobal: boolean) {
  if (expectedRevision || wasGlobal) {
    const head = await getPoiRow(client, poiId);
    if (!head || (expectedRevision && (expectedRevision !== head.poi_revision_id || !isPublicPoi(head)))) {
      throw new BffProblem('POI_REVISION_CONFLICT');
    }
    if (expectedRevision) {
      await revokePoiPublication(client, head, false);
    }
    else if (!head.deleted && head.moderation_status === 'pending') {
      await advanceHead(client, nextRevision(head, { visibility: 'private' }));
    }
  }
  await client.query(
    `UPDATE geo.poi_publications
     SET state = 'draft', revision_id = gen_random_uuid(), reason = NULL, duplicate_reason = NULL, updated_at = clock_timestamp()
     WHERE poi_id = $1 AND (state = 'pending' OR ($2::boolean AND state = 'published'))`,
    [poiId, expectedRevision !== undefined],
  );
  await client.query(
    `UPDATE geo.poi_report_cases SET state = 'under_review', revision_id = gen_random_uuid(), updated_at = clock_timestamp()
     WHERE poi_id = $1 AND state = 'correction_requested' AND closed_at IS NULL`, [poiId],
  );
}

@Injectable()
export class PoiAuthorWithdrawals {
  constructor(@Inject(GeoDatabase) private readonly database: GeoDatabase) {}

  preview(authorId: string): Promise<PublicRevision[]> {
    return this.database.transaction(client => publishedRevisions(client, authorId));
  }

  withdrawAuthorPublications(
    operationId: string, authorId: string, expectedPreview: readonly PublicRevision[],
  ): Promise<WithdrawalOutcome> {
    const expected = serializePreview(expectedPreview);
    return this.database.poiAuthorVisibilityTransaction('exclusive', async (client) => {
      const { rows: [receipt] } = await client.query<{ matches: boolean; outcome: WithdrawalOutcome }>(
        `SELECT author_user_id = $2::uuid AND expected_preview = $3::jsonb AS matches, outcome
         FROM geo.poi_author_withdrawal_receipts WHERE operation_id = $1`,
        [operationId, authorId, expected],
      );
      if (receipt) {
        if (!receipt.matches) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        return receipt.outcome;
      }
      const { rowCount: existing } = await client.query(
        'SELECT 1 FROM geo.poi_author_withdrawals WHERE operation_id = $1 OR author_user_id = $2',
        [operationId, authorId],
      );
      if (existing) {
        throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
      }
      const current = await publishedRevisions(client, authorId);
      const outcome = serializePreview(current) === expected ? 'committed' : 'stale';
      if (outcome === 'committed') {
        await client.query(
          'INSERT INTO geo.poi_author_withdrawals (operation_id, author_user_id) VALUES ($1, $2)',
          [operationId, authorId],
        );
        const { rowCount: updated } = await client.query(
          'UPDATE geo.poi_author_withdrawal_generation SET generation = generation + 1 WHERE singleton',
        );
        if (!updated) {
          throw new BffProblem('DEPENDENCY_UNAVAILABLE');
        }
      }
      await client.query(
        `INSERT INTO geo.poi_author_withdrawal_receipts (operation_id, author_user_id, expected_preview, outcome)
         VALUES ($1, $2, $3::jsonb, $4)`,
        [operationId, authorId, expected, outcome],
      );
      if (outcome === 'committed') {
        await client.query('INSERT INTO geo.poi_author_withdrawal_jobs (operation_id) VALUES ($1)', [operationId]);
      }
      return outcome;
    });
  }

  async finishAfterAccountDeletion(operationId: string, authorId: string): Promise<void> {
    const expected = await this.database.transaction(async (client) => {
      const { rows: [receipt] } = await client.query<{ expected_preview: PublicRevision[] }>(
        `SELECT r.expected_preview FROM geo.poi_author_withdrawal_receipts r
         JOIN geo.poi_author_withdrawals w USING (operation_id, author_user_id)
         WHERE r.operation_id = $1 AND r.author_user_id = $2 AND r.outcome = 'committed'`,
        [operationId, authorId],
      );
      if (!receipt) {
        throw new BffProblem('NOT_FOUND');
      }
      return new Map(receipt.expected_preview.map(({ poi_id, public_revision_id }) => [poi_id, public_revision_id]));
    });
    let completed = false;
    while (!completed) {
      completed = await this.database.transaction(async (client) => {
        const { rows: [job] } = await client.query<{ after_poi_id: string | null; completed_at: Date | null }>(
          'SELECT after_poi_id, completed_at FROM geo.poi_author_withdrawal_jobs WHERE operation_id = $1 FOR UPDATE',
          [operationId],
        );
        if (!job) {
          throw new BffProblem('DEPENDENCY_UNAVAILABLE');
        }
        if (job.completed_at) {
          return true;
        }
        const { rows: places } = await client.query<{ id: string; is_global: boolean }>(
          `SELECT p.id, r.visibility = 'global' AS is_global
           FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
           WHERE p.author_user_id = $1 AND ($2::uuid IS NULL OR p.id > $2)
           ORDER BY p.id LIMIT $3 FOR UPDATE OF p`,
          [authorId, job.after_poi_id, withdrawalBatchSize],
        );
        for (const { id, is_global } of places) {
          await withdrawPlace(client, id, expected.get(id), is_global);
        }
        const last = places.at(-1);
        const finished = places.length < withdrawalBatchSize;
        await client.query(
          `UPDATE geo.poi_author_withdrawal_jobs SET after_poi_id = $2,
           completed_at = CASE WHEN $3 THEN clock_timestamp() END WHERE operation_id = $1`,
          [operationId, last?.id ?? job.after_poi_id, finished],
        );
        return finished;
      });
    }
  }
}
