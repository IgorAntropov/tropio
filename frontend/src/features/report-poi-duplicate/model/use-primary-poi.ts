import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue';
import type { Poi } from '@fsd/shared/api/editor';

type ReadPoi = (id: string, signal: AbortSignal, scope: 'global') => Promise<Poi>;

export function usePrimaryPoi(source: () => Poi | undefined, read: ReadPoi) {
  const primary = shallowRef<Poi>();
  const loading = ref(false);
  const issue = ref<'unavailable' | 'retry'>();
  const displayed = computed(() => primary.value ?? source());
  const showingPrimary = computed(() => Boolean(primary.value));
  let request: AbortController | undefined;

  function returnToOriginal() {
    request?.abort();
    request = undefined;
    primary.value = undefined;
    issue.value = undefined;
    loading.value = false;
  }

  watch(() => source()?.poi_id, returnToOriginal, { flush: 'sync' });
  onScopeDispose(returnToOriginal);

  async function readPrimary(refresh: boolean, parentSignal?: AbortSignal): Promise<boolean> {
    const original = source();
    const expected = original?.primary_poi_id;
    if (!original || !expected || request || parentSignal?.aborted || Boolean(primary.value) !== refresh) {
      return false;
    }
    const current = new AbortController();
    const signal = AbortSignal.any([current.signal, AbortSignal.timeout(12_000), ...(parentSignal ? [parentSignal] : [])]);
    request = current;
    loading.value = true;
    issue.value = undefined;
    try {
      const result = await read(expected, signal, 'global');
      signal.throwIfAborted();
      const fresh = await read(original.poi_id, signal, 'global');
      signal.throwIfAborted();
      if (fresh.primary_poi_id !== expected) {
        primary.value = undefined;
        issue.value = 'unavailable';
        return false;
      }
      primary.value = result;
      return true;
    }
    catch (error) {
      if (!current.signal.aborted && !parentSignal?.aborted) {
        const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
        if (status === 404) {
          primary.value = undefined;
        }
        issue.value = status === 404 ? 'unavailable' : 'retry';
      }
      return false;
    }
    finally {
      if (request === current) {
        request = undefined;
        loading.value = false;
      }
    }
  }

  return {
    displayed,
    showingPrimary,
    loading,
    issue,
    openPrimary: () => readPrimary(false),
    refreshPrimary: (signal?: AbortSignal) => readPrimary(true, signal),
    returnToOriginal,
  };
}
