import { randomUUID } from 'node:crypto';
import {
  copyFile,
  mkdtemp,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import {
  expect,
  it,
  vi,
} from 'vitest';
import account from '../../fixtures/demo-account.json' with { type: 'json' };
import firstVersion from '../../fixtures/demo/0001-travel.json' with { type: 'json' };
import {
  applyLocalDemoData,
  retryDemoStatementTimeout,
} from '../local/demo-data.mjs';
import { loadDemoWorker } from '../local/demo-worker.mts';

it('shares a single compiled demo worker across concurrent loads and later upgrades', async () => {
  const [first, concurrent] = await Promise.all([loadDemoWorker(), loadDemoWorker()]);
  expect(concurrent).toBe(first);
  expect(await loadDemoWorker()).toBe(first);
  expect(first.applyTravelDemoVersion).toBeTypeOf('function');
}, 60_000);

it('rejects repeated trip identifiers or slugs across versions before opening a database connection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tropio-demo-duplicates-'));
  const connect = vi.spyOn(pg.Client.prototype, 'connect').mockImplementation(() => {
    throw new Error('Unexpected database connection');
  });
  try {
    await copyFile(new URL('../../fixtures/demo/0001-travel.json', import.meta.url), join(directory, '0001-travel.json'));
    const trip = firstVersion.trips[0]!;
    const conflicts = [
      { ...trip, id: randomUUID() },
      { ...trip, id: trip.id.toUpperCase(), slug: 'a-new-trip' },
    ];
    const url = 'postgresql://127.0.0.1/tropio';
    for (const duplicate of conflicts) {
      const version = { version: 2, organizer: firstVersion.organizer, trips: [duplicate] };
      await writeFile(join(directory, '0002-travel.json'), JSON.stringify(version));
      await expect(applyLocalDemoData({
        identityUrl: url,
        travelUrl: url,
        geoUrl: url,
        socialUrl: url,
      }, directory))
        .rejects.toThrow(/Повтор UUID или slug/);
    }
    expect(connect).not.toHaveBeenCalled();
  }
  finally {
    connect.mockRestore();
    await rm(directory, { recursive: true, force: true });
  }
});

it('rejects invalid demo friendship history before opening a database connection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tropio-demo-friends-'));
  const connect = vi.spyOn(pg.Client.prototype, 'connect').mockImplementation(() => {
    throw new Error('Unexpected database connection');
  });
  try {
    await copyFile(new URL('../../fixtures/demo/0001-travel.json', import.meta.url), join(directory, '0001-travel.json'));
    const request = {
      id: randomUUID(),
      senderId: firstVersion.organizer.id,
      recipientId: account.id,
      status: 'pending',
    };
    const conflicts = [
      [{ ...request, id: 'invalid' }],
      [{ ...request, recipientId: randomUUID() }],
      [{ ...request, recipientId: request.senderId }],
      [{ ...request, status: 'declined' }],
      [request, { ...request, id: request.id.toUpperCase() }],
      [request, {
        ...request,
        id: randomUUID(),
        senderId: request.recipientId,
        recipientId: request.senderId,
      }],
    ];
    const url = 'postgresql://127.0.0.1/tropio';
    for (const friendRequests of conflicts) {
      await writeFile(join(directory, '0002-personal-friends.json'), JSON.stringify({ version: 2, friendRequests }));
      await expect(applyLocalDemoData({
        identityUrl: url,
        travelUrl: url,
        geoUrl: url,
        socialUrl: url,
      }, directory)).rejects.toThrow(/Некорректные запросы в друзья/);
    }
    expect(connect).not.toHaveBeenCalled();
  }
  finally {
    connect.mockRestore();
    await rm(directory, { recursive: true, force: true });
  }
});

it('validates demo journeys and two friendship periods before opening a database connection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tropio-demo-friend-invitations-'));
  const connect = vi.spyOn(pg.Client.prototype, 'connect').mockImplementation(() => {
    throw new Error('Demo fixture accepted before connection');
  });
  try {
    await copyFile(new URL('../../fixtures/demo/0001-travel.json', import.meta.url), join(directory, '0001-travel.json'));
    const senderId = randomUUID();
    const fillerId = randomUUID();
    const openTripId = randomUUID();
    const fullTripId = randomUUID();
    const journey = {
      title: 'Пешая прогулка',
      description: 'Маршрут тестового путешествия',
      startsInDays: 12,
      timezone: 'Asia/Tomsk',
      transportMode: 'foot',
      freeCapacity: 2,
      admissionMode: 'open',
      lifecycle: 'planned',
      stops: firstVersion.trips[0]!.days[0]!.stops,
    };
    const version = {
      version: 2,
      journeys: [
        {
          ...journey,
          id: randomUUID(),
          ownerId: account.id,
          admissionMode: 'request',
        },
        { ...journey, id: openTripId, ownerId: senderId },
        {
          ...journey,
          id: fullTripId,
          ownerId: senderId,
          freeCapacity: 1,
          confirmed: [fillerId],
        },
      ],
      friendInvitations: {
        travelers: [
          { id: senderId, email: 'friend-organizer@tropio.test', displayName: 'Организатор' },
          { id: fillerId, email: 'friend-participant@tropio.test', displayName: 'Участник' },
        ],
        senderId,
        recipientId: account.id,
        periods: [
          { requestId: randomUUID(), friendshipId: randomUUID(), tripIds: [openTripId] },
          { requestId: randomUUID(), friendshipId: randomUUID(), tripIds: [openTripId, fullTripId] },
        ],
      },
    };
    const file = join(directory, '0002-friend-invitations.json');
    await writeFile(file, JSON.stringify(version));
    const url = 'postgresql://127.0.0.1/tropio';
    const apply = () => applyLocalDemoData({
      identityUrl: url,
      travelUrl: url,
      geoUrl: url,
      socialUrl: url,
    }, directory);
    await expect(apply()).rejects.toThrow('Demo fixture accepted before connection');
    expect(connect).toHaveBeenCalledOnce();
    connect.mockClear();

    const format = version.friendInvitations;
    const [first, second] = format.periods;
    for (const friendInvitations of [
      { ...format, recipientId: senderId },
      { ...format, periods: [first, { ...second, friendshipId: first!.friendshipId.toUpperCase() }] },
      { ...format, periods: [first, { ...second, requestId: first!.requestId }] },
      { ...format, periods: [first, { ...second, tripIds: [version.journeys[0]!.id] }] },
    ]) {
      await writeFile(file, JSON.stringify({ ...version, friendInvitations }));
      await expect(apply()).rejects.toThrow(/Некорректн/);
    }
    for (const extra of [{ travelers: [] }, { friendRequests: [] }]) {
      await writeFile(file, JSON.stringify({ ...version, ...extra }));
      await expect(apply()).rejects.toThrow(/Некорректная версия демонстрационных данных/);
    }
    expect(connect).not.toHaveBeenCalled();
  }
  finally {
    connect.mockRestore();
    await rm(directory, { recursive: true, force: true });
  }
});

it('retries a demo version once for a PostgreSQL statement timeout', async () => {
  const timeout = Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
  const transient = vi.fn<() => Promise<void>>().mockRejectedValueOnce(timeout).mockResolvedValue(undefined);
  await retryDemoStatementTimeout(transient);
  expect(transient).toHaveBeenCalledTimes(2);

  const persistent = vi.fn<() => Promise<void>>().mockRejectedValue(timeout);
  await expect(retryDemoStatementTimeout(persistent)).rejects.toBe(timeout);
  expect(persistent).toHaveBeenCalledTimes(2);
});

it('preserves explicit cancellation and data errors on the first attempt', async () => {
  const errors = [
    Object.assign(new Error('canceling statement due to user request'), { code: '57014' }),
    Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' }),
  ];
  for (const error of errors) {
    const apply = vi.fn<() => Promise<void>>().mockRejectedValue(error);
    await expect(retryDemoStatementTimeout(apply)).rejects.toBe(error);
    expect(apply).toHaveBeenCalledTimes(1);
  }
});
