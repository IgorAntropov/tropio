import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import pg from 'pg';
import { composeSql } from './compose-sql.mjs';

function postgresEndpoint() {
  const result = spawnSync('docker', ['compose', 'port', 'postgres', '5432'], {
    cwd: new URL('../../', import.meta.url),
    encoding: 'utf8',
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error('Запусти PostgreSQL командой docker compose up -d --wait postgres');
  }

  return new URL(`postgresql://${result.stdout.trim()}`);
}

export function localEventConfiguration(database, env = process.env) {
  const port = Number(env.TROPIO_POSTGRES_PORT || 5432);
  const broker = '127.0.0.1:' + (env.TROPIO_KAFKA_PORT || 9094);
  const owners = ['travel', 'geo', 'analytics'];
  if (env.TROPIO_SOCIAL_COMPLETION_CONSUMER_ENABLED === 'true') {
    owners.push('social');
  }
  return (!env.TROPIO_KAFKA_BROKERS || env.TROPIO_KAFKA_BROKERS === broker)
    && owners.every((owner) => {
      const configured = env[`TROPIO_${owner.toUpperCase()}_DATABASE_URL`];
      if (!configured) {
        return true;
      }
      const client = new pg.Client({ connectionString: configured });
      return ['localhost', '127.0.0.1', '::1'].includes(client.host) && client.port === port && client.database === database;
    });
}

async function withLocalRuntime(database, service, run) {
  const url = postgresEndpoint();
  const login = `tropio_${service}_${randomBytes(12).toString('hex')}`;
  const password = randomBytes(32).toString('hex');
  composeSql(`
CREATE ROLE ${login} LOGIN PASSWORD '${password}';
GRANT tropio_${service}_runtime TO ${login};
`, { transaction: true });

  url.username = login;
  url.password = password;
  url.pathname = `/${database}`;
  try {
    return await run(url.href);
  }
  finally {
    composeSql(`DROP ROLE ${login};`);
  }
}

export function withDatabaseRoles(database, entries, test, run, env = {}) {
  const [service, ...remaining] = entries;
  if (!service) {
    return run(env);
  }
  const key = `TROPIO_${service.toUpperCase()}_${test ? 'TEST_' : ''}DATABASE_URL`;
  const next = url => withDatabaseRoles(database, remaining, test, run, { ...env, [key]: url });
  const configuredUrl = test ? undefined : process.env[key];
  return configuredUrl ? next(configuredUrl) : withLocalRuntime(database, service, next);
}
