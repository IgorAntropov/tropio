import {
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { poiAuthorSubscriptionsApi } from '@fsd/shared/api/poi-author-subscriptions';
import type { PoiAuthorSubscription } from '@fsd/shared/api/poi-author-subscriptions';
import {
  readListDepth,
  writeListDepth,
} from '@fsd/shared/navigation';

const pageSize = 20;

export function usePlaceAuthorSubscriptions(viewer: () => string | null, fullPath: () => string) {
  const rows = shallowRef<PoiAuthorSubscription[]>([]);
  const cursor = ref<string | null>(null);
  const loading = ref(true);
  const listIssue = ref(false);
  const removing = ref<string>();
  const removalIssue = ref<string>();
  let request: AbortController | undefined;
  let loadedPages = 0;
  let targetDepth = 1;

  function reset() {
    request?.abort();
    request = undefined;
    rows.value = [];
    cursor.value = null;
    loading.value = true;
    listIssue.value = false;
    removing.value = undefined;
    removalIssue.value = undefined;
    loadedPages = 0;
    targetDepth = 1;
  }

  async function load(append = false) {
    const owner = viewer();
    if (!owner || request || (append && !cursor.value)) {
      return;
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(16_000)]);
    request = controller;
    loading.value = true;
    listIssue.value = false;
    if (append) {
      targetDepth = Math.max(targetDepth, loadedPages + 1);
    }
    else if (!loadedPages) {
      targetDepth = readListDepth(fullPath(), owner);
    }
    try {
      while (loadedPages < targetDepth) {
        const pages = Math.min(5, targetDepth - loadedPages);
        const page = await poiAuthorSubscriptionsApi.list(signal, cursor.value ?? undefined, pages * pageSize);
        signal.throwIfAborted();
        if (page.next_cursor && page.next_cursor === cursor.value) {
          throw new Error('Subscription cursor did not advance');
        }
        const unique = new Map(rows.value.map(item => [item.author_id, item]));
        for (const item of page.items) {
          unique.set(item.author_id, item);
        }
        rows.value = [...unique.values()];
        cursor.value = page.next_cursor;
        loadedPages += page.next_cursor ? pages : Math.max(1, Math.ceil(page.items.length / pageSize));
        if (!page.next_cursor) {
          break;
        }
      }
      writeListDepth(fullPath(), owner, loadedPages);
    }
    catch {
      if (!controller.signal.aborted) {
        listIssue.value = true;
      }
    }
    finally {
      if (request === controller) {
        request = undefined;
        loading.value = false;
      }
    }
  }

  async function remove(authorId: string) {
    const owner = viewer();
    if (!owner || request) {
      return false;
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
    request = controller;
    removing.value = authorId;
    removalIssue.value = undefined;
    try {
      const result = await poiAuthorSubscriptionsApi.set(authorId, false, owner, signal);
      signal.throwIfAborted();
      if (result.subscribed) {
        throw new Error('Subscription remains active');
      }
      rows.value = rows.value.filter(item => item.author_id !== authorId);
      return true;
    }
    catch {
      if (!controller.signal.aborted) {
        removalIssue.value = authorId;
      }
      return false;
    }
    finally {
      if (request === controller) {
        request = undefined;
        removing.value = undefined;
      }
    }
  }

  onMounted(() => {
    watch(viewer, () => {
      reset();
      void load();
    }, { immediate: true, flush: 'sync' });
  });
  onBeforeUnmount(reset);

  return {
    rows,
    cursor,
    loading,
    listIssue,
    removing,
    removalIssue,
    load,
    remove,
  };
}
