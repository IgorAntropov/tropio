import {
  spawn,
  spawnSync,
} from 'node:child_process';
import { warn } from 'node:console';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  fileURLToPath,
  URL,
} from 'node:url';
import demoAccount from '../../fixtures/demo-account.json' with { type: 'json' };
import checkoutFixture from '../../fixtures/demo/0044-organizations.json' with { type: 'json' };
import {
  allowLocalDemoData,
  ensureLocalDemoAccount,
} from '../local/demo-account.mts';
import { applyLocalDemoData } from '../local/demo-data.mts';
import { withClickHouseWriter } from './clickhouse.mjs';
import { composeSql } from './compose-sql.mjs';
import {
  localEventConfiguration,
  withDatabaseRoles,
} from './local-runtime.mjs';
import { applyMigrations } from './migrate.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const services = ['identity', 'travel', 'geo', 'social', 'notification', 'messaging', 'commerce'];

function startLocalContainers() {
  const mailpit = process.env.TROPIO_AUTH_OUTBOX_DIR ? [] : ['--profile', 'mailpit'];
  const result = spawnSync('docker', ['compose', ...mailpit, 'up', '-d', '--wait', '--wait-timeout', '180'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.error) {
    throw result.error;
  }
  return result.status ?? 1;
}

async function runPnpm(args, env, stopSignal) {
  const child = spawn('pnpm', args, { cwd: root, env: { ...process.env, ...env }, stdio: 'inherit' });
  const interrupt = () => child.kill('SIGINT');
  const terminate = () => child.kill('SIGTERM');

  stopSignal?.addEventListener('abort', terminate, { once: true });
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    const [code, signal] = await once(child, 'exit');
    return code ?? (signal === 'SIGINT' ? 130 : 1);
  }
  finally {
    stopSignal?.removeEventListener('abort', terminate);
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}

async function testService(service) {
  const database = `tropio_${service.replaceAll('-', '_')}_test_${randomBytes(8).toString('hex')}`;
  composeSql(`CREATE DATABASE ${database} TEMPLATE template0;`);
  try {
    applyMigrations({ database });
    const extension = ['relay', 'organization-achievements', 'organization-profile'].includes(service) ? 'mjs' : 'ts';
    const vitest = ['--filter', '@tropio/backend', 'exec', 'vitest', 'run'];
    const args = [...vitest, `test/${service}-http.test.${extension}`];
    if (service === 'travel') {
      args.push('test/equipment-library-http.test.ts', 'test/route-draft-copies-http.test.ts', 'test/trip-draft-copies-http.test.ts');
    }
    if (service === 'ai-import') {
      args.push('test/ai-draft-imports-http.test.ts');
    }
    if (service === 'messaging') {
      args.push('test/messaging-publication-http.test.ts', 'test/messaging-socket-http.test.ts', 'test/messaging-search-http.test.ts', 'test/messaging-media-http.test.ts', 'test/messaging-attachments-http.test.ts');
    }
    const companionOwners = {
      'account-deletion': 'geo',
      'ai-import': 'geo',
      'poi-duplicates': 'geo',
      'poi-reports': 'geo',
      'poi-report-moderation': 'geo',
      'poi-publications': 'geo',
      'poi-discussion': 'social',
      'poi-ratings': 'social',
      'poi-collections': 'social',
      'poi-expert': 'social',
      'poi-favorite': 'social',
      'poi-guide': 'social',
      'poi-author-subscriptions': 'notification',
      'poi-saves': 'social',
      'poi-save-count': 'social',
      'poi-trip-use-count': 'social',
      'poi-views': 'social',
      'poi-statistics': 'social',
      'poi-notifications': 'notification',
    };
    const serviceForRoles = companionOwners[service] ?? service;
    const required = services.includes(serviceForRoles) ? services.slice(0, services.indexOf(serviceForRoles) + 1) : services;
    return await withDatabaseRoles(database, required, true, async (env) => {
      if (service === 'notifications' || service === 'messaging') {
        const owner = service === 'notifications' ? 'NOTIFICATION' : 'MESSAGING';
        env[`TROPIO_${owner}_DATABASE_URL`] = env[`TROPIO_${owner}_TEST_DATABASE_URL`];
      }
      if (['notifications', 'commerce-payment', 'commerce-publication', 'commerce-checkout', 'departure-cancellation', 'departure-reschedule', 'organization-achievements', 'organization-profile'].includes(service)) {
        env.TROPIO_MESSAGING_DATABASE_URL = env.TROPIO_MESSAGING_TEST_DATABASE_URL;
      }
      env.TROPIO_COMMERCE_DATABASE_URL = env.TROPIO_COMMERCE_TEST_DATABASE_URL ?? '';
      return runPnpm(args, env);
    });
  }
  finally {
    composeSql(`DROP DATABASE ${database};`);
  }
}

async function runWithEventWorkers(database, env, run) {
  return withDatabaseRoles(database, ['analytics'], false, analyticsEnv =>
    withClickHouseWriter('tropio', writerEnv => run({ ...env, ...analyticsEnv, ...writerEnv })));
}

async function superviseEventWorkers(database, env, signal) {
  while (!signal.aborted) {
    try {
      await runWithEventWorkers(database, env, workerEnv => signal.aborted
        ? undefined
        : runPnpm(['--filter', '@tropio/backend', 'events:start'], workerEnv, signal));
    }
    catch (failure) {
      warn('Локальные обработчики событий остановились', { reason: failure.code || failure.name });
    }
    if (!signal.aborted) {
      warn('Повторный запуск обработчиков событий через пять секунд.');
      await sleep(5000, undefined, { signal }).catch((failure) => {
        if (!signal.aborted) {
          throw failure;
        }
      });
    }
  }
}

async function runLocal(command) {
  const seedOnly = command === 'demo-data';
  const configured = services.map(service => process.env[`TROPIO_${service.toUpperCase()}_DATABASE_URL`]).filter(Boolean);
  const skipped = 'Демонстрационные данные пропущены. Базы сервисов, BFF и адрес сайта должны быть локальными.';
  if (seedOnly && !allowLocalDemoData(configured)) {
    warn(skipped);
    return 1;
  }
  const database = configured.length === services.length
    ? undefined
    : composeSql('COPY (SELECT current_database()) TO STDOUT;');
  return withDatabaseRoles(database, services, false, async (env) => {
    const seeded = await applyLocalDemoData({
      identityUrl: env.TROPIO_IDENTITY_DATABASE_URL,
      travelUrl: env.TROPIO_TRAVEL_DATABASE_URL,
      geoUrl: env.TROPIO_GEO_DATABASE_URL,
      socialUrl: env.TROPIO_SOCIAL_DATABASE_URL,
      messagingUrl: env.TROPIO_MESSAGING_DATABASE_URL,
      commerceUrl: env.TROPIO_COMMERCE_DATABASE_URL,
    });
    if (!seeded) {
      warn(skipped);
    }
    if (seedOnly) {
      return seeded ? 0 : 1;
    }

    const proxySecret = process.env.TROPIO_BFF_PROXY_SECRET || randomBytes(32).toString('hex');
    const args = command === 'dev' ? ['run', 'dev'] : ['-r', '--parallel', 'start'];
    const appEnv = {
      ...env,
      NITRO_HOST: '127.0.0.1',
      NUXT_LOCAL_DEMO_LOGIN: seeded ? '1' : '0',
      TROPIO_MAILPIT_PORT: process.env.TROPIO_MAILPIT_PORT || '8025',
      TROPIO_BFF_PROXY_SECRET: proxySecret,
      NUXT_BFF_PROXY_SECRET: proxySecret,
    };
    const workerDatabase = database || composeSql('COPY (SELECT current_database()) TO STDOUT;');
    if (!localEventConfiguration(workerDatabase)) {
      warn('Локальные обработчики событий пропущены: адреса должны указывать на PostgreSQL и Kafka этого Compose-проекта.');
      return runPnpm(args, appEnv);
    }
    const stop = new globalThis.AbortController();
    const workers = superviseEventWorkers(workerDatabase, env, stop.signal);
    try {
      return await runPnpm(args, appEnv);
    }
    finally {
      stop.abort();
      await workers;
    }
  });
}

async function runCheckoutDemo() {
  const database = `tropio_checkout_demo_${randomBytes(8).toString('hex')}`;
  composeSql(`CREATE DATABASE ${database} TEMPLATE template0;`);
  try {
    applyMigrations({ database });
    return await withDatabaseRoles(database, services, true, async (testEnv) => {
      const env = Object.fromEntries(Object.entries(testEnv).map(([name, value]) => [name.replace('_TEST_', '_'), value]));
      const local = {
        browserOrigin: 'http://127.0.0.1:3543',
        bffHost: '127.0.0.1',
        bffBaseUrl: 'http://127.0.0.1:3544',
      };
      if (!allowLocalDemoData(Object.values(env), local)) {
        throw new Error('Checkout demo databases must be local');
      }
      const org = checkoutFixture.organizations[0];
      for (const profile of [
        demoAccount,
        { id: org.ownerId, email: 'checkout-organizer@tropio.test', displayName: 'Мария Белова' },
        { id: org.editorId, email: 'checkout-editor@tropio.test', displayName: 'Редактор выезда' },
      ]) {
        await ensureLocalDemoAccount(env.TROPIO_IDENTITY_DATABASE_URL, profile, local);
      }
      await ensureLocalDemoAccount(env.TROPIO_IDENTITY_DATABASE_URL, {
        id: '98f632c4-5c66-4a14-81ec-fe37f2e387bb',
        email: 'checkout-browser@tropio.test',
        displayName: 'Алексей Лесков',
        password: demoAccount.password,
      }, local);
      const built = await runPnpm(['--filter', '@tropio/backend', 'build'], env);
      if (built !== 0) {
        return built;
      }
      const proxySecret = randomBytes(32).toString('hex');
      const appEnv = {
        ...env,
        NUXT_BFF_BASE_URL: local.bffBaseUrl,
        NUXT_LOCAL_DEMO_LOGIN: '1',
        NUXT_BFF_PROXY_SECRET: proxySecret,
        TROPIO_BFF_PROXY_SECRET: proxySecret,
        NUXT_IGNORE_LOCK: '1',
        TROPIO_CHECKOUT_NUXT_BUILD: '1',
      };
      const stop = new globalThis.AbortController();
      const children = [
        runPnpm(['--filter', '@tropio/backend', 'exec', 'node', 'local/start-commerce-checkout.mts'], appEnv, stop.signal),
        runPnpm(['--filter', '@tropio/frontend', 'dev', '--port', '3543'], appEnv, stop.signal),
      ];
      try {
        return await Promise.race(children);
      }
      finally {
        stop.abort();
        await Promise.allSettled(children);
      }
    });
  }
  finally {
    composeSql(`DROP DATABASE ${database};`);
  }
}

const command = process.argv[2];
const testCommands = {
  'test': 'identity',
  'test-account-deletion': 'account-deletion',
  'test-travel': 'travel',
  'test-organization-achievements': 'organization-achievements',
  'test-organization-profile': 'organization-profile',
  'test-trip-lifecycle': 'trip-lifecycle',
  'test-notifications': 'notifications',
  'test-messaging': 'messaging',
  'test-commerce': 'commerce',
  'test-commerce-payment': 'commerce-payment',
  'test-commerce-publication': 'commerce-publication',
  'test-commerce-checkout': 'commerce-checkout',
  'test-departure-cancellation': 'departure-cancellation',
  'test-departure-reschedule': 'departure-reschedule',
  'test-relay': 'relay',
  'test-geo': 'geo',
  'test-poi-duplicates': 'poi-duplicates',
  'test-poi-reports': 'poi-reports',
  'test-poi-report-moderation': 'poi-report-moderation',
  'test-poi-publications': 'poi-publications',
  'test-poi-discussion': 'poi-discussion',
  'test-poi-ratings': 'poi-ratings',
  'test-poi-collections': 'poi-collections',
  'test-poi-expert': 'poi-expert',
  'test-poi-favorite': 'poi-favorite',
  'test-poi-guide': 'poi-guide',
  'test-poi-author-subscriptions': 'poi-author-subscriptions',
  'test-poi-saves': 'poi-saves',
  'test-poi-save-count': 'poi-save-count',
  'test-poi-trip-use-count': 'poi-trip-use-count',
  'test-poi-views': 'poi-views',
  'test-poi-statistics': 'poi-statistics',
  'test-poi-notifications': 'poi-notifications',
  'test-ai-import': 'ai-import',
  'test-publication': 'publication',
  'test-feed-moderation': 'feed-moderation',
  'test-trip-reviews': 'trip-reviews',
  'test-demo': 'demo',
  'test-friendships': 'friendships',
};
if (command === 'dev-commerce-checkout') {
  process.exitCode = await runCheckoutDemo();
}
else if (['dev', 'start', 'demo-data'].includes(command)) {
  process.exitCode = await runLocal(command);
}
else if (command === 'start-containers') {
  process.exitCode = startLocalContainers();
}
else if (command === 'backfill-completion-feed') {
  const owners = ['travel', 'social'];
  const configured = owners.map(owner => Boolean(process.env[`TROPIO_${owner.toUpperCase()}_DATABASE_URL`]));
  if (configured[0] !== configured[1]) {
    throw new Error('Для заполнения индекса укажи оба адреса баз Travel и Social или используй обе базы Compose');
  }
  const database = configured[0] ? undefined : composeSql('COPY (SELECT current_database()) TO STDOUT;');
  const { runCompletionFeedBackfill } = await import('../dist/profile/completion-feed-backfill.js');
  await withDatabaseRoles(database, owners, false, env =>
    runCompletionFeedBackfill(env.TROPIO_TRAVEL_DATABASE_URL, env.TROPIO_SOCIAL_DATABASE_URL));
}
else if (command === 'events') {
  const database = composeSql('COPY (SELECT current_database()) TO STDOUT;');
  if (!localEventConfiguration(database)) {
    throw new Error('Для локального запуска обработчиков укажи PostgreSQL и Kafka этого Compose-проекта');
  }
  const owners = process.env.TROPIO_SOCIAL_COMPLETION_CONSUMER_ENABLED === 'true' ? ['travel', 'geo', 'social'] : ['travel', 'geo'];
  process.exitCode = await withDatabaseRoles(database, owners, false, env =>
    runWithEventWorkers(database, env, workerEnv => runPnpm(['--filter', '@tropio/backend', 'events:start'], workerEnv)));
}
else if (Object.hasOwn(testCommands, command)) {
  const service = testCommands[command];
  const companionSuites = {
    geo: ['poi-duplicates', 'poi-publications', 'poi-discussion', 'poi-ratings', 'poi-collections', 'poi-author-subscriptions', 'poi-saves', 'poi-save-count', 'poi-trip-use-count', 'poi-views', 'poi-notifications', 'poi-statistics', 'poi-expert', 'poi-favorite', 'poi-guide'],
    publication: ['feed-actions', 'feed-rank', 'feed-progress', 'completion-progress-shadow'],
  };
  const suites = [service, ...(companionSuites[service] ?? [])];
  for (const suite of suites) {
    process.exitCode = await testService(suite);
    if (process.exitCode !== 0) {
      break;
    }
  }
}
else {
  throw new Error('Неизвестная команда локального запуска');
}
