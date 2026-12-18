import {
  computed,
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowRef,
  watch,
} from 'vue';
import type { InjectionKey } from 'vue';
import { useAccountSessionRecovery } from '@fsd/entities/traveler';
import {
  browserSession,
  identityApi,
  IdentityResponseError,
  isResourceId,
  notificationsApi,
} from '@fsd/shared/api';
import type {
  NotificationItem,
  NotificationPage,
} from '@fsd/shared/api';
import {
  readListDepth,
  writeListDepth,
} from '@fsd/shared/navigation';
import { notificationInvitationOriginKey } from '@fsd/shared/session';
import type { NotificationInvitationOrigin } from '@fsd/shared/session';

const centerKey: InjectionKey<ReturnType<typeof createNotificationCenter>> = Symbol('notification center');
const timeout = 10_000;
const refreshInterval = 60_000;

type Filter = 'all' | 'unread';
type LoadedView = { page: NotificationPage; depth: number };

function createNotificationCenter() {
  const route = useRoute();
  const nuxt = useNuxtApp();
  const invitationOrigin = useState<NotificationInvitationOrigin | null>(notificationInvitationOriginKey, () => null);
  const recoverSession = useAccountSessionRecovery();
  const viewer = computed(() => browserSession?.profile.value?.id);
  const count = ref<number>();
  const views = shallowRef<Partial<Record<Filter, LoadedView>>>({});
  const filter = ref('all');
  const selected = computed<Filter>(() => filter.value === 'unread' ? 'unread' : 'all');
  const page = computed(() => views.value[selected.value]?.page);
  const items = computed(() => page.value?.items ?? (selected.value === 'unread'
    ? views.value.all?.page.items.filter(item => !item.read_at)
    : views.value.unread?.page.items) ?? []);
  const loading = ref(true);
  const initialLoading = computed(() => loading.value && !views.value.all && !views.value.unread);
  const loadingMore = ref(false);
  const readError = ref(false);
  const writeError = ref<'unavailable' | 'outdated'>();
  const writing = ref(false);
  let active = false;
  let countRequest: AbortController | undefined;
  let listRequest: { controller: AbortController; quiet: boolean } | undefined;
  let writeRequest: AbortController | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  function sameViewer(expected: string, actual: string) {
    if (viewer.value !== expected) {
      return false;
    }
    if (actual !== expected) {
      recoverSession();
      return false;
    }
    return true;
  }

  async function refreshCount() {
    const userId = viewer.value;
    if (!userId || countRequest || listRequest || writeRequest || document.visibilityState === 'hidden') {
      return;
    }
    const controller = new AbortController();
    countRequest = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]);
    try {
      const result = await notificationsApi.list({ limit: 1 }, signal);
      signal.throwIfAborted();
      if (sameViewer(userId, result.viewer_id)) {
        count.value = result.unread_count;
      }
    }
    catch {
      if (!controller.signal.aborted) {
        count.value = undefined;
      }
    }
    finally {
      if (countRequest === controller) {
        countRequest = undefined;
      }
    }
  }

  async function load(append = false, quiet = false) {
    const userId = viewer.value;
    const key = selected.value;
    const view = views.value[key];
    const cursor = append ? view?.page.next_cursor ?? undefined : undefined;
    if (!userId || !active || writeRequest) {
      return;
    }
    if ((append && (!cursor || (listRequest && !listRequest.quiet))) || (quiet && (!view || listRequest))) {
      return;
    }
    countRequest?.abort();
    listRequest?.controller.abort();
    const controller = new AbortController();
    const flight = { controller, quiet };
    listRequest = flight;
    const { signal } = controller;
    const unreadOnly = key === 'unread';
    const viewPath = route.fullPath;
    const viewKey = `notifications:${userId}:${key}`;
    const pages = append ? 1 : quiet ? view?.depth ?? 1 : readListDepth(viewPath, viewKey);
    const initialDepth = append ? view?.depth ?? 0 : 0;
    const records = new Map(append ? view?.page.items.map(item => [item.id, item]) : []);
    let next = cursor;
    let result: NotificationPage | undefined;
    let loaded = initialDepth;
    let failed = false;
    if (!quiet) {
      loading.value = !append;
      loadingMore.value = append;
      readError.value = false;
    }
    try {
      for (let i = 0; i < pages; i++) {
        const response = await notificationsApi.list({
          unreadOnly,
          cursor: next,
        }, AbortSignal.any([signal, AbortSignal.timeout(timeout)]));
        signal.throwIfAborted();
        if (!sameViewer(userId, response.viewer_id)) {
          return;
        }
        if (next && response.next_cursor === next) {
          throw new Error('Notification pagination cursor did not advance');
        }
        next = response.next_cursor ?? undefined;
        for (const item of response.items) {
          records.set(item.id, item);
        }
        result = response;
        loaded++;
        if (!next) {
          break;
        }
      }
    }
    catch {
      failed = true;
    }
    finally {
      if (listRequest === flight) {
        listRequest = undefined;
        if (!signal.aborted) {
          if (result && (!quiet || !failed)) {
            count.value = result.unread_count;
            const page = { ...result, items: [...records.values()] };
            views.value = { ...views.value, [key]: { page, depth: loaded } };
            if (result.unread_count === 0) {
              applyRead();
            }
            writeListDepth(viewPath, viewKey, loaded);
            if (!failed) {
              readError.value = false;
            }
          }
        }
        if (!quiet) {
          readError.value = !signal.aborted && failed;
          loading.value = false;
          loadingMore.value = false;
        }
      }
    }
  }

  function activate() {
    active = true;
    writeError.value = undefined;
    void load();
  }

  function deactivate() {
    active = false;
    listRequest?.controller.abort();
    writeRequest?.abort();
    listRequest = undefined;
    writeRequest = undefined;
    views.value = {};
    loading.value = true;
    loadingMore.value = false;
    readError.value = false;
    writing.value = false;
  }

  function applyRead(id?: string) {
    const unread_count = id ? Math.max(0, (count.value ?? 0) - 1) : 0;
    const read_at = new Date().toISOString();
    const { all, unread } = views.value;
    count.value = unread_count;
    views.value = {
      all: all && {
        ...all,
        page: {
          ...all.page,
          unread_count,
          items: all.page.items.map(item => !item.read_at && (!id || item.id === id) ? { ...item, read_at } : item),
        },
      },
      unread: unread && {
        ...unread,
        page: {
          ...unread.page,
          unread_count,
          items: id ? unread.page.items.filter(item => item.id !== id) : [],
          next_cursor: id ? unread.page.next_cursor : null,
        },
      },
    };
  }

  async function markRead(item?: NotificationItem) {
    const userId = viewer.value;
    if (!userId || writeRequest || !active || item?.kind === 'trip_friend_invitation' || (item && !isResourceId(item.id))) {
      return false;
    }
    if (item?.read_at && item.kind === 'trip_meeting_reminder') {
      return true;
    }
    countRequest?.abort();
    listRequest?.controller.abort();
    const controller = new AbortController();
    writeRequest = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]);
    writing.value = true;
    writeError.value = undefined;
    let succeeded = false;
    try {
      const session = await identityApi.me(signal);
      if (!sameViewer(userId, session.id)) {
        return false;
      }
      await notificationsApi.read(item?.id, session.csrf_token, signal);
      signal.throwIfAborted();
      succeeded = viewer.value === userId;
    }
    catch (error) {
      if (!controller.signal.aborted) {
        writeError.value = error instanceof IdentityResponseError && error.status === 404 ? 'outdated' : 'unavailable';
      }
    }
    finally {
      if (writeRequest === controller) {
        writing.value = false;
        writeRequest = undefined;
      }
    }
    if (succeeded && !item?.read_at) {
      applyRead(item?.id);
    }
    if (!controller.signal.aborted && active && viewer.value === userId) {
      void load(false, !!page.value);
    }
    return succeeded;
  }

  async function open(item: NotificationItem) {
    const userId = viewer.value;
    if (item.kind === 'trip_friend_invitation') {
      if (!userId || !active || writeRequest || !isResourceId(item.id) || !isResourceId(item.invitation_id)) {
        return;
      }
      const invitationId = item.invitation_id.toLowerCase();
      const notificationId = item.id.toLowerCase();
      invitationOrigin.value = {
        viewerId: userId,
        invitationId,
        notificationId,
        path: route.fullPath,
      };
      await navigateTo(`/trip-friend-invitations/${invitationId}?notificationId=${notificationId}`);
      return;
    }
    if ('poi_id' in item) {
      if (!isResourceId(item.poi_id) || (item.kind === 'poi_comment' && !isResourceId(item.comment_id))) {
        return;
      }
      if (await markRead(item) && active && viewer.value === userId) {
        const path = `/pois/${item.poi_id.toLowerCase()}`;
        await navigateTo(item.kind === 'poi_comment'
          ? { path, query: { comment: item.comment_id.toLowerCase() } }
          : path);
        return true;
      }
      return;
    }
    if (isResourceId(item.trip_id) && await markRead(item) && active && viewer.value === userId) {
      const tripId = item.trip_id.toLowerCase();
      const currentTripId = route.params.tripId;
      const updatesTrip = item.kind === 'trip_participant_confirmed'
        || item.kind === 'trip_application_declined'
        || item.kind === 'trip_participant_removed'
        || item.kind === 'trip_departure_rescheduled'
        || item.kind === 'trip_departure_cancelled';
      if (updatesTrip && /^\/catalog\/[^/]+\/?$/i.test(route.path)
        && typeof currentTripId === 'string' && currentTripId.toLowerCase() === tripId) {
        void nuxt.hooks.callHook('catalog:participation:refresh', tripId);
        return true;
      }
      await navigateTo(item.kind === 'trip_application_created'
        ? { path: '/trips/' + item.trip_id, hash: '#requests' }
        : '/catalog/' + tripId);
    }
  }

  function refresh() {
    if (document.visibilityState === 'hidden') {
      return;
    }
    if (active) {
      void load(false, true);
    }
    else {
      void refreshCount();
    }
  }

  useRuntimeHook('catalog:participation:refresh', refresh);
  useRuntimeHook('notifications:invitation:read', () => {
    countRequest?.abort();
    countRequest = undefined;
    if (active) {
      void load();
    }
    else {
      void refreshCount();
    }
  });

  onMounted(() => {
    watch(viewer, () => {
      countRequest?.abort();
      listRequest?.controller.abort();
      writeRequest?.abort();
      countRequest = undefined;
      listRequest = undefined;
      writeRequest = undefined;
      count.value = undefined;
      views.value = {};
      loading.value = true;
      loadingMore.value = false;
      readError.value = false;
      writing.value = false;
      writeError.value = undefined;
      filter.value = 'all';
      if (active) {
        void load();
      }
      else {
        refresh();
      }
    }, { immediate: true, flush: 'sync' });
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    timer = setInterval(refresh, refreshInterval);
  });
  watch(filter, () => void load());
  onBeforeUnmount(() => {
    countRequest?.abort();
    listRequest?.controller.abort();
    writeRequest?.abort();
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('focus', refresh);
    clearInterval(timer);
  });

  return {
    activate,
    deactivate,
    load,
    markRead,
    open,
    page,
    items,
    count,
    filter,
    loading,
    initialLoading,
    loadingMore,
    readError,
    writeError,
    writing,
  };
}

export function provideNotificationCenter() {
  provide(centerKey, createNotificationCenter());
}

export function useNotificationCenter() {
  const center = inject(centerKey);
  if (!center) {
    throw new Error('Notification center requires the workspace');
  }
  return center;
}
