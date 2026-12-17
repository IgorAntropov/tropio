import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { GeoDatabase } from '../geo-database.js';
import {
  globalPoiRevisionSql,
  poiAuthorAvailableSql,
} from './poi-duplicate-policy.js';

type PublicRevision = { poi_id: string; public_revision_id: string };
type WithdrawalOutcome = 'committed' | 'stale';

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
      return outcome;
    });
  }
}
