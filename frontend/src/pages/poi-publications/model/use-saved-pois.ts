import {
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { readFailureStatus } from '@fsd/shared/api';
import type { Poi } from '@fsd/shared/api';
import {
  poiCollectionsApi,
  poiSavesApi,
} from '@fsd/shared/api/poi-saves';
import type { PoiCollection } from '@fsd/shared/api/poi-saves';
import {
  readListDepth,
  writeListDepth,
} from '@fsd/shared/navigation';

const pageSize = 20;

export function useSavedPois(
  active: () => boolean,
  viewer: () => string | null,
  fullPath?: () => string,
  collectionId: () => string | undefined = () => undefined,
) {
  const rows = shallowRef<Poi[]>([]);
  const collection = shallowRef<PoiCollection>();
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
    collection.value = undefined;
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
    const path = fullPath?.();
    const id = collectionId();
    let remaining = append || !path ? 1 : readListDepth(path, owner);
    loading.value = true;
    issue.value = undefined;
    const items = new Map(rows.value.map(poi => [poi.poi_id, poi]));
    try {
      while (remaining > 0) {
        const pages = Math.min(remaining, 5);
        const after = cursor.value ?? undefined;
        const next = id
          ? await poiCollectionsApi.listPlaces(id, signal, after, pages * pageSize)
          : { ...await poiSavesApi.list(signal, after, pages * pageSize), collection: undefined };
        signal.throwIfAborted();
        if (next.next_cursor && next.next_cursor === cursor.value) {
          throw new Error('Saved place cursor did not advance');
        }
        for (const poi of next.items) {
          items.set(poi.poi_id, poi);
        }
        rows.value = [...items.values()];
        cursor.value = next.next_cursor;
        collection.value = next.collection;
        loadedPages += next.next_cursor ? pages : Math.max(1, Math.ceil(next.items.length / pageSize));
        const currentPath = fullPath?.();
        if (currentPath) {
          writeListDepth(currentPath, owner, loadedPages);
        }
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

  function reload() {
    listRequest?.abort();
    listRequest = undefined;
    return load();
  }

  async function remove(id: string, perform: (owner: string, signal: AbortSignal) => Promise<boolean>) {
    const owner = viewer();
    if (!active() || !owner || listRequest || removeRequest) {
      return false;
    }
    const controller = new AbortController();
    removeRequest = controller;
    const signal = controller.signal;
    removing.value = id;
    removalIssue.value = undefined;
    try {
      const removed = await perform(owner, signal);
      signal.throwIfAborted();
      if (!removed) {
        return false;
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
    watch([active, viewer, collectionId], () => {
      reset();
      void load();
    }, { immediate: true, flush: 'sync' });
    if (fullPath) {
      watch(fullPath, (path) => {
        const owner = viewer();
        if (active() && owner && loadedPages) {
          writeListDepth(path, owner, loadedPages);
        }
      }, { flush: 'post' });
    }
  });
  onBeforeUnmount(reset);

  return {
    rows,
    collection,
    cursor,
    loading,
    issue,
    removing,
    removalIssue,
    load,
    reload,
    remove,
  };
}
