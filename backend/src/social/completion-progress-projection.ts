import process from 'node:process';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { parseIntoClientConfig } from 'pg-connection-string';
import { SOCIAL_DATABASE_URL } from './profile-social.js';

export interface CompletionProgress {
  travel: number;
  organizing: number;
}

const connectTimeoutMs = 50;
const statementTimeoutMs = 75;
const queryTimeoutMs = 100;

function connectionForProjection(databaseUrl: string) {
  const config = parseIntoClientConfig(databaseUrl);
  const options = config.options ?? process.env.PGOPTIONS ?? '';
  const settings = `-c role=tropio_social_runtime -c search_path=pg_catalog -c default_transaction_read_only=on -c statement_timeout=${statementTimeoutMs}`;
  return {
    ...config,
    connectionString: undefined,
    options: `${options} ${settings}`.trim(),
    statement_timeout: statementTimeoutMs,
    query_timeout: queryTimeoutMs,
    application_name: 'tropio-completion-progress-shadow',
    connectionTimeoutMillis: connectTimeoutMs,
    max: 1,
  };
}

@Injectable()
export class CompletionProgressProjection implements OnModuleDestroy {
  private pool?: pg.Pool;

  constructor(@Inject(SOCIAL_DATABASE_URL) private readonly databaseUrl: string | undefined) {}

  private connect() {
    if (!this.pool) {
      if (!this.databaseUrl) {
        throw new Error('Social completion projection unavailable');
      }
      this.pool = new pg.Pool(connectionForProjection(this.databaseUrl));
      this.pool.on('error', () => {});
    }
    return this.pool;
  }

  async read(userId: string): Promise<CompletionProgress | undefined> {
    const { rows } = await this.connect().query<CompletionProgress>(
      `SELECT travel_count AS travel, organizing_count AS organizing
       FROM social.trip_completion_progress WHERE user_id = $1`, [userId],
    );
    return rows[0];
  }

  async onModuleDestroy() {
    await this.pool?.end();
  }
}
