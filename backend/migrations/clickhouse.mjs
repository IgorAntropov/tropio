import { log } from 'node:console';
import {
  createHash,
  randomBytes,
} from 'node:crypto';
import {
  readdirSync,
  readFileSync,
} from 'node:fs';
import process from 'node:process';
import { URL } from 'node:url';
import pg from 'pg';
import { composeSql } from './compose-sql.mjs';
import { withDatabaseRoles } from './local-runtime.mjs';

function identifier(value) {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) {
    throw new Error('Invalid ClickHouse identifier');
  }
  return value;
}

export async function clickHouseSql(database, query) {
  const url = new URL(`http://127.0.0.1:${process.env.TROPIO_CLICKHOUSE_HTTP_PORT || 8123}`);
  url.searchParams.set('database', identifier(database));
  url.searchParams.set('wait_end_of_query', '1');
  const response = await globalThis.fetch(url, {
    method: 'POST',
    headers: {
      'X-ClickHouse-User': 'tropio',
      'X-ClickHouse-Key': process.env.TROPIO_CLICKHOUSE_PASSWORD,
    },
    body: query,
    signal: globalThis.AbortSignal.timeout(30000),
  });
  const result = await response.text();
  if (!response.ok) {
    throw new Error(`ClickHouse returned ${response.status}: ${result.slice(0, 600)}`);
  }
  return result.trim();
}

const directory = new URL('./clickhouse/', import.meta.url);

export async function applyClickHouseMigrations(database = 'tropio', migrations = directory) {
  const local = composeSql('COPY (SELECT current_database()) TO STDOUT;');
  await withDatabaseRoles(local, ['analytics'], true, async ({ TROPIO_ANALYTICS_TEST_DATABASE_URL: connectionString }) => {
    const client = new pg.Client({ connectionString });
    await client.connect();
    try {
      await client.query('SELECT pg_advisory_lock(1746837265, hashtext($1))', [`clickhouse:${database}`]);
      await clickHouseSql(database, `CREATE TABLE IF NOT EXISTS analytics_migrations
        (version UInt32, filename String, checksum FixedString(64))
        ENGINE = MergeTree ORDER BY version`);
      const applied = (await clickHouseSql(database, 'SELECT version, filename, checksum FROM analytics_migrations ORDER BY version FORMAT JSON')).trim();
      const history = JSON.parse(applied).data;
      const files = readdirSync(migrations).filter(name => name.endsWith('.sql')).sort();
      if (!files.length || history.length > files.length) {
        throw new Error('Unexpected ClickHouse migration history');
      }
      for (const [index, filename] of files.entries()) {
        const version = index + 1;
        if (!/^\d{4}_[a-z][a-z0-9_]*\.sql$/.test(filename) || !filename.startsWith(`${String(version).padStart(4, '0')}_`)) {
          throw new Error(`Invalid ClickHouse migration filename ${filename}`);
        }
        const sql = readFileSync(new URL(filename, migrations));
        const checksum = createHash('sha256').update(sql).digest('hex');
        const row = history[index];
        if (row) {
          if (row.version !== version || row.filename !== filename || row.checksum !== checksum) {
            throw new Error(`ClickHouse migration history differs at ${filename}`);
          }
          continue;
        }
        await clickHouseSql(database, sql.toString('utf8'));
        await clickHouseSql(database, `INSERT INTO analytics_migrations VALUES (${version}, '${filename}', '${checksum}')`);
      }
    }
    finally {
      await client.end();
    }
  });
}

export async function withClickHouseWriter(database, run) {
  const user = `analytics_writer_${randomBytes(12).toString('hex')}`;
  const password = randomBytes(32).toString('hex');
  const digest = createHash('sha256').update(password).digest('hex');
  await clickHouseSql(database, `CREATE USER ${user} IDENTIFIED WITH sha256_hash BY '${digest}'`);
  try {
    await clickHouseSql(database, `GRANT INSERT ON ${identifier(database)}.events_raw TO ${user}`);
    return await run({
      TROPIO_ANALYTICS_CLICKHOUSE_URL: `http://127.0.0.1:${process.env.TROPIO_CLICKHOUSE_HTTP_PORT || 8123}`,
      TROPIO_ANALYTICS_CLICKHOUSE_USER: user,
      TROPIO_ANALYTICS_CLICKHOUSE_PASSWORD: password,
      TROPIO_ANALYTICS_CLICKHOUSE_DATABASE: database,
    });
  }
  finally {
    await clickHouseSql(database, `DROP USER ${user}`);
  }
}

if (import.meta.main) {
  await applyClickHouseMigrations();
  log('Миграции ClickHouse применены.');
}
