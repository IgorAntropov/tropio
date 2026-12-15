import {
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { readFailureStatus } from '@fsd/shared/api';
import { poiCollectionsApi } from '@fsd/shared/api/poi-saves';
import type { PoiCollection } from '@fsd/shared/api/poi-saves';

export function usePoiCollections(active: () => boolean, viewer: () => string | null) {
  const collections = shallowRef<PoiCollection[]>([]);
  const loading = ref(true);
  const issue = ref<number>();
  const pending = ref(false);
  const writeIssue = ref<number>();
  let listRequest: AbortController | undefined;
  let writeRequest: AbortController | undefined;

  function clearWriteIssue() {
    writeIssue.value = undefined;
  }

  function reset() {
    listRequest?.abort();
    writeRequest?.abort();
    listRequest = undefined;
    writeRequest = undefined;
    collections.value = [];
    loading.value = true;
    issue.value = undefined;
    pending.value = false;
    clearWriteIssue();
  }

  async function load() {
    if (!active() || !viewer() || listRequest || writeRequest) {
      return;
    }
    const request = new AbortController();
    listRequest = request;
    loading.value = true;
    issue.value = undefined;
    const items = new Map<string, PoiCollection>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    try {
      do {
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(16_000)]);
        const page = await poiCollectionsApi.list(signal, cursor);
        signal.throwIfAborted();
        for (const item of page.items) {
          items.set(item.collection_id, item);
        }
        collections.value = [...items.values()];
        cursor = page.next_cursor ?? undefined;
        if (cursor && cursors.has(cursor)) {
          throw new Error('Place collection cursor did not advance');
        }
        if (cursor) {
          cursors.add(cursor);
        }
      } while (cursor);
    }
    catch (error) {
      if (!request.signal.aborted) {
        issue.value = readFailureStatus(error);
      }
    }
    finally {
      if (listRequest === request) {
        listRequest = undefined;
        loading.value = false;
      }
    }
  }

  async function write<T>(perform: (owner: string, signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    const owner = viewer();
    if (!active() || !owner || listRequest || writeRequest) {
      return;
    }
    const request = new AbortController();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(16_000)]);
    writeRequest = request;
    pending.value = true;
    clearWriteIssue();
    try {
      const result = await perform(owner, signal);
      signal.throwIfAborted();
      return result;
    }
    catch (error) {
      if (!request.signal.aborted) {
        writeIssue.value = readFailureStatus(error);
      }
    }
    finally {
      if (writeRequest === request) {
        writeRequest = undefined;
        pending.value = false;
      }
    }
  }

  function create(name: string, key: string) {
    return write(async (owner, signal) => {
      const item = await poiCollectionsApi.create(name, key, owner, signal);
      signal.throwIfAborted();
      collections.value = [item, ...collections.value.filter(row => row.collection_id !== item.collection_id)];
      return item;
    });
  }

  function rename(id: string, name: string) {
    return write(async (owner, signal) => {
      const item = await poiCollectionsApi.rename(id, name, owner, signal);
      signal.throwIfAborted();
      collections.value = collections.value.map(row => row.collection_id === id ? item : row);
      return item;
    });
  }

  async function remove(id: string) {
    return Boolean(await write(async (owner, signal) => {
      await poiCollectionsApi.remove(id, owner, signal);
      signal.throwIfAborted();
      collections.value = collections.value.filter(row => row.collection_id !== id);
      return true;
    }));
  }

  async function add(id: string, poiIds: readonly string[]) {
    return Boolean(await write(async (owner, signal) => {
      await poiCollectionsApi.add(id, poiIds, owner, signal);
      return true;
    }));
  }

  async function removePlace(id: string, poiId: string) {
    return Boolean(await write(async (owner, signal) => {
      await poiCollectionsApi.removePlace(id, poiId, owner, signal);
      return true;
    }));
  }

  onMounted(() => {
    watch([active, viewer], () => {
      reset();
      void load();
    }, { immediate: true, flush: 'sync' });
  });
  onBeforeUnmount(reset);

  return {
    collections,
    loading,
    issue,
    pending,
    writeIssue,
    load,
    clearWriteIssue,
    create,
    rename,
    remove,
    add,
    removePlace,
  };
}
