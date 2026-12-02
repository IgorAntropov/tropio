import {
  onScopeDispose,
  shallowRef,
  watch,
} from 'vue';

const settleDelay = 120;
const requestTimeout = 12_000;

export function createConversationUnread(
  viewer: () => string | undefined,
  visible: () => boolean,
  readCount: (signal: AbortSignal) => Promise<{ unread_count: number }>,
) {
  const count = shallowRef<number>();
  let pending: AbortController | undefined;
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  let invalidated = false;

  function cancelRead() {
    pending?.abort();
    pending = undefined;
  }

  async function refresh() {
    if (!viewer() || !visible() || pending || scheduled) {
      return;
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(requestTimeout)]);
    pending = controller;
    try {
      const current = await readCount(signal);
      signal.throwIfAborted();
      count.value = current.unread_count;
    }
    catch {
      if (!controller.signal.aborted) {
        count.value = undefined;
      }
    }
    finally {
      if (pending === controller) {
        pending = undefined;
        if (invalidated) {
          invalidated = false;
          invalidate();
        }
      }
    }
  }

  function invalidate() {
    if (pending) {
      invalidated = true;
      return;
    }
    scheduled ??= setTimeout(() => {
      scheduled = undefined;
      void refresh();
    }, settleDelay);
  }

  function clear() {
    cancelRead();
    clearTimeout(scheduled);
    scheduled = undefined;
    invalidated = false;
    count.value = undefined;
  }

  watch(viewer, () => {
    clear();
    void refresh();
  }, { flush: 'sync' });
  onScopeDispose(clear);
  return { count, refresh, invalidate };
}
