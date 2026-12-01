import process from 'node:process';
import pg from 'pg';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { CompletionProgressProjection } from '../src/social/completion-progress-projection.js';
import {
  ProfileSocial,
  SocialDatabase,
} from '../src/social/profile-social.js';
import {
  actor,
  json,
  send,
  server,
  start,
} from './geo-http-fixture.js';

vi.stubEnv('TROPIO_SOCIAL_COMPLETION_SHADOW_PERCENT', '100');

function projectionSelect(statement: unknown) {
  const sql = typeof statement === 'string' ? statement : (statement as { text?: string } | undefined)?.text;
  return sql?.includes('social.trip_completion_progress') && /\bselect\b/i.test(sql);
}

it('compares the two completion counters for the owner and keeps the response and awards from Travel', async () => {
  const owner = await actor();
  const visitor = await actor();
  const database = server.app.get(SocialDatabase);
  await database.transaction(client => client.query(
    'INSERT INTO social.trip_completion_progress (user_id, travel_count, organizing_count) VALUES ($1, 100, 50)',
    [owner.id],
  ));
  const reader = server.app.get(CompletionProgressProjection);
  const projected = { travel: 100, organizing: 50 };
  await expect(reader.read(owner.id)).resolves.toEqual(projected);
  const projection = vi.spyOn(reader, 'read');
  const award = vi.spyOn(server.app.get(ProfileSocial), 'overview');
  const authoritative = { level: { code: 'novice', completed: 0 }, achievements: expect.arrayContaining([
    expect.objectContaining({ group: 'travel', progress: 0, earned: [] }),
    expect.objectContaining({ group: 'organizing', progress: 0, earned: [] }),
  ]) };

  try {
    expect(await json(await send('GET', '/me/overview', owner), 200)).toMatchObject({ viewer_id: owner.id, ...authoritative });
    expect(projection).toHaveBeenCalledExactlyOnceWith(owner.id);
    await expect(projection.mock.results[0]!.value).resolves.toEqual(projected);
    expect(await json(await send('GET', '/me/visiting/' + owner.id, owner), 200)).toMatchObject({ overview: authoritative });
    expect(projection).toHaveBeenNthCalledWith(2, owner.id);
    await expect(projection.mock.results[1]!.value).resolves.toEqual(projected);

    await json(await send('GET', '/me/visiting/' + owner.id, visitor), 200);
    await json(await send('GET', '/users/' + owner.id + '/overview'), 200);
    expect(projection).toHaveBeenCalledTimes(2);
    expect(award.mock.calls).toEqual([
      [owner.id, { travel: 0, organizing: 0, cartography: 0 }],
      [owner.id, { travel: 0, organizing: 0, cartography: 0 }],
    ]);
    const issued = await database.transaction(client => client.query('SELECT code FROM social.earned_grades WHERE user_id = $1', [owner.id]));
    expect(issued.rows).toEqual([]);
  }
  finally {
    award.mockRestore();
    projection.mockRestore();
  }
});

it('returns owner profiles without waiting for the shadow read and skips extra work until that read settles', async () => {
  const owner = await actor();
  let rejectDelay!: (error: Error) => void;
  const delayed = new Promise<never>((resolve, reject) => {
    rejectDelay = reject;
  });
  const projection = vi.spyOn(server.app.get(CompletionProgressProjection), 'read')
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce(undefined);
  const profile = () => fetch(`${server.origin}/api/v1/me/overview`, {
    headers: { cookie: owner.cookie },
    signal: AbortSignal.timeout(2000),
  }).then(response => json(response, 200));

  try {
    expect(await profile()).toMatchObject({ level: { completed: 0 } });
    expect(projection).toHaveBeenCalledExactlyOnceWith(owner.id);
    const concurrent = await Promise.all([profile(), profile(), profile()]);
    for (const response of concurrent) {
      expect(response).toMatchObject({ level: { completed: 0 } });
    }
    expect(projection).toHaveBeenCalledExactlyOnceWith(owner.id);

    rejectDelay(new Error('Shadow connection unavailable'));
    expect(await profile()).toMatchObject({ level: { completed: 0 } });
    expect(projection).toHaveBeenCalledTimes(2);
    await expect(projection.mock.results[1]!.value).resolves.toBeUndefined();
  }
  finally {
    if (projection.mock.calls.length) {
      rejectDelay(new Error('Shadow test ended'));
    }
    projection.mockRestore();
  }
});

it('cleans up a slow PostgreSQL shadow query and accepts a later comparison', async () => {
  const owner = await actor();
  const reader = server.app.get(CompletionProgressProjection);
  await expect(reader.read(owner.id)).resolves.toBeUndefined();
  const projection = vi.spyOn(reader, 'read');
  const query = pg.Pool.prototype.query;
  const slowQuery = vi.spyOn(pg.Pool.prototype, 'query').mockImplementation(function (this: pg.Pool, statement: unknown, ...args: unknown[]) {
    const sql = projectionSelect(statement) ? 'SELECT pg_catalog.pg_sleep(2) WHERE $1::uuid IS NOT NULL' : statement;
    return Reflect.apply(query, this, [sql, ...args]);
  });
  const profile = () => send('GET', '/me/overview', owner).then(response => json(response, 200));

  try {
    expect(await profile()).toMatchObject({ level: { completed: 0 } });
    expect(projection).toHaveBeenCalledExactlyOnceWith(owner.id);
    await expect(projection.mock.results[0]!.value).rejects.toThrow(/statement timeout|query read timeout/i);
    slowQuery.mockRestore();

    expect(await profile()).toMatchObject({ level: { completed: 0 } });
    expect(projection).toHaveBeenCalledTimes(2);
    await expect(projection.mock.results[1]!.value).resolves.toBeUndefined();
  }
  finally {
    slowQuery.mockRestore();
    projection.mockRestore();
  }
});

it('does not read the projection when shadow sampling is disabled by default', async () => {
  const owner = await actor();
  vi.stubEnv('TROPIO_SOCIAL_COMPLETION_SHADOW_PERCENT', undefined);

  try {
    const disabled = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL!, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
      process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!);
    const projection = vi.spyOn(disabled.app.get(CompletionProgressProjection), 'read');
    try {
      const response = await send('GET', '/me/overview', owner, undefined, { server: disabled });
      expect(await json(response, 200)).toMatchObject({ level: { completed: 0 } });
      expect(projection).not.toHaveBeenCalled();
    }
    finally {
      projection.mockRestore();
    }
  }
  finally {
    vi.stubEnv('TROPIO_SOCIAL_COMPLETION_SHADOW_PERCENT', '100');
  }
});
