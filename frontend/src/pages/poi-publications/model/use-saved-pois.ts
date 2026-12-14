import {
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { readFailureStatus } from '@fsd/shared/api';
import type { Poi } from '@fsd/shared/api';
import { poiSavesApi } from '@fsd/shared/api/poi-saves';
import {
  readListDepth,
  writeListDepth,
} from '@fsd/shared/navigation';

const pageSize = 20;

export function useSavedPois(active: () => boolean, viewer: () => string | null, fullPath: () => string) {
  const rows = shallowRef<Poi[]>([]);
  const cursor = ref<string | null>(null);
  const loading = ref(true);
  const issue = ref<number>();
  const removing = ref<string>();
  const removalIssue = ref<string>();
  let listRequest: AbortController | undefined;
  let removeRequest: AbortController | undefined;
  let loadedPages = 0;

  function reset() {
    listRequest?.abort();
    removeRequest?.abort();
    listRequest = undefined;
    removeRequest = undefined;
    rows.value = [];
    cursor.value = null;
    loading.value = true;
    issue.value = undefined;
    removing.value = undefined;
    removalIssue.value = undefined;
    loadedPages = 0;
  }

  async function load(append = false) {
    const owner = viewer();
    if (!active() || !owner || listRequest || removeRequest || (append && !cursor.value)) {
      return;
    }
    if (!append) {
      reset();
    }
    const controller = new AbortController();
    listRequest = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(16_000)]);
    const path = fullPath();
    let remaining = append ? 1 : readListDepth(path, owner);
    loading.value = true;
    issue.value = undefined;
    const items = new Map(rows.value.map(poi => [poi.poi_id, poi]));
    try {
      while (remaining > 0) {
        const pages = Math.min(remaining, 5);
        const next = await poiSavesApi.list(signal, cursor.value ?? undefined, pages * pageSize);
        signal.throwIfAborted();
        if (next.next_cursor && next.next_cursor === cursor.value) {
          throw new Error('Saved place cursor did not advance');
        }
        for (const poi of next.items) {
          items.set(poi.poi_id, poi);
        }
        rows.value = [...items.values()];
        cursor.value = next.next_cursor;
        loadedPages += next.next_cursor ? pages : Math.max(1, Math.ceil(next.items.length / pageSize));
        writeListDepth(path, owner, loadedPages);
        if (!next.next_cursor) {
          break;
        }
        remaining -= pages;
      }
    }
    catch (error) {
      if (!controller.signal.aborted) {
        issue.value = readFailureStatus(error);
      }
    }
    finally {
      if (listRequest === controller) {
        listRequest = undefined;
        loading.value = false;
      }
    }
  }

  async function remove(id: string) {
    const owner = viewer();
    if (!active() || !owner || listRequest || removeRequest) {
      return false;
    }
    const controller = new AbortController();
    removeRequest = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
    removing.value = id;
    removalIssue.value = undefined;
    try {
      const state = await poiSavesApi.set(id, false, owner, signal);
      signal.throwIfAborted();
      if (state.saved) {
        throw new Error('Saved place was not removed');
      }
      rows.value = rows.value.filter(poi => poi.poi_id !== id);
      return true;
    }
    catch {
      if (!controller.signal.aborted) {
        removalIssue.value = id;
      }
      return false;
    }
    finally {
      if (removeRequest === controller) {
        removeRequest = undefined;
        removing.value = undefined;
      }
    }
  }

  onMounted(() => {
    watch([active, viewer], () => {
      reset();
      void load();
    }, { immediate: true, flush: 'sync' });
  });
  onBeforeUnmount(reset);

  return {
    rows,
    cursor,
    loading,
    issue,
    removing,
    removalIssue,
    load,
    remove,
  };
}
