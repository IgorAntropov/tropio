import type { OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';

type RuntimeRole = 'tropio_identity_runtime' | 'tropio_travel_runtime' | 'tropio_geo_runtime' | 'tropio_social_runtime' | 'tropio_notification_runtime'
  | 'tropio_messaging_runtime' | 'tropio_commerce_runtime';

export class ServiceDatabase implements OnModuleDestroy {
  private readonly pool?: pg.Pool;
  private readonly commitCallbacks = new WeakMap<PoolClient, Array<() => void>>();

  constructor(databaseUrl: string | undefined, private readonly role: RuntimeRole) {
    if (databaseUrl) {
      this.pool = new pg.Pool({
        connectionString: databaseUrl,
        connectionTimeoutMillis: 2000,
        statement_timeout: 5000,
        idle_in_transaction_session_timeout: 5000,
        max: 10,
      });
      this.pool.on('error', () => {});
    }
  }

  afterCommit(client: PoolClient, callback: () => void): void {
    const callbacks = this.commitCallbacks.get(client);
    if (!callbacks) {
      throw new Error('No active transaction for commit callback');
    }
    callbacks.push(callback);
  }

  async transaction<T>(execute: (client: PoolClient) => Promise<T>): Promise<T> {
    if (!this.pool) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    const client = await this.pool.connect();
    let discardClient = false;
    const disconnected = () => {
      discardClient = true;
    };
    client.on('error', disconnected);

    const callbacks: Array<() => void> = [];
    this.commitCallbacks.set(client, callbacks);
    let result: T;
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL ROLE ${this.role}`);
      await client.query('SET LOCAL search_path TO pg_catalog');
      result = await execute(client);
      const commit = await client.query('COMMIT');
      if (commit.command !== 'COMMIT') {
        return result;
      }
    }
    catch (error) {
      try {
        await client.query('ROLLBACK');
      }
      catch {
        discardClient = true;
      }
      throw error;
    }
    finally {
      this.commitCallbacks.delete(client);
      client.off('error', disconnected);
      client.release(discardClient);
    }

    for (const callback of callbacks) {
      try {
        callback();
      }
      catch {
        continue;
      }
    }
    return result;
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }
}
