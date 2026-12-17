import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  computed,
  createRenderer,
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { usePublicResource } from '../src/pages/public-catalog/model/use-public-resource';
import { useVisitingProfile } from '../src/pages/public-catalog/model/use-visiting-profile';

const { visitingProfile, recoverSession } = vi.hoisted(() => ({
  visitingProfile: vi.fn(),
  recoverSession: vi.fn(),
}));

vi.mock('@fsd/shared/api', async () => ({
  ...await import('../src/shared/api'),
  identityApi: { visitingProfile },
}));
vi.mock('@fsd/entities/traveler', () => ({ useAccountSessionRecovery: () => recoverSession }));

const ownerId = '697c84bd-7dde-4f06-908d-a966e4d8ed80';
const viewerId = 'd83635c1-5b3e-4e98-8b5a-08aeadef88d0';
const grade = { code: 'poi_expert', grade: 1 };
const afterWithdrawal = { viewer_id: viewerId, profile: { id: ownerId }, overview: {} };
const beforeWithdrawal = { ...afterWithdrawal, overview: { poi_expert: grade } };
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

function mountVisitingProfile() {
  const browser = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  for (const [name, value] of Object.entries({
    document,
    onBeforeUnmount,
    onMounted,
    ref,
    shallowRef,
    watch,
    window: browser,
  })) {
    vi.stubGlobal(name, value);
  }
  let model!: ReturnType<typeof useVisitingProfile>;
  const app = renderer.createApp(defineComponent({ setup() {
    model = useVisitingProfile(ref(ownerId), ref(viewerId));
    return () => h('div');
  } }));
  app.mount({});
  return {
    model,
    changeVisibility(visibility: 'hidden' | 'visible') {
      document.visibilityState = visibility;
      document.dispatchEvent(new Event('visibilitychange'));
    },
    focus: () => browser.dispatchEvent(new Event('focus')),
    restore() {
      browser.dispatchEvent(new Event('pagehide'));
      browser.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    },
    unmount: () => app.unmount(),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  visitingProfile.mockReset();
  recoverSession.mockReset();
});

it('clears the previous grade before a restored signed-in profile reads the withdrawal', async () => {
  const response = Promise.withResolvers<typeof afterWithdrawal>();
  visitingProfile.mockResolvedValueOnce(beforeWithdrawal).mockReturnValueOnce(response.promise);
  const profile = mountVisitingProfile();
  try {
    await vi.waitFor(() => expect(profile.model.data.value?.overview.poi_expert).toEqual(grade));
    profile.restore();
    expect(profile.model.data.value).toBeUndefined();
    expect(visitingProfile).toHaveBeenNthCalledWith(2, ownerId, expect.any(AbortSignal));
    response.resolve(afterWithdrawal);
    await vi.waitFor(() => expect(profile.model.data.value).toEqual(afterWithdrawal));
    expect(profile.model.data.value?.overview.poi_expert).toBeUndefined();
    expect(recoverSession).not.toHaveBeenCalled();
  }
  finally {
    profile.unmount();
  }
});

it('ignores a late response from before the withdrawal on the signed-in profile', async () => {
  const late = Promise.withResolvers<typeof beforeWithdrawal>();
  visitingProfile.mockReturnValueOnce(late.promise).mockResolvedValueOnce(afterWithdrawal);
  const profile = mountVisitingProfile();
  try {
    const oldSignal = visitingProfile.mock.calls[0]?.[1] as AbortSignal;
    profile.restore();
    expect(oldSignal.aborted).toBe(true);
    await vi.waitFor(() => expect(profile.model.data.value).toEqual(afterWithdrawal));
    late.resolve(beforeWithdrawal);
    await late.promise;
    expect(profile.model.data.value).toEqual(afterWithdrawal);
  }
  finally {
    profile.unmount();
  }
});

it('drops the signed-in grade on tab hide and rechecks once when visibility and focus return', async () => {
  const response = Promise.withResolvers<typeof afterWithdrawal>();
  visitingProfile.mockResolvedValueOnce(beforeWithdrawal).mockReturnValueOnce(response.promise);
  const profile = mountVisitingProfile();
  try {
    await vi.waitFor(() => expect(profile.model.data.value?.overview.poi_expert).toEqual(grade));
    profile.changeVisibility('hidden');
    profile.focus();
    expect(profile.model.data.value).toBeUndefined();
    expect(visitingProfile).toHaveBeenCalledTimes(1);

    profile.changeVisibility('visible');
    profile.focus();
    expect(profile.model.data.value).toBeUndefined();
    expect(visitingProfile).toHaveBeenCalledTimes(2);
    expect(visitingProfile).toHaveBeenNthCalledWith(2, ownerId, expect.any(AbortSignal));
    response.resolve(afterWithdrawal);
    await vi.waitFor(() => expect(profile.model.data.value).toEqual(afterWithdrawal));
    expect(profile.model.data.value?.overview.poi_expert).toBeUndefined();
  }
  finally {
    profile.unmount();
  }
});

it('discards the previous signed-in profile when its audience cannot be rechecked', async () => {
  const friendsOnlyBio = 'Доступно друзьям';
  visitingProfile.mockResolvedValueOnce({ ...beforeWithdrawal, profile: { id: ownerId, bio: friendsOnlyBio } })
    .mockRejectedValueOnce(new Error('Network unavailable'));
  const profile = mountVisitingProfile();
  try {
    await vi.waitFor(() => expect(profile.model.data.value?.profile.bio).toBe(friendsOnlyBio));
    profile.focus();
    expect(profile.model.data.value).toBeUndefined();
    await vi.waitFor(() => expect(profile.model.status.value).toBe(503));
    expect(profile.model.data.value).toBeUndefined();
  }
  finally {
    profile.unmount();
  }
});

it('clears the guest grade before fetching the restored profile', async () => {
  const browser = new EventTarget();
  const document = { visibilityState: 'visible' };
  const initial = { status: 200, body: beforeWithdrawal.overview };
  const response = Promise.withResolvers<typeof afterWithdrawal.overview>();
  const load = vi.fn(() => response.promise);
  const data = shallowRef<{ status: number; body: unknown } | undefined>(initial);
  const refresh = vi.fn();
  vi.stubGlobal('computed', computed);
  vi.stubGlobal('window', browser);
  vi.stubGlobal('document', document);
  vi.stubGlobal('useAsyncData', (_key: string, handler: (_app: unknown, context: { signal: AbortSignal }) => Promise<typeof initial>) => {
    refresh.mockImplementation(async () => {
      data.value = await handler(undefined, { signal: new AbortController().signal });
    });
    return {
      data,
      pending: ref(false),
      clear: () => {
        data.value = undefined;
      },
      refresh,
    };
  });
  let resource!: ReturnType<typeof usePublicResource<typeof afterWithdrawal.overview>>;
  const app = renderer.createApp(defineComponent({ setup() {
    resource = usePublicResource('public-organizer-overview-' + ownerId, load, { live: false });
    return () => h('div');
  } }));
  app.mount({});
  try {
    expect(resource.value.value).toEqual(initial.body);
    browser.dispatchEvent(new Event('pagehide'));
    expect(resource.value.value).toBeNull();
    browser.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(resource.value.value).toBeUndefined();
    expect(load).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
    response.resolve(afterWithdrawal.overview);
    await vi.waitFor(() => expect(resource.value.value).toEqual(afterWithdrawal.overview));
  }
  finally {
    app.unmount();
  }
});
