import type { Ref } from 'vue';
import { useAccountSessionRecovery } from '@fsd/entities/traveler';
import {
  browserSession,
  isResourceId,
  readFailureStatus,
} from '@fsd/shared/api';
import type { OrganizationAchievementProgress } from '@fsd/shared/api';
import { identityRequest } from '@fsd/shared/api/identity';
import {
  workspaceConfirmedKey,
  workspaceMemberKey,
} from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';

export function useOrganizationProgress(id: Ref<string>) {
  const recoverSession = useAccountSessionRecovery();
  const nuxtApp = useNuxtApp();
  const route = useRoute();
  const router = useRouter();
  const confirmed = useState<boolean | null>(workspaceConfirmedKey, () => null);
  const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
  const viewer = computed(() => confirmed.value ? member.value?.id : undefined);
  const sessionResolved = ref(import.meta.client && (!nuxtApp.isHydrating || !nuxtApp.payload.serverRendered));
  const sessionUnavailable = computed(() => confirmed.value === true && !viewer.value && sessionResolved.value);
  const data = shallowRef<OrganizationAchievementProgress>();
  const status = ref<number>();
  const pending = ref(false);
  const accessPending = computed(() => confirmed.value === true && isResourceId(id.value) && !status.value
    && (Boolean(viewer.value) || !sessionResolved.value));
  let active: AbortController | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  if (import.meta.client && !sessionResolved.value) {
    // The workspace middleware checks the browser session on the first navigation after hydration.
    const stop = router.afterEach((to, _from, failure) => {
      if (!failure && to.path === route.path) {
        sessionResolved.value = true;
      }
    });
    onScopeDispose(stop);
  }

  function clear() {
    active?.abort();
    active = undefined;
    data.value = undefined;
    status.value = undefined;
    pending.value = false;
  }

  async function refresh() {
    const viewerId = viewer.value;
    const targetId = id.value;
    if (!viewerId || !isResourceId(targetId) || document.hidden || active) {
      return;
    }

    const controller = new AbortController();
    const revision = browserSession?.revision();
    const isCurrent = () => !controller.signal.aborted && browserSession?.revision() === revision
      && viewer.value === viewerId && id.value === targetId;
    active = controller;
    pending.value = true;
    try {
      const progress = await identityRequest<OrganizationAchievementProgress>(`/organizations/${targetId}/achievement-progress`, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      });
      if (!isCurrent()) {
        return;
      }
      if (progress?.viewer_id !== viewerId) {
        recoverSession();
        return;
      }
      if (progress.organization?.id !== targetId) {
        throw new Error('Unexpected organization');
      }
      data.value = progress;
      status.value = 200;
    }
    catch (error) {
      if (!isCurrent()) {
        return;
      }
      data.value = undefined;
      status.value = readFailureStatus(error);
      if (status.value === 401) {
        recoverSession();
      }
    }
    finally {
      if (active === controller) {
        active = undefined;
        pending.value = false;
      }
    }
  }

  function retry() {
    if (!sessionUnavailable.value) {
      void refresh();
      return;
    }

    sessionResolved.value = false;
    const { path, query, hash } = router.currentRoute.value;
    void router.replace({
      path,
      query,
      hash,
      force: true,
    }).catch(() => undefined).finally(() => {
      sessionResolved.value = true;
    });
  }

  function visibility() {
    if (document.hidden) {
      clear();
    }
    else {
      void refresh();
    }
  }

  function resume(event: PageTransitionEvent) {
    if (event.persisted) {
      void refresh();
    }
  }

  onMounted(() => {
    const scope = [id, viewer, () => browserSession?.profile.value] as const;
    watch(scope, clear, { flush: 'sync' });
    watch(scope, refresh, { immediate: true, flush: 'post' });
    window.addEventListener('focus', refresh);
    window.addEventListener('pagehide', clear);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', visibility);
    timer = setInterval(() => {
      if (data.value) {
        void refresh();
      }
    }, 30000);
  });

  onBeforeUnmount(() => {
    clear();
    clearInterval(timer);
    window.removeEventListener('focus', refresh);
    window.removeEventListener('pagehide', clear);
    window.removeEventListener('pageshow', resume);
    document.removeEventListener('visibilitychange', visibility);
  });

  return {
    data,
    status,
    pending,
    accessPending,
    sessionUnavailable,
    retry,
  };
}
