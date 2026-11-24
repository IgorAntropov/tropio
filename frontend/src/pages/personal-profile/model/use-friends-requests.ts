import type { Ref } from 'vue';
import { useAccountSessionRecovery } from '@fsd/entities/traveler';
import {
  friendshipApi,
  identityApi,
  IdentityResponseError,
  sessionEvents,
} from '@fsd/shared/api';
import type {
  FriendRequestAction,
  FriendsKind,
  FriendsPage,
} from '@fsd/shared/api';
import {
  readListDepth,
  writeListDepth,
} from '@fsd/shared/navigation';

type Feedback = { message: string; tone: 'success' | 'warning' | 'danger' };

export function useFriendsRequests(viewer: Ref<string | undefined>, tab: Ref<FriendsKind>) {
  const route = useRoute();
  const recover = useAccountSessionRecovery();
  const page = shallowRef<FriendsPage>();
  const count = ref<number>();
  const loading = ref(true);
  const loadingMore = ref(false);
  const listError = ref(false);
  const countError = ref(false);
  const feedback = shallowRef<Feedback>();
  const pending = reactive(new Set<string>());
  let lifetime = new AbortController();
  let listRequest: AbortController | undefined;
  let countRequest: AbortController | undefined;
  let depth = 0;

  function checkViewer(expected: string, actual: string) {
    if (expected !== actual || expected !== viewer.value) {
      recover();
      return false;
    }
    return true;
  }

  async function load(append = false) {
    const id = viewer.value;
    const cursor = append ? page.value?.next_cursor : undefined;
    if (!id || (append && (!cursor || loading.value || loadingMore.value))) {
      return;
    }
    listRequest?.abort();
    const controller = new AbortController();
    listRequest = controller;
    const { signal } = controller;
    const kind = tab.value;
    const path = route.fullPath;
    const key = id + ':' + kind;
    const pages = append ? 1 : readListDepth(path, key);
    const items = new Map(append ? page.value?.items.map(row => [row.user.id, row]) : []);
    let next = cursor;
    loading.value = !append;
    loadingMore.value = append;
    listError.value = false;
    if (!append) {
      page.value = undefined;
      depth = 0;
    }
    try {
      for (let i = 0; i < pages; i++) {
        const result = await friendshipApi.list(kind, next ?? undefined, signal);
        signal.throwIfAborted();
        if (!checkViewer(id, result.viewer_id)) {
          return;
        }
        if (next && next === result.next_cursor) {
          throw new Error('Pagination cursor did not advance');
        }
        next = result.next_cursor;
        for (const row of result.items) {
          items.set(row.user.id, row);
        }
        page.value = { ...result, items: [...items.values()] };
        writeListDepth(path, key, ++depth);
        if (!next) {
          break;
        }
      }
    }
    catch {
      if (!signal.aborted) {
        listError.value = true;
      }
    }
    finally {
      if (listRequest === controller) {
        listRequest = undefined;
        loading.value = false;
        loadingMore.value = false;
      }
    }
  }

  async function loadCount() {
    const id = viewer.value;
    if (!id) {
      return;
    }
    countRequest?.abort();
    const controller = new AbortController();
    countRequest = controller;
    countError.value = false;
    const { signal } = controller;
    try {
      const result = await friendshipApi.incomingCount(signal);
      signal.throwIfAborted();
      if (checkViewer(id, result.viewer_id)) {
        count.value = result.count;
      }
    }
    catch {
      if (!signal.aborted) {
        count.value = undefined;
        countError.value = true;
      }
    }
    finally {
      if (countRequest === controller) {
        countRequest = undefined;
      }
    }
  }

  function discard(id: string) {
    if (page.value && !loading.value) {
      listRequest?.abort();
      page.value = { ...page.value, items: page.value.items.filter(row => row.request_id !== id) };
    }
    else {
      void load();
    }
  }

  async function respond(id: string, action: FriendRequestAction) {
    const viewerId = viewer.value;
    if (!viewerId || pending.has(id)) {
      return false;
    }
    const { signal } = lifetime;
    const kind = tab.value;
    pending.add(id);
    feedback.value = undefined;
    try {
      const session = await identityApi.me(signal);
      signal.throwIfAborted();
      if (!checkViewer(viewerId, session.id)) {
        return false;
      }
      await friendshipApi.respond(id, action, session.csrf_token, signal);
      signal.throwIfAborted();
      if (action === 'accept') {
        sessionEvents.dispatchEvent(new Event('overview-changed'));
      }
      if (kind === tab.value) {
        discard(id);
        feedback.value = { message: 'friendships.done.' + action, tone: 'success' };
      }
      else if (tab.value === 'friends' && action === 'accept') {
        void load();
      }
      if (kind === 'incoming') {
        void loadCount();
      }
      return true;
    }
    catch (failure) {
      if (signal.aborted) {
        return false;
      }
      if (failure instanceof IdentityResponseError
        && (failure.code === 'FRIEND_REQUEST_ALREADY_HANDLED' || (failure.status === 404 && failure.code === 'NOT_FOUND'))) {
        if (kind === tab.value) {
          discard(id);
          feedback.value = {
            message: failure.status === 409 ? 'friendships.errors.handled' : 'friendships.errors.unavailable',
            tone: 'warning',
          };
        }
        if (kind === 'incoming') {
          void loadCount();
        }
        return true;
      }
      if (kind === tab.value) {
        feedback.value = { message: 'friendships.errors.' + action, tone: 'danger' };
      }
      return false;
    }
    finally {
      if (!signal.aborted) {
        pending.delete(id);
      }
    }
  }

  function clear() {
    lifetime.abort();
    lifetime = new AbortController();
    listRequest?.abort();
    listRequest = undefined;
    countRequest?.abort();
    countRequest = undefined;
    page.value = undefined;
    count.value = undefined;
    loading.value = true;
    loadingMore.value = false;
    listError.value = false;
    countError.value = false;
    feedback.value = undefined;
    pending.clear();
  }

  function refresh() {
    void load();
    void loadCount();
  }

  function restore(event: PageTransitionEvent) {
    if (event.persisted) {
      refresh();
    }
  }

  onMounted(() => {
    watch(viewer, () => {
      clear();
      refresh();
    }, { immediate: true, flush: 'sync' });
    watch(tab, (kind) => {
      feedback.value = undefined;
      void load();
      if (kind === 'incoming') {
        void loadCount();
      }
    }, { flush: 'sync' });
    window.addEventListener('pagehide', clear);
    window.addEventListener('pageshow', restore);
  });
  onBeforeUnmount(() => {
    clear();
    window.removeEventListener('pagehide', clear);
    window.removeEventListener('pageshow', restore);
  });

  return {
    page,
    count,
    loading,
    loadingMore,
    listError,
    countError,
    feedback,
    pending,
    load,
    loadCount,
    respond,
  };
}
