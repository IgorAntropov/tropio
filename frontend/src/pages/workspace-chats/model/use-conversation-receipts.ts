import {
  onScopeDispose,
  ref,
  shallowReactive,
  shallowRef,
  watch,
} from 'vue';
import type { Ref } from 'vue';
import { conversationsApi } from '../../../shared/api/conversations';
import type {
  ConversationMessage,
  ConversationReadersPage,
  ConversationReceiptStatus,
} from '../../../shared/api/conversations';
import { readFailureStatus } from '../../../shared/api/read-failure';

type Inputs = {
  conversationId: Ref<string | null>;
  viewerId: Ref<string | undefined>;
  csrf: Ref<string | undefined>;
  allowed: Ref<boolean>;
  group: Ref<boolean>;
  messages: Ref<readonly ConversationMessage[]>;
  event: Ref<{ conversationId: string } | undefined>;
  onDenied: (id: string, error: unknown) => boolean;
  onMessageDenied: (id: string, error: unknown, signal: AbortSignal) => Promise<boolean>;
};

type Scope = {
  id: string;
  abort: AbortController;
  queued: Set<string>;
  timer?: ReturnType<typeof setTimeout>;
  pending: boolean;
};
type ReaderLoad = { cursor?: string; pages: number };

const batchSize = 50;
const refreshDelay = 35;
const requestTimeout = 10_000;
const rank = { sent: 0, delivered: 1, read: 2 } satisfies Record<ConversationReceiptStatus, number>;

export function useConversationReceipts({ conversationId, viewerId, csrf, allowed, group, messages, event, onDenied, onMessageDenied }: Inputs) {
  const summaries = shallowReactive(new Map<string, ConversationReceiptStatus>());
  const readers = shallowRef<ConversationReadersPage | null>(null);
  const readersState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const readersOpen = ref(false);
  let scope: Scope | undefined;
  let visible = new Set<string>();
  let readerTarget: string | undefined;
  let readerRequest: AbortController | undefined;
  let readerLoad: ReaderLoad = { pages: 1 };
  let readerDepth = 0;
  let readerRefreshQueued = false;
  let readerRefreshTimer: ReturnType<typeof setTimeout> | undefined;

  function record(id: string, status: ConversationReceiptStatus) {
    const previous = summaries.get(id);
    if (previous === undefined || rank[status] > rank[previous]) {
      summaries.set(id, status);
    }
  }

  function enqueue(ids: Iterable<string>) {
    const request = scope;
    if (!request) {
      return;
    }
    for (const id of ids) {
      if (summaries.get(id) !== 'read') {
        request.queued.add(id);
      }
    }
    if (request.queued.size && !request.pending && !request.timer) {
      request.timer = setTimeout(() => {
        request.timer = undefined;
        void refreshStatuses(request);
      }, refreshDelay);
    }
  }

  async function refreshStatuses(request: Scope) {
    request.pending = true;
    while (scope === request && request.queued.size) {
      const batch = [...request.queued].slice(0, batchSize);
      batch.forEach(id => request.queued.delete(id));
      const ids = batch.filter(id => visible.has(id) && summaries.get(id) !== 'read');
      if (!ids.length) {
        continue;
      }
      try {
        const signal = AbortSignal.any([request.abort.signal, AbortSignal.timeout(requestTimeout)]);
        const result = await conversationsApi.receiptStatuses(request.id, ids, signal);
        if (scope === request && !signal.aborted) {
          const requested = new Set(ids);
          for (const row of result.items) {
            if (requested.has(row.message_id) && visible.has(row.message_id)) {
              record(row.message_id, row.status);
            }
          }
        }
      }
      catch (error) {
        if (scope === request && onDenied(request.id, error)) {
          break;
        }
      }
    }
    request.pending = false;
  }

  function clearReaders() {
    readerRequest?.abort();
    clearTimeout(readerRefreshTimer);
    readerRefreshTimer = undefined;
    readerRefreshQueued = false;
    readerRequest = undefined;
    readerLoad = { pages: 1 };
    readerDepth = 0;
    readerTarget = undefined;
    readers.value = null;
    readersState.value = 'idle';
  }

  function scheduleReaderRefresh() {
    if (!readerTarget || !readerRefreshQueued || readerRequest || readerRefreshTimer) {
      return;
    }
    readerRefreshTimer = setTimeout(() => {
      readerRefreshTimer = undefined;
      if (!readerRequest) {
        readerRefreshQueued = false;
        void readPages({ pages: Math.max(1, readerDepth) });
      }
    }, refreshDelay);
  }

  async function readPages(load: ReaderLoad) {
    const request = scope;
    const target = readerTarget;
    if (!request || !target || readerRequest) {
      return;
    }
    const controller = readerRequest = new AbortController();
    const current = () => scope === request && readerRequest === controller && !controller.signal.aborted;
    const signal = AbortSignal.any([request.abort.signal, controller.signal, AbortSignal.timeout(requestTimeout)]);
    readerLoad = load;
    readersState.value = 'loading';
    try {
      let cursor = load.cursor;
      let depth = 0;
      let page: ConversationReadersPage;
      const visited = new Set<string>();
      const items = new Map((cursor ? readers.value?.items : undefined)?.map(item => [item.user_id, item]));
      do {
        if (cursor) {
          visited.add(cursor);
        }
        page = await conversationsApi.messageReaders(request.id, target, cursor, signal);
        signal.throwIfAborted();
        if (!current()) {
          return;
        }
        page.items.forEach(item => items.set(item.user_id, item));
        cursor = page.next_cursor ?? undefined;
        if (cursor && visited.has(cursor)) {
          throw new Error('Repeated message readers cursor');
        }
        depth++;
      } while (cursor && depth < load.pages);
      readerDepth = (load.cursor ? readerDepth : 0) + depth;
      readers.value = { ...page, items: [...items.values()] };
      readersState.value = 'ready';
      if (page.read_count) {
        record(target, 'read');
      }
    }
    catch (error) {
      if (!current()) {
        return;
      }
      const status = readFailureStatus(error);
      if (status === 404 || status === 401) {
        readers.value = null;
        readerDepth = 0;
        readerLoad = { pages: 1 };
        if (await onMessageDenied(request.id, error, signal) || !current()) {
          return;
        }
      }
      readersState.value = 'error';
    }
    finally {
      if (current()) {
        readerRequest = undefined;
        scheduleReaderRefresh();
      }
    }
  }

  function openReaders(id: string) {
    if (scope && group.value && visible.has(id)) {
      clearReaders();
      readerTarget = id;
      readersOpen.value = true;
      void readPages({ pages: 1 });
    }
  }

  async function loadReaders() {
    if (readersState.value === 'error') {
      await readPages(readerLoad);
    }
    else if (readersState.value === 'ready' && readers.value?.next_cursor) {
      await readPages({ cursor: readers.value.next_cursor, pages: 1 });
    }
  }

  function trackMessages() {
    if (!scope) {
      return;
    }
    const next = new Set<string>();
    for (const item of messages.value) {
      if (item.sender_id === viewerId.value) {
        next.add(item.id);
        if (item.receipt_status) {
          record(item.id, item.receipt_status);
        }
      }
    }
    const newlyVisible = [...next].filter(id => !visible.has(id));
    visible = next;
    if (readerTarget && (!group.value || !visible.has(readerTarget))) {
      readersOpen.value = false;
    }
    enqueue(newlyVisible);
  }

  function reset() {
    if (scope) {
      scope.abort.abort();
      clearTimeout(scope.timer);
      scope = undefined;
    }
    visible.clear();
    summaries.clear();
    readersOpen.value = false;
  }

  watch([conversationId, viewerId, csrf, allowed], ([id, viewer, , canRead]) => {
    reset();
    if (id && viewer && canRead) {
      scope = {
        id,
        abort: new AbortController(),
        queued: new Set(),
        pending: false,
      };
      trackMessages();
    }
  }, { flush: 'sync', immediate: true });
  watch([messages, group], trackMessages);
  watch(readersOpen, (open) => {
    if (!open) {
      clearReaders();
    }
  }, { flush: 'sync' });
  watch(event, (change) => {
    if (scope && change?.conversationId === scope.id) {
      enqueue(visible);
      if (readerTarget) {
        readerRefreshQueued = true;
        scheduleReaderRefresh();
      }
    }
  });
  onScopeDispose(() => {
    reset();
    clearReaders();
  });

  return {
    summaries,
    readers,
    readersState,
    readersOpen,
    openReaders,
    loadReaders,
  };
}
