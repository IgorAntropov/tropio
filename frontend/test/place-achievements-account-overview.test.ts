import type { AccountOverview } from '@fsd/shared/api';
import {
  expect,
  it,
  vi,
} from 'vitest';
import {
  createRenderer,
  defineComponent,
  h,
  ref,
} from 'vue';
import { useAccountOverview } from '../src/entities/traveler/model/use-account-overview';
import { identityApi } from '../src/shared/api';

vi.mock('@fsd/shared/api', () => import('../src/shared/api'));
vi.mock('@fsd/shared/session', () => import('../src/shared/session'));
vi.mock('../src/entities/traveler/model/use-account-session-recovery', () => ({ useAccountSessionRecovery: () => vi.fn() }));

const viewerId = '697c84bd-7dde-4f06-908d-a966e4d8ed80';
const cases = [
  {
    field: 'poi_favorite_progress',
    code: 'poi_favorite',
    before: 9,
    first: 10,
    next: 50,
  },
  {
    field: 'poi_guide_progress',
    code: 'poi_guide',
    before: 4,
    first: 5,
    next: 20,
  },
] as const;

function snapshot({ field, code, first, next }: typeof cases[number], progress: number): AccountOverview {
  return {
    viewer_id: viewerId,
    achievements: [],
    rating: { average: null, count: 0 },
    level: { code: 'novice', completed: 0, next_at: 3 },
    trips: {
      created: 0,
      planned: 0,
      in_progress: 0,
      completed: 0,
      archived: 0,
    },
    [field]: {
      code,
      state: 'current',
      progress,
      grade: progress === first ? 1 : null,
      next_threshold: progress === first ? next : first,
      calculated_at: '2026-12-18T00:00:00Z',
    },
  };
}

const renderer = createRenderer<object, object>({
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  patchProp() {},
  setText() {},
  setElementText() {},
  insert() {},
  remove() {},
  parentNode: () => null,
  nextSibling: () => null,
});

it.each(cases)('refreshes $field while the personal profile is visible and preserves the snapshot on failure', async (achievement) => {
  vi.useFakeTimers();
  const { field, before, first } = achievement;
  const locked = snapshot(achievement, before);
  const earned = snapshot(achievement, first);
  const read = vi.spyOn(identityApi, 'overview')
    .mockResolvedValueOnce(locked)
    .mockResolvedValueOnce(earned)
    .mockRejectedValueOnce(new Error('BFF unavailable'))
    .mockResolvedValueOnce(locked)
    .mockResolvedValueOnce(earned);
  const browser = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const member = ref({ id: viewerId });
  let model!: ReturnType<typeof useAccountOverview>;
  const app = renderer.createApp(defineComponent({ setup() {
    model = useAccountOverview(true, { refreshPlaceAchievements: true });
    return () => h('div');
  } }));
  const nuxtApp = { vueApp: app };
  vi.stubGlobal('useNuxtApp', () => nuxtApp);
  vi.stubGlobal('useState', () => member);
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', browser);
  app.mount({});

  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(model.overview.value?.[field]).toEqual(locked[field]);

    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(1);

    document.visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    browser.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
    expect(model.overview.value?.[field]).toEqual(earned[field]);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(model.overview.value?.[field]).toEqual({ ...earned[field], state: 'stale' });
    expect(model.error.value).toBeUndefined();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(model.overview.value?.[field]).toEqual(locked[field]);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(model.overview.value?.[field]).toEqual(earned[field]);
    expect(read).toHaveBeenCalledTimes(5);
  }
  finally {
    app.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    read.mockRestore();
  }
});
