import assert from 'node:assert/strict';
import {
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { test } from 'node:test';
import {
  prepareRuntime,
  validateRuntimeEnvironment,
} from './prepare-runtime.mjs';

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), 'trulala-runtime-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

const env = {
  TROPIO_BFF_PROXY_SECRET: 'test-proxy-secret',
  TROPIO_CLICKHOUSE_HTTP_PORT: '18123',
  TROPIO_KAFKA_PORT: '19094',
  TROPIO_POSTGRES_PORT: '15432',
  TROPIO_S3_ACCESS_KEY_ID: 'test-access',
  TROPIO_S3_SECRET_ACCESS_KEY: 'test-storage-secret',
};

async function readEnv(directory, name) {
  const path = join(directory, name);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  return parseEnv(await readFile(path, 'utf8'));
}

test('grants only domain runtime privileges and limits the secrets present in each unit', async (t) => {
  const directory = await workspace(t);
  const postgresQueries = [];
  const clickhouseQueries = [];
  const kafkaDirectories = [];
  await prepareRuntime({
    directory,
    env: {
      ...env,
      TROPIO_MAILOPOST_API_TOKEN: 'test-mail-token',
      TROPIO_MAILOPOST_FROM_EMAIL: 'no-reply@tru-la-la.ru',
      TROPIO_REGISTRATION_TERMS_URL: 'https://tru-la-la.ru/landing/conditions-public-beta-v1.txt',
      TROPIO_REGISTRATION_PRIVACY_URL: 'https://tru-la-la.ru/landing/privacy-policy-v1.txt',
      TROPIO_WEB_PUSH_PUBLIC_KEY: 'test-push-public',
      TROPIO_WEB_PUSH_PRIVATE_KEY: 'test-push-private',
      TROPIO_WEB_PUSH_SUBJECT: 'mailto:push@example.test',
      TROPIO_OAUTH_ENABLED_PROVIDERS: 'yandex,mail,vk',
      TROPIO_OAUTH_YANDEX_CLIENT_SECRET: 'test-oauth-secret',
    },
    postgres: (sql, options) => postgresQueries.push([sql, options]),
    clickhouse: (database, sql) => clickhouseQueries.push([database, sql]),
    configureKafka: path => kafkaDirectories.push(path),
  });
  const [[sql, options]] = postgresQueries;
  assert.deepEqual(options, { transaction: true });
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.deepEqual([...sql.matchAll(/GRANT (tropio_\w+) TO (trulala_\w+);/g)].map(match => match.slice(1)), [
    ['tropio_identity_runtime', 'trulala_identity'],
    ['tropio_travel_runtime', 'trulala_travel'],
    ['tropio_geo_runtime', 'trulala_geo'],
    ['tropio_social_runtime', 'trulala_social'],
    ['tropio_analytics_runtime', 'trulala_analytics'],
    ['tropio_notification_runtime', 'trulala_notification'],
    ['tropio_messaging_runtime', 'trulala_messaging'],
    ['tropio_commerce_runtime', 'trulala_commerce'],
  ]);
  assert.deepEqual(clickhouseQueries.map(([database, query]) => [database, query.replace(/[0-9a-f]{64}/g, 'hash')]), [
    ['tropio', 'CREATE USER IF NOT EXISTS trulala_analytics_writer IDENTIFIED WITH sha256_hash BY \'hash\''],
    ['tropio', 'ALTER USER trulala_analytics_writer IDENTIFIED WITH sha256_hash BY \'hash\''],
    ['tropio', 'GRANT INSERT ON tropio.events_raw TO trulala_analytics_writer'],
  ]);
  assert.deepEqual(kafkaDirectories, [join(directory, 'kafka')]);
  const backend = await readEnv(directory, 'backend.env');
  const events = await readEnv(directory, 'events.env');
  const nuxt = await readEnv(directory, 'nuxt.env');
  assert.match(backend.TROPIO_IDENTITY_DATABASE_URL, /^postgresql:\/\/trulala_identity:[\da-f]{64}@127\.0\.0\.1:15432\/tropio$/);
  assert.equal(backend.TROPIO_TRAVEL_DATABASE_URL, events.TROPIO_TRAVEL_DATABASE_URL);
  assert.equal(backend.TROPIO_GEO_DATABASE_URL, events.TROPIO_GEO_DATABASE_URL);
  assert.match(events.TROPIO_ANALYTICS_DATABASE_URL, /^postgresql:\/\/trulala_analytics:/);
  assert.equal(events.TROPIO_KAFKA_BROKERS, '127.0.0.1:19094');
  assert.equal(events.TROPIO_ANALYTICS_CLICKHOUSE_URL, 'http://127.0.0.1:18123');
  assert.equal(events.TROPIO_ANALYTICS_CLICKHOUSE_USER, 'trulala_analytics_writer');
  assert.equal(backend.TROPIO_S3_SECRET_ACCESS_KEY, 'test-storage-secret');
  assert.equal(backend.TROPIO_BFF_PROXY_SECRET, 'test-proxy-secret');
  assert.equal(backend.TROPIO_MAILOPOST_API_TOKEN, 'test-mail-token');
  assert.equal(backend.TROPIO_MAILOPOST_FROM_EMAIL, 'no-reply@tru-la-la.ru');
  assert.equal(events.TROPIO_MAILOPOST_API_TOKEN, undefined);
  assert.equal(backend.TROPIO_REGISTRATION_TERMS_URL, 'https://tru-la-la.ru/landing/conditions-public-beta-v1.txt');
  assert.equal(backend.TROPIO_REGISTRATION_PRIVACY_URL, 'https://tru-la-la.ru/landing/privacy-policy-v1.txt');
  assert.equal(backend.TROPIO_WEB_PUSH_PUBLIC_KEY, 'test-push-public');
  assert.equal(backend.TROPIO_WEB_PUSH_PRIVATE_KEY, 'test-push-private');
  assert.equal(backend.TROPIO_WEB_PUSH_SUBJECT, 'mailto:push@example.test');
  assert.equal(events.TROPIO_WEB_PUSH_PRIVATE_KEY, undefined);
  assert.equal(backend.TROPIO_OAUTH_YANDEX_CLIENT_SECRET, 'test-oauth-secret');
  assert.equal(events.TROPIO_OAUTH_YANDEX_CLIENT_SECRET, undefined);
  assert.equal(backend.TROPIO_ANALYTICS_DATABASE_URL, undefined);
  assert.equal(events.TROPIO_IDENTITY_DATABASE_URL, undefined);
  assert.match(backend.TROPIO_NOTIFICATION_DATABASE_URL, /^postgresql:\/\/trulala_notification:[\da-f]{64}@127\.0\.0\.1:15432\/tropio$/);
  assert.equal(events.TROPIO_NOTIFICATION_DATABASE_URL, undefined);
  assert.match(backend.TROPIO_MESSAGING_DATABASE_URL, /^postgresql:\/\/trulala_messaging:[\da-f]{64}@127\.0\.0\.1:15432\/tropio$/);
  assert.equal(events.TROPIO_MESSAGING_DATABASE_URL, undefined);
  assert.match(backend.TROPIO_COMMERCE_DATABASE_URL, /^postgresql:\/\/trulala_commerce:[\da-f]{64}@127\.0\.0\.1:15432\/tropio$/);
  assert.equal(events.TROPIO_COMMERCE_DATABASE_URL, undefined);
  assert.deepEqual(nuxt, {
    NUXT_BFF_PROXY_SECRET: 'test-proxy-secret',
    NUXT_PUBLIC_OAUTH_PROVIDERS: 'yandex,mail,vk',
    NUXT_PUBLIC_REGISTRATION_DOCUMENTS_REQUIRED: 'true',
    NUXT_PUBLIC_AI_TRIP_PLANNER_ENABLED: 'false',
  });
});

const aiEnv = {
  ...env,
  TROPIO_AI_PREVIEW_ENABLED: '1',
  TROPIO_AI_PHOTON_URL: 'https://photon.example.test/api/',
  TROPIO_AI_PREVIEW_SIGNING_KEY: 'a'.repeat(43),
  GROQ_API_KEY: 'test-groq-secret',
};

test('validates production environment without provisioning or returning credentials', () => {
  const valid = { ...aiEnv, TROPIO_VALHALLA_LIVE_URL: 'https://routing.example.test' };
  assert.equal(validateRuntimeEnvironment(valid), undefined);
  assert.throws(() => validateRuntimeEnvironment({ ...valid, GROQ_API_KEY: '' }), {
    message: 'Missing or invalid GROQ_API_KEY',
  });
  assert.throws(() => validateRuntimeEnvironment({ ...valid, TROPIO_AI_PHOTON_URL: 'invalid' }), {
    message: 'Invalid URL in TROPIO_AI_PHOTON_URL',
  });
  assert.doesNotThrow(() => validateRuntimeEnvironment(env));
});

const routingConfigurations = [
  { TROPIO_VALHALLA_LIVE_URL: 'https://routing.example.test' },
  { TROPIO_AI_VALHALLA_URL: 'https://ai-routing.example.test' },
  { TROPIO_VALHALLA_URL: 'http://127.0.0.1:8002', TROPIO_VALHALLA_GRAPH_VERSION: 'regional-graph' },
];

test('requires the selected Z.ai key and sends it only to the backend', async (t) => {
  const directory = await workspace(t);
  const zai = { ...aiEnv, ...routingConfigurations[0], TROPIO_AI_PROVIDER: 'zai' };
  assert.throws(() => validateRuntimeEnvironment(zai), { message: 'Missing or invalid ZAI_API_KEY' });
  assert.throws(() => validateRuntimeEnvironment({ ...zai, TROPIO_AI_PROVIDER: 'unknown' }), {
    message: 'Invalid TROPIO_AI_PROVIDER',
  });
  await prepareRuntime({
    directory,
    env: { ...zai, ZAI_API_KEY: 'test-zai-secret', TROPIO_AI_OVERTURE_PATH: '/srv/trulala/shared/overture-tomsk.json' },
    postgres: () => {},
    clickhouse: () => {},
    configureKafka: () => {},
  });
  const backend = await readEnv(directory, 'backend.env');
  assert.equal(backend.TROPIO_AI_PROVIDER, 'zai');
  assert.equal(backend.ZAI_API_KEY, 'test-zai-secret');
  assert.equal(backend.GROQ_API_KEY, undefined);
  assert.equal(backend.TROPIO_AI_OVERTURE_PATH, '/srv/trulala/shared/overture-tomsk.json');
  assert.equal((await readEnv(directory, 'nuxt.env')).ZAI_API_KEY, undefined);
  assert.equal((await readEnv(directory, 'events.env')).ZAI_API_KEY, undefined);
  assert.equal((await readEnv(directory, 'nuxt.env')).TROPIO_AI_OVERTURE_PATH, undefined);
  assert.equal((await readEnv(directory, 'events.env')).TROPIO_AI_OVERTURE_PATH, undefined);
});

for (const routing of routingConfigurations) {
  test('enables the AI planner with ' + Object.keys(routing)[0] + ' and isolates AI credentials', async (t) => {
    const directory = await workspace(t);
    await prepareRuntime({
      directory,
      env: { ...aiEnv, ...routing },
      postgres: () => {},
      clickhouse: () => {},
      configureKafka: () => {},
    });
    const backend = await readEnv(directory, 'backend.env');
    const nuxt = await readEnv(directory, 'nuxt.env');
    const events = await readEnv(directory, 'events.env');
    assert.equal(nuxt.NUXT_PUBLIC_AI_TRIP_PLANNER_ENABLED, 'true');
    for (const [key, value] of Object.entries({ ...routing, ...aiEnv }).filter(([key]) => !Object.hasOwn(env, key))) {
      assert.equal(backend[key], value);
      assert.equal(nuxt[key], undefined);
      assert.equal(events[key], undefined);
    }
  });
}

test('requires complete AI configuration only when enabled and before provisioning databases', async (t) => {
  const directory = await workspace(t);
  const postgres = t.mock.fn();
  const config = {
    directory,
    postgres,
    clickhouse: () => {},
    configureKafka: () => {},
  };
  const router = routingConfigurations[0];
  await assert.rejects(prepareRuntime({ ...config, env: { ...aiEnv, ...router, GROQ_API_KEY: '' } }), { message: 'Missing or invalid GROQ_API_KEY' });
  await assert.rejects(prepareRuntime({ ...config, env: { ...aiEnv, ...router, TROPIO_AI_PREVIEW_SIGNING_KEY: 'invalid' } }), { message: 'Invalid TROPIO_AI_PREVIEW_SIGNING_KEY' });
  await assert.rejects(prepareRuntime({ ...config, env: aiEnv }), { message: 'Missing Valhalla configuration for AI preview' });
  await assert.rejects(prepareRuntime({ ...config, env: { ...aiEnv, ...router, TROPIO_AI_PHOTON_URL: 'invalid-photon-url' } }), { message: 'Invalid URL in TROPIO_AI_PHOTON_URL' });
  await assert.rejects(prepareRuntime({ ...config, env: { ...aiEnv, TROPIO_AI_VALHALLA_URL: 'https://routing.example.test/?token=sample' } }), { message: 'Invalid URL in TROPIO_AI_VALHALLA_URL' });
  assert.equal(postgres.mock.callCount(), 0);
  await prepareRuntime({ ...config, env: { ...aiEnv, ...router, TROPIO_AI_PREVIEW_ENABLED: '0' } });
  const backend = await readEnv(directory, 'backend.env');
  assert.equal(backend.GROQ_API_KEY, undefined);
  assert.equal(backend.TROPIO_AI_PREVIEW_SIGNING_KEY, undefined);
  assert.equal(backend.TROPIO_VALHALLA_LIVE_URL, router.TROPIO_VALHALLA_LIVE_URL);
  assert.equal((await readEnv(directory, 'nuxt.env')).NUXT_PUBLIC_AI_TRIP_PLANNER_ENABLED, 'false');
});

test('upgrades a private runtime from before Notifications', async (t) => {
  const directory = await workspace(t);
  const legacy = {
    identity: '1'.repeat(64),
    travel: '2'.repeat(64),
    geo: '3'.repeat(64),
    social: '4'.repeat(64),
    analytics: '5'.repeat(64),
    clickhouse: '6'.repeat(64),
  };
  const credentialsPath = join(directory, 'database-credentials.json');
  await writeFile(credentialsPath, JSON.stringify(legacy), { mode: 0o600 });
  const oldBackend = 'TROPIO_TRAVEL_DATABASE_URL="postgresql://trulala_travel:' + legacy.travel + '@127.0.0.1:15432/tropio"\n';
  await writeFile(join(directory, 'backend.env'), oldBackend, { mode: 0o600 });
  const postgresQueries = [];
  const config = {
    directory,
    env,
    postgres: sql => postgresQueries.push(sql),
    clickhouse: () => {},
    configureKafka: () => {},
  };

  await assert.rejects(prepareRuntime({
    ...config,
    postgres: () => {
      throw new Error('PostgreSQL unavailable');
    },
  }), { message: 'Could not provision PostgreSQL domain logins' });
  assert.equal(await readFile(join(directory, 'backend.env'), 'utf8'), oldBackend);
  const { messaging, notification, commerce, ...preserved } = JSON.parse(await readFile(credentialsPath, 'utf8'));
  assert.match(messaging, /^[0-9a-f]{64}$/u);
  assert.match(notification, /^[0-9a-f]{64}$/u);
  assert.match(commerce, /^[0-9a-f]{64}$/u);
  assert.deepEqual(preserved, legacy);
  assert.equal((await stat(credentialsPath)).mode & 0o777, 0o600);

  await prepareRuntime(config);
  await prepareRuntime(config);
  const backend = await readEnv(directory, 'backend.env');
  assert.equal(backend.TROPIO_TRAVEL_DATABASE_URL, parseEnv(oldBackend).TROPIO_TRAVEL_DATABASE_URL);
  assert.equal(backend.TROPIO_NOTIFICATION_DATABASE_URL, 'postgresql://trulala_notification:' + notification + '@127.0.0.1:15432/tropio');
  assert.equal(backend.TROPIO_MESSAGING_DATABASE_URL, 'postgresql://trulala_messaging:' + messaging + '@127.0.0.1:15432/tropio');
  assert.deepEqual(JSON.parse(await readFile(credentialsPath, 'utf8')), {
    ...legacy,
    messaging,
    notification,
    commerce,
  });
  assert.equal(new Set(postgresQueries).size, 1);
});

test('adds only the Commerce password to an existing Messaging runtime', async (t) => {
  const directory = await workspace(t);
  const existing = Object.fromEntries(
    ['identity', 'travel', 'geo', 'social', 'analytics', 'notification', 'messaging', 'clickhouse'].map((owner, index) => [owner, String(index).repeat(64)]),
  );
  const credentialsPath = join(directory, 'database-credentials.json');
  await writeFile(credentialsPath, JSON.stringify(existing), { mode: 0o600 });
  const config = {
    directory,
    env,
    postgres: () => {},
    clickhouse: () => {},
    configureKafka: () => {},
  };

  await prepareRuntime(config);
  const { commerce, ...preserved } = JSON.parse(await readFile(credentialsPath, 'utf8'));
  assert.match(commerce, /^[0-9a-f]{64}$/u);
  assert.deepEqual(preserved, existing);

  await prepareRuntime(config);
  assert.deepEqual(JSON.parse(await readFile(credentialsPath, 'utf8')), { ...existing, commerce });
  const backend = await readEnv(directory, 'backend.env');
  assert.equal(backend.TROPIO_COMMERCE_DATABASE_URL, 'postgresql://trulala_commerce:' + commerce + '@127.0.0.1:15432/tropio');
});

test('reuses credentials after a partial database failure and across repeated applies', async (t) => {
  const directory = await workspace(t);
  const postgresQueries = [];
  const success = {
    directory,
    env,
    postgres: sql => postgresQueries.push(sql),
    clickhouse: () => {},
    configureKafka: () => {},
  };
  await assert.rejects(prepareRuntime({
    ...success,
    clickhouse: () => {
      throw new Error('Sensitive database error');
    },
  }), { message: 'Could not provision ClickHouse analytics login' });
  await assert.rejects(readFile(join(directory, 'backend.env')), { code: 'ENOENT' });
  assert.equal((await stat(join(directory, 'database-credentials.json'))).mode & 0o777, 0o600);

  await prepareRuntime(success);
  const firstBackend = await readEnv(directory, 'backend.env');
  const firstEvents = await readEnv(directory, 'events.env');
  await prepareRuntime(success);
  assert.deepEqual(await readEnv(directory, 'backend.env'), firstBackend);
  assert.deepEqual(await readEnv(directory, 'events.env'), firstEvents);
  assert.equal(new Set(postgresQueries).size, 1);
});
