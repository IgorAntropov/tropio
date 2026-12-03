import {
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { readFailureStatus } from '@fsd/shared/api';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';

export function useOrganizationRead<T>(scope: () => string | undefined, read: (scope: string, signal: AbortSignal) => Promise<T>) {
  const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
  const data = shallowRef<T>();
  const loading = ref(true);
  const status = ref<number>();
  let request: AbortController | undefined;
  let currentScope: string | undefined;
  let currentViewer: string | undefined;

  function invalidate(problem?: number) {
    request?.abort();
    data.value = undefined;
    status.value = problem;
    loading.value = !problem;
  }

  function commit(value: T) {
    request?.abort();
    data.value = value;
    status.value = undefined;
    loading.value = false;
  }

  async function load() {
    const id = scope();
    const viewer = member.value?.id;
    request?.abort();
    if (currentScope !== id || currentViewer !== viewer) {
      invalidate();
      currentScope = id;
      currentViewer = viewer;
    }
    if (!viewer || document.hidden) {
      return;
    }
    if (!id) {
      loading.value = false;
      return;
    }
    if (!data.value) {
      status.value = undefined;
      loading.value = true;
    }
    const controller = new AbortController();
    request = controller;
    const { signal } = controller;
    try {
      const result = await read(id, signal);
      if (!signal.aborted && viewer === member.value?.id && scope() === id) {
        data.value = result;
        status.value = undefined;
      }
    }
    catch (error) {
      if (!signal.aborted) {
        const problem = readFailureStatus(error);
        if ([401, 403, 404].includes(problem)) {
          invalidate(problem);
        }
        else if (!data.value) {
          status.value = problem;
        }
      }
    }
    finally {
      if (!signal.aborted) {
        loading.value = false;
      }
    }
  }

  onMounted(() => {
    watch([scope, () => member.value?.id], () => void load(), { immediate: true, flush: 'sync' });
    document.addEventListener('visibilitychange', load);
  });
  onBeforeUnmount(() => {
    request?.abort();
    if (import.meta.client) {
      document.removeEventListener('visibilitychange', load);
    }
  });

  return {
    data,
    loading,
    status,
    load,
    invalidate,
    commit,
  };
}
