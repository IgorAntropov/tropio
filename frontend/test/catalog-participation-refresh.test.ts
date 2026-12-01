import type { PublicTripDetail } from '@fsd/shared/api';
import {
  expect,
  it,
  vi,
} from 'vitest';
import {
  computed,
  createRenderer,
  defineComponent,
  h,
  reactive,
  ref,
  shallowRef,
  watch,
  watchEffect,
} from 'vue';
import { useCatalogData } from '../src/pages/public-catalog/model/use-catalog-data';

vi.mock('@fsd/shared/api', () => import('../src/shared/api'));
vi.mock('@fsd/shared/navigation', () => import('../src/shared/navigation'));
vi.mock('@fsd/shared/session', () => import('../src/shared/session'));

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

it('refreshes the availability of the open trip when its participation changes', async () => {
  const tripId = '697c84bd-7dde-4f06-908d-a966e4d8ed80';
  const trip = {
    trip_id: tripId,
    applications_open: false,
    confirmed_participants: 1,
    free_capacity: 1,
  } satisfies Pick<PublicTripDetail, 'trip_id' | 'applications_open' | 'confirmed_participants' | 'free_capacity'>;
  const request = vi.fn()
    .mockResolvedValueOnce({ items: [trip], next_cursor: null })
    .mockResolvedValueOnce({ mode: 'complete', trip });
  const rawId = tripId.toUpperCase();
  const route = reactive({
    path: '/catalog',
    fullPath: '/catalog',
    query: {},
    params: { tripId: '' },
    hash: '',
  });
  let participationChanged: ((tripId: string) => void) | undefined;
  for (const [name, value] of Object.entries({
    computed,
    reactive,
    ref,
    watch,
    watchEffect,
  })) {
    vi.stubGlobal(name, value);
  }
  vi.stubGlobal('$fetch', request);
  vi.stubGlobal('useRoute', () => route);
  vi.stubGlobal('useRouter', () => ({}));
  vi.stubGlobal('useNuxtApp', () => ({ isHydrating: false }));
  vi.stubGlobal('window', Object.assign(new EventTarget(), { history: { state: null } }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('useRuntimeHook', (name: string, handler: typeof participationChanged) => {
    expect(name).toBe('catalog:participation:refresh');
    participationChanged = handler;
  });
  vi.stubGlobal('useAsyncData', (_key: string, read: (app: unknown, context: { signal: AbortSignal }) => Promise<unknown>) => {
    const data = shallowRef();
    return {
      data,
      pending: ref(false),
      refresh: async () => {
        data.value = await read(undefined, { signal: new AbortController().signal });
      },
      clear: () => {
        data.value = undefined;
      },
    };
  });
  let catalog!: ReturnType<typeof useCatalogData>;
  const app = renderer.createApp(defineComponent({ setup() {
    catalog = useCatalogData();
    return () => h('div');
  } }));
  app.mount({});
  try {
    catalog.refresh();
    await vi.waitFor(() => expect(catalog.results.value?.items).toEqual([trip]));
    const path = '/catalog/' + rawId + '/';
    Object.assign(route, {
      path,
      fullPath: path + '#participation',
      params: { tripId: rawId },
      hash: '#participation',
    });
    await vi.waitFor(() => expect(catalog.expandedTrip.value).toEqual(trip));
    request.mockClear();

    participationChanged?.('d83635c1-5b3e-4e98-8b5a-08aeadef88d0');
    expect(request).not.toHaveBeenCalled();

    const reopened = {
      ...trip,
      applications_open: true,
      confirmed_participants: 0,
    };
    const pending = Promise.withResolvers<{ mode: 'complete'; trip: typeof reopened }>();
    request.mockReturnValueOnce(pending.promise);
    participationChanged?.(tripId);
    expect(request).toHaveBeenCalledExactlyOnceWith(`/api/v1/catalog/trips/${tripId}/route-view`, expect.any(Object));
    expect(catalog.expandedTrip.value).toEqual(trip);

    pending.resolve({ mode: 'complete', trip: reopened });
    await vi.waitFor(() => expect(catalog.expandedTrip.value).toEqual(reopened));
  }
  finally {
    app.unmount();
    vi.unstubAllGlobals();
  }
});
