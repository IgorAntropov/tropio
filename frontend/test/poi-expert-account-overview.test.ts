import type { AccountOverview } from '@fsd/shared/api';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { effectScope } from 'vue';
import { createAccountOverviewStore } from '../src/entities/traveler/model/use-account-overview';
import { identityApi } from '../src/shared/api';

vi.mock('@fsd/shared/api', () => import('../src/shared/api'));
vi.mock('@fsd/shared/session', () => import('../src/shared/session'));

const viewerId = '697c84bd-7dde-4f06-908d-a966e4d8ed80';
const beforeWithdrawal = {
  viewer_id: viewerId,
  rating: { average: null, count: 0 },
  level: { code: 'novice', completed: 0, next_at: 3 },
  trips: {
    created: 0,
    planned: 0,
    in_progress: 0,
    completed: 0,
    archived: 0,
  },
  achievements: [],
  poi_expert_progress: {
    code: 'poi_expert',
    state: 'current',
    progress: 3,
    grade: 1,
    next_threshold: 10,
    calculated_at: '2026-12-17T10:00:00Z',
  },
} satisfies AccountOverview;
const stale: AccountOverview = {
  ...beforeWithdrawal,
  poi_expert_progress: { ...beforeWithdrawal.poi_expert_progress, state: 'stale' },
};
const afterRecalculation: AccountOverview = {
  ...beforeWithdrawal,
  poi_expert_progress: {
    code: 'poi_expert',
    state: 'current',
    progress: 2,
    grade: null,
    next_threshold: 3,
    calculated_at: '2026-12-17T10:05:00Z',
  },
};

it('reads the last confirmed snapshot after withdrawal and deduplicates reads during recalculation', async () => {
  const changes = new EventTarget();
  const withdrawalRead = Promise.withResolvers<AccountOverview>();
  const released = Promise.withResolvers<AccountOverview>();
  const read = vi.spyOn(identityApi, 'overview')
    .mockResolvedValueOnce(beforeWithdrawal)
    .mockReturnValueOnce(withdrawalRead.promise)
    .mockReturnValueOnce(released.promise);
  const scope = effectScope();
  const store = scope.run(() => {
    const store = createAccountOverviewStore(() => viewerId, vi.fn(), changes);
    store.observe(true);
    return store;
  })!;
  try {
    await vi.waitFor(() => expect(store.overview.value?.poi_expert_progress).toEqual(beforeWithdrawal.poi_expert_progress));
    changes.dispatchEvent(new Event('overview-invalidated'));
    expect(store.overview.value).toEqual(stale);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    withdrawalRead.resolve(stale);
    await vi.waitFor(() => expect(store.overview.value?.poi_expert_progress).toEqual(stale.poi_expert_progress));
    await vi.waitFor(() => expect(store.overview.value).toBe(stale));
    const refresh = store.refresh();
    await store.refresh();
    expect(store.overview.value?.poi_expert_progress).toEqual(stale.poi_expert_progress);
    expect(read).toHaveBeenCalledTimes(3);
    released.resolve(afterRecalculation);
    await refresh;
    expect(store.overview.value?.poi_expert_progress).toEqual(afterRecalculation.poi_expert_progress);
  }
  finally {
    scope.stop();
    read.mockRestore();
  }
});
