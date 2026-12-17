import type { NuxtApp } from '#app';
import {
  effectScope,
  onBeforeUnmount,
  onMounted,
  onScopeDispose,
  shallowRef,
  toValue,
  watch,
} from 'vue';
import type { MaybeRefOrGetter } from 'vue';
import {
  identityApi,
  readFailureStatus,
  sessionEvents,
} from '@fsd/shared/api';
import type { AccountOverview } from '@fsd/shared/api';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { useAccountSessionRecovery } from './use-account-session-recovery';

const stores = new WeakMap<NuxtApp, ReturnType<typeof createAccountOverviewStore>>();
const placeExpertRefreshInterval = 5_000;

export function createAccountOverviewStore(viewer: () => string | undefined, recoverSession: () => void, changes?: EventTarget) {
  const overview = shallowRef<AccountOverview>();
  const error = shallowRef<number>();
  let pending: AbortController | undefined;
  const version = shallowRef(0);
  let loadedVersion = -1;

  function cancelRead() {
    pending?.abort();
    pending = undefined;
  }

  function clear() {
    cancelRead();
    loadedVersion = -1;
    overview.value = undefined;
    error.value = undefined;
  }

  function markPlaceExpertStale() {
    const previous = overview.value;
    const progress = previous?.poi_expert_progress;
    if (previous && progress?.state === 'current') {
      overview.value = { ...previous, poi_expert_progress: { ...progress, state: 'stale' } };
    }
  }

  async function load(retry = false, force = false) {
    const id = viewer();
    const requestedVersion = version.value;
    if (!id || pending || (!force && loadedVersion === requestedVersion) || (error.value && !retry)) {
      return;
    }
    const controller = new AbortController();
    pending = controller;
    error.value = undefined;
    try {
      const result = await identityApi.overview(controller.signal);
      controller.signal.throwIfAborted();
      if (result.viewer_id === id) {
        overview.value = result;
        loadedVersion = requestedVersion;
      }
      else {
        clear();
        recoverSession();
      }
    }
    catch (failure) {
      if (!controller.signal.aborted) {
        const status = readFailureStatus(failure);
        if (status === 401) {
          clear();
          error.value = status;
          recoverSession();
        }
        else if (!overview.value) {
          error.value = status;
        }
        else {
          markPlaceExpertStale();
        }
      }
    }
    finally {
      if (pending === controller) {
        pending = undefined;
      }
    }
  }

  function invalidate() {
    cancelRead();
    error.value = undefined;
    markPlaceExpertStale();
    version.value++;
  }

  function observe(active: MaybeRefOrGetter<boolean>, freshOnOpen = false) {
    watch([viewer, () => toValue(active), version], ([id, visible]) => {
      if (id && visible) {
        void load(freshOnOpen, freshOnOpen);
      }
    }, { immediate: true });
  }

  watch(viewer, clear, { flush: 'sync' });
  changes?.addEventListener('overview-changed', invalidate);
  changes?.addEventListener('overview-invalidated', invalidate);
  onScopeDispose(() => {
    clear();
    changes?.removeEventListener('overview-changed', invalidate);
    changes?.removeEventListener('overview-invalidated', invalidate);
  });
  return {
    overview,
    error,
    load,
    observe,
    refresh: () => load(true, true),
  };
}

export function useAccountOverview(active: MaybeRefOrGetter<boolean> = true, { refreshPlaceExpert = false } = {}) {
  const app = useNuxtApp();
  const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
  const viewer = () => member.value?.id;
  let store = stores.get(app);
  if (!store) {
    const recover = useAccountSessionRecovery();
    const scope = effectScope(true);
    store = scope.run(() => createAccountOverviewStore(viewer, recover, import.meta.client ? sessionEvents : undefined))!;
    app.vueApp.onUnmount(() => scope.stop());
    stores.set(app, store);
  }
  const { overview, error, load, refresh, observe } = store;
  const readWhenVisible = () => {
    if (toValue(active) && document.visibilityState === 'visible') {
      void refresh();
    }
  };
  const restore = (event: PageTransitionEvent) => {
    if (event.persisted) {
      readWhenVisible();
    }
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  onMounted(() => {
    observe(active, refreshPlaceExpert);
    if (!refreshPlaceExpert) {
      return;
    }
    window.addEventListener('focus', readWhenVisible);
    window.addEventListener('pageshow', restore);
    timer = setInterval(() => {
      const state = overview.value?.poi_expert_progress?.state;
      if (state === 'stale' || state === 'pending') {
        readWhenVisible();
      }
    }, placeExpertRefreshInterval);
  });
  onBeforeUnmount(() => {
    clearInterval(timer);
    if (import.meta.client && refreshPlaceExpert) {
      window.removeEventListener('focus', readWhenVisible);
      window.removeEventListener('pageshow', restore);
    }
  });
  return { overview, error, reload: refreshPlaceExpert ? refresh : () => load(true) };
}
