import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../../http/bff-problem.js';
import { GeoDatabase } from '../geo-database.js';

@Injectable()
export class PoiAuthorWithdrawals {
  constructor(@Inject(GeoDatabase) private readonly database: GeoDatabase) {}

  activate(operationId: string, authorId: string): Promise<void> {
    return this.database.poiAuthorVisibilityTransaction('exclusive', async (client) => {
      const { rowCount } = await client.query(
        'INSERT INTO geo.poi_author_withdrawals (operation_id, author_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [operationId, authorId],
      );
      if (!rowCount) {
        const { rows: [existing] } = await client.query<{ matches: boolean }>(
          'SELECT author_user_id = $2::uuid AS matches FROM geo.poi_author_withdrawals WHERE operation_id = $1',
          [operationId, authorId],
        );
        if (!existing?.matches) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        return;
      }
      const { rowCount: updated } = await client.query(
        'UPDATE geo.poi_author_withdrawal_generation SET generation = generation + 1 WHERE singleton',
      );
      if (!updated) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
    });
  }
}
