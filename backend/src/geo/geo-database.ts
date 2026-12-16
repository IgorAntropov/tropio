import process from 'node:process';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { ServiceDatabase } from '../database/service-database.js';
import type { PoolClient } from 'pg';
import { GEO_OPTIONS } from './geo.config.js';
import type { GeoOptions } from './geo.config.js';
import { BffProblem } from '../http/bff-problem.js';

@Injectable()
export class GeoDatabase extends ServiceDatabase {
  constructor(@Inject(GEO_OPTIONS) options: GeoOptions) {
    super(options.databaseUrl ?? process.env.TROPIO_GEO_DATABASE_URL, 'tropio_geo_runtime');
  }

  poiAuthorVisibilityTransaction<T>(mode: 'shared' | 'exclusive', run: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.transaction(async (client) => {
      const lock = mode === 'shared' ? 'pg_advisory_xact_lock_shared' : 'pg_advisory_xact_lock';
      await client.query(`SELECT ${lock}(hashtextextended('geo.poi.author.withdrawal', 0))`);
      return run(client);
    });
  }

  private poiAuthorWithdrawalGeneration(): Promise<string> {
    return this.transaction(async (client) => {
      const { rows: [current] } = await client.query<{ generation: string }>(
        'SELECT generation FROM geo.poi_author_withdrawal_generation WHERE singleton',
      );
      if (!current) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return current.generation;
    });
  }

  async withStablePoiAuthorVisibility<T>(read: () => Promise<T>): Promise<T> {
    let generation = await this.poiAuthorWithdrawalGeneration();
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await read();
      const current = await this.poiAuthorWithdrawalGeneration();
      if (current === generation) {
        return result;
      }
      generation = current;
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
}
