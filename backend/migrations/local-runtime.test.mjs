import {
  describe,
  expect,
  it,
} from 'vitest';
import { localEventConfiguration } from './local-runtime.mjs';

describe('local event worker configuration', () => {
  it('accepts the Compose endpoints and database', () => {
    expect(localEventConfiguration('tropio', {})).toBe(true);
    expect(localEventConfiguration('tropio', {
      TROPIO_POSTGRES_PORT: '55432',
      TROPIO_GEO_DATABASE_URL: 'postgres://geo@localhost:55432/tropio',
      TROPIO_KAFKA_PORT: '19094',
      TROPIO_KAFKA_BROKERS: '127.0.0.1:19094',
    })).toBe(true);
  });

  it.each([
    { TROPIO_TRAVEL_DATABASE_URL: 'postgres://travel@stage.example/tropio' },
    { TROPIO_GEO_DATABASE_URL: 'postgres://geo@127.0.0.1:6432/tropio' },
    { TROPIO_ANALYTICS_DATABASE_URL: 'postgres://analytics@127.0.0.1/pilot' },
    { TROPIO_KAFKA_BROKERS: 'stage.example:9094' },
    { TROPIO_TRAVEL_DATABASE_URL: 'postgres://travel@localhost/tropio?host=stage.example' },
  ])('keeps separate deployments out of local relay %#', (env) => {
    expect(localEventConfiguration('tropio', env)).toBe(false);
  });

  it('checks the Social database when the completion consumer is enabled', () => {
    const enabled = { TROPIO_SOCIAL_COMPLETION_CONSUMER_ENABLED: 'true' };
    expect(localEventConfiguration('tropio', {
      ...enabled,
      TROPIO_SOCIAL_DATABASE_URL: 'postgres://social@127.0.0.1/tropio',
    })).toBe(true);
    expect(localEventConfiguration('tropio', {
      ...enabled,
      TROPIO_SOCIAL_DATABASE_URL: 'postgres://social@stage.example/tropio',
    })).toBe(false);
    expect(localEventConfiguration('tropio', {
      TROPIO_SOCIAL_DATABASE_URL: 'postgres://social@stage.example/tropio',
    })).toBe(true);
  });
});
