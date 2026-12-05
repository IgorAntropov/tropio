import { execFileSync } from 'node:child_process';
import {
  createHash,
  randomBytes,
} from 'node:crypto';
import {
  chmod,
  link,
  lstat,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import { clickHouseSql } from '../../backend/migrations/clickhouse.mjs';
import { composeSql } from '../../backend/migrations/compose-sql.mjs';

const database = 'tropio';
const writer = 'trulala_analytics_writer';
const shared = '/srv/trulala/shared';
const existingOwners = ['identity', 'travel', 'geo', 'social', 'analytics'];
const addedOwners = ['notification', 'messaging', 'commerce'];
const owners = [...existingOwners, ...addedOwners];
const credentialsName = 'database-credentials.json';
const environmentNames = ['backend.env', 'events.env', 'nuxt.env'];

function requiredEnvironment(env, key) {
  const value = env[key];
  if (typeof value !== 'string' || !value || /[\0\r\n]/u.test(value)) {
    throw new Error('Missing or invalid ' + key);
  }
  return value;
}

function port(env, key, fallback) {
  const value = env[key] || fallback;
  if (!/^\d+$/u.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error('Invalid port in ' + key);
  }
  return value;
}

function copyEnvironment(env, prefix, names) {
  return Object.fromEntries(names.flatMap((name) => {
    const key = prefix + name;
    return env[key] ? [[key, requiredEnvironment(env, key)]] : [];
  }));
}

function providerUrl(env, key, plainEndpoint = false) {
  const value = requiredEnvironment(env, key);
  const url = URL.parse(value);
  if (!url || !['https:', 'http:'].includes(url.protocol)
    || (plainEndpoint && (url.username || url.password || url.search || url.hash))) {
    throw new Error('Invalid URL in ' + key);
  }
  return value;
}

function aiRuntimeEnvironment(env) {
  if (env.TROPIO_AI_PREVIEW_ENABLED !== '1') {
    return {};
  }
  const photonUrl = providerUrl(env, 'TROPIO_AI_PHOTON_URL');
  const provider = env.TROPIO_AI_PROVIDER || 'groq';
  if (provider !== 'groq' && provider !== 'zai') {
    throw new Error('Invalid TROPIO_AI_PROVIDER');
  }
  const keyName = provider === 'zai' ? 'ZAI_API_KEY' : 'GROQ_API_KEY';
  const modelKey = requiredEnvironment(env, keyName);
  if (!modelKey.trim()) {
    throw new Error('Missing or invalid ' + keyName);
  }
  const signingKey = requiredEnvironment(env, 'TROPIO_AI_PREVIEW_SIGNING_KEY');
  if (!/^[A-Za-z0-9_-]{43}$/u.test(signingKey)) {
    throw new Error('Invalid TROPIO_AI_PREVIEW_SIGNING_KEY');
  }
  const externalRouters = ['TROPIO_AI_VALHALLA_URL', 'TROPIO_VALHALLA_LIVE_URL'].filter(key => env[key]?.trim());
  for (const key of externalRouters) {
    providerUrl(env, key, true);
  }
  if (!externalRouters.length) {
    if (!env.TROPIO_VALHALLA_URL?.trim() || !env.TROPIO_VALHALLA_GRAPH_VERSION?.trim()) {
      throw new Error('Missing Valhalla configuration for AI preview');
    }
    providerUrl(env, 'TROPIO_VALHALLA_URL');
  }
  return {
    TROPIO_AI_PREVIEW_ENABLED: '1',
    TROPIO_AI_PHOTON_URL: photonUrl,
    TROPIO_AI_PREVIEW_SIGNING_KEY: signingKey,
    [keyName]: modelKey,
    ...copyEnvironment(env, 'TROPIO_AI_', ['PROVIDER']),
    ...copyEnvironment(env, 'TROPIO_AI_', ['VALHALLA_URL']),
  };
}

function runtimeConfig(env, directory) {
  return {
    proxySecret: requiredEnvironment(env, 'TROPIO_BFF_PROXY_SECRET'),
    postgresPort: port(env, 'TROPIO_POSTGRES_PORT', '5432'),
    clickhousePort: port(env, 'TROPIO_CLICKHOUSE_HTTP_PORT', '8123'),
    kafkaPort: port(env, 'TROPIO_KAFKA_PORT', '9094'),
    kafkaDirectory: env.TROPIO_KAFKA_TLS_DIR ? requiredEnvironment(env, 'TROPIO_KAFKA_TLS_DIR') : join(directory, 'kafka'),
    appEnvironment: {
      TROPIO_S3_ACCESS_KEY_ID: requiredEnvironment(env, 'TROPIO_S3_ACCESS_KEY_ID'),
      TROPIO_S3_SECRET_ACCESS_KEY: requiredEnvironment(env, 'TROPIO_S3_SECRET_ACCESS_KEY'),
      ...copyEnvironment(env, 'TROPIO_S3_', ['URL', 'PORT', 'BUCKET', 'REGION']),
      ...copyEnvironment(env, 'TROPIO_MAILOPOST_', ['API_TOKEN', 'FROM_EMAIL']),
      ...copyEnvironment(env, 'TROPIO_WEB_PUSH_', ['PUBLIC_KEY', 'PRIVATE_KEY', 'SUBJECT']),
      ...copyEnvironment(env, 'TROPIO_REGISTRATION_', ['TERMS_URL', 'PRIVACY_URL']),
      ...copyEnvironment(env, 'TROPIO_OAUTH_', ['ENABLED_PROVIDERS', 'TERMS_URL', 'PRIVACY_URL', 'YANDEX_CLIENT_ID', 'YANDEX_CLIENT_SECRET', 'VK_CLIENT_ID']),
      ...copyEnvironment(env, 'TROPIO_', ['DEM_MANIFEST', 'TERMS_VERSION', 'VALHALLA_URL', 'VALHALLA_LIVE_URL', 'VALHALLA_GRAPH_VERSION', 'VALHALLA_COVERAGE', 'VALHALLA_SNAP_LIMIT_M']),
      ...aiRuntimeEnvironment(env),
    },
  };
}

async function writePrivateFile(directory, name, value, replace) {
  const staging = await mkdtemp(join(directory, '.runtime-'));
  const temporary = join(staging, name);
  try {
    await writeFile(temporary, value, { mode: 0o600, flag: 'wx', flush: true });
    await (replace ? rename : link)(temporary, join(directory, name));
  }
  finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function readCredentials(path) {
  const status = await lstat(path);
  if (!status.isFile() || (status.mode & 0o077) !== 0) {
    throw new Error('Database credentials must be a private regular file');
  }
  const credentials = JSON.parse(await readFile(path, 'utf8'));
  const requiredOwners = [...existingOwners, ...addedOwners.filter(name => Object.hasOwn(credentials ?? {}, name))];
  if (![...requiredOwners, 'clickhouse'].every(name => typeof credentials?.[name] === 'string' && /^[0-9a-f]{64}$/u.test(credentials[name]))) {
    throw new Error('Invalid saved database credentials');
  }
  return credentials;
}

async function credentialsFor(directory) {
  const path = join(directory, credentialsName);
  const existing = await readCredentials(path).catch((error) => {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  });
  if (existing) {
    const missing = addedOwners.filter(name => !Object.hasOwn(existing, name));
    if (!missing.length) {
      return existing;
    }
    const updated = { ...existing, ...Object.fromEntries(missing.map(name => [name, randomBytes(32).toString('hex')])) };
    await writePrivateFile(directory, credentialsName, JSON.stringify(updated) + '\n', true);
    return updated;
  }
  for (const name of environmentNames) {
    try {
      await lstat(join(directory, name));
      throw new Error('Restore database credentials before provisioning an existing runtime');
    }
    catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
  }
  const generated = Object.fromEntries([...owners, 'clickhouse'].map(name => [name, randomBytes(32).toString('hex')]));
  try {
    await writePrivateFile(directory, credentialsName, JSON.stringify(generated) + '\n', false);
  }
  catch (error) {
    if (error.code !== 'EEXIST') {
      throw error;
    }
  }
  return readCredentials(path);
}

function postgresRole(owner) {
  return 'trulala_' + owner;
}

function postgresProvisioning(credentials) {
  const ownership = owners.map((owner) => {
    const user = postgresRole(owner);
    const privilege = 'tropio_' + owner + '_runtime';
    return [
      'IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = \'' + user + '\') THEN',
      '  CREATE ROLE ' + user + ';',
      'END IF;',
      'ALTER ROLE ' + user + ' LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS VALID UNTIL \'infinity\' PASSWORD \'' + credentials[owner] + '\';',
      'GRANT ' + privilege + ' TO ' + user + ';',
    ].join('\n');
  });
  return [
    'SELECT pg_advisory_xact_lock(1746837265, 2);',
    'DO $runtime$',
    'BEGIN',
    ...ownership,
    'END;',
    '$runtime$;',
  ].join('\n');
}

function databaseEnvironment(owner, credentials, config) {
  const uri = new URL('postgresql://127.0.0.1:' + config.postgresPort + '/' + database);
  uri.username = postgresRole(owner);
  uri.password = credentials[owner];
  return ['TROPIO_' + owner.toUpperCase() + '_DATABASE_URL', uri.href];
}

function environmentText(values) {
  return Object.entries(values).map(([key, value]) => key + '="' + value.replace(/["\\$`]/gu, match => '\\' + match) + '"\n').join('');
}

async function protectKafkaCredentials(directory) {
  const paths = ['travel', 'geo', 'analytics'].flatMap(name => [join(directory, name + '.key'), join(directory, name + '.crt')]);
  if (!(await lstat(directory)).isDirectory() || !(await Promise.all(paths.map(path => lstat(path)))).every(entry => entry.isFile())) {
    throw new Error('Expected Kafka client credential files');
  }
  execFileSync('chgrp', ['--', 'trulala', directory, ...paths]);
  await Promise.all([chmod(directory, 0o750), ...paths.map(path => chmod(path, 0o640))]);
}

export function validateRuntimeEnvironment(env = process.env) {
  runtimeConfig(env, shared);
}

export async function prepareRuntime({
  directory = shared,
  env = process.env,
  postgres = composeSql,
  clickhouse = clickHouseSql,
  configureKafka = protectKafkaCredentials,
} = {}) {
  const config = runtimeConfig(env, directory);
  const credentials = await credentialsFor(directory);
  try {
    await postgres(postgresProvisioning(credentials), { transaction: true });
  }
  catch {
    throw new Error('Could not provision PostgreSQL domain logins');
  }

  const clickhouseHash = createHash('sha256').update(credentials.clickhouse).digest('hex');
  const authentication = ' IDENTIFIED WITH sha256_hash BY \'' + clickhouseHash + '\'';
  try {
    await clickhouse(database, 'CREATE USER IF NOT EXISTS ' + writer + authentication);
    await clickhouse(database, 'ALTER USER ' + writer + authentication);
    await clickhouse(database, 'GRANT INSERT ON ' + database + '.events_raw TO ' + writer);
  }
  catch {
    throw new Error('Could not provision ClickHouse analytics login');
  }

  await configureKafka(config.kafkaDirectory);
  const connection = owner => databaseEnvironment(owner, credentials, config);
  const backend = {
    ...Object.fromEntries(owners.filter(owner => owner !== 'analytics').map(connection)),
    ...config.appEnvironment,
    TROPIO_BFF_PROXY_SECRET: config.proxySecret,
  };
  const events = {
    ...Object.fromEntries(['travel', 'geo', 'analytics'].map(connection)),
    TROPIO_ANALYTICS_CLICKHOUSE_DATABASE: database,
    TROPIO_ANALYTICS_CLICKHOUSE_PASSWORD: credentials.clickhouse,
    TROPIO_ANALYTICS_CLICKHOUSE_URL: 'http://127.0.0.1:' + config.clickhousePort,
    TROPIO_ANALYTICS_CLICKHOUSE_USER: writer,
    TROPIO_KAFKA_BROKERS: '127.0.0.1:' + config.kafkaPort,
    TROPIO_KAFKA_TLS_DIR: config.kafkaDirectory,
  };
  await Promise.all([
    writePrivateFile(directory, 'backend.env', environmentText(backend), true),
    writePrivateFile(directory, 'events.env', environmentText(events), true),
    writePrivateFile(directory, 'nuxt.env', environmentText({
      NUXT_BFF_PROXY_SECRET: config.proxySecret,
      NUXT_PUBLIC_OAUTH_PROVIDERS: config.appEnvironment.TROPIO_OAUTH_ENABLED_PROVIDERS ?? '',
      NUXT_PUBLIC_REGISTRATION_DOCUMENTS_REQUIRED: 'true',
      NUXT_PUBLIC_AI_TRIP_PLANNER_ENABLED: config.appEnvironment.TROPIO_AI_PREVIEW_ENABLED === '1' ? 'true' : 'false',
    }), true),
  ]);
}

if (import.meta.main) {
  await prepareRuntime();
}
