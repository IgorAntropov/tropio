import {
  onScopeDispose,
  ref,
  shallowReactive,
  shallowRef,
  watch,
} from 'vue';
import type { Ref } from 'vue';
import { conversationsApi } from '../../../shared/api/conversations';
import { readFailureStatus } from '../../../shared/api/read-failure';

export type ReactionSummary = Awaited<ReturnType<typeof conversationsApi.updateReaction>>;
type ReactionPerson = Awaited<ReturnType<typeof conversationsApi.reactionPeople>>['items'][number];
type Scope = { id: string; abort: AbortController };
type Inputs = {
  conversationId: Ref<string | null>;
  viewerId: Ref<string | undefined>;
  csrf: Ref<string | undefined>;
  allowed: Ref<boolean>;
  canSend: Ref<boolean>;
  messageIds: Ref<string[]>;
  event: Ref<{ conversationId: string; messageId?: string } | undefined>;
  onDenied: (id: string, error: unknown, signal: AbortSignal) => Promise<boolean>;
};

const batchSize = 100;
const refreshDelay = 35;

function signalFor(controller: AbortController) {
  return AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
}

export function useConversationReactions({
  conversationId, viewerId, csrf, allowed, canSend, messageIds, event, onDenied,
}: Inputs) {
  const summaries = shallowReactive(new Map<string, ReactionSummary>());
  const pending = shallowReactive(new Set<string>());
  const syncError = ref(false);
  const writeError = ref(false);
  const peopleOpen = ref(false);
  const people = shallowRef<ReactionPerson[]>([]);
  const peopleState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const peopleCursor = ref<string | null>(null);
  const requested = new Set<string>();
  const revisions = new Map<string, number>();
  let scope: Scope | undefined;
  let queued = new Set<string>();
  let draining: Scope | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let peopleTarget: string | undefined;
  let peopleRequest: AbortController | undefined;

  function current(request: Scope) {
    return request === scope && !request.abort.signal.aborted;
  }

  function revision(id: string) {
    return revisions.get(id) ?? 0;
  }

  function invalidate(id: string) {
    revisions.set(id, revision(id) + 1);
  }

  function retry() {
    writeError.value = false;
    enqueue(messageIds.value);
  }

  function enqueue(ids: readonly string[]) {
    if (!scope) {
      return;
    }
    for (const id of ids) {
      queued.add(id);
    }
    if (queued.size && !draining && !refreshTimer) {
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        void drain();
      }, refreshDelay);
    }
  }

  async function readBatch(request: Scope, ids: string[]): Promise<boolean> {
    const versions = new Map(ids.map(id => [id, revision(id)]));
    try {
      const result = await conversationsApi.reactions(request.id, ids, signalFor(request.abort));
      if (!current(request)) {
        return false;
      }
      for (const row of result.items) {
        const id = row.message_id;
        if (versions.get(id) === revision(id) && !pending.has(id) && requested.has(id)) {
          summaries.set(id, row);
        }
      }
      return true;
    }
    catch (error) {
      if (!current(request)
        || await onDenied(request.id, error, signalFor(request.abort))
        || !current(request)) {
        return false;
      }
      if (readFailureStatus(error) === 404) {
        if (ids.length > 1) {
          const midpoint = Math.ceil(ids.length / 2);
          const first = await readBatch(request, ids.slice(0, midpoint));
          return await readBatch(request, ids.slice(midpoint)) && first;
        }
        summaries.delete(ids[0]!);
        return true;
      }
      return false;
    }
  }

  async function drain() {
    const request = scope;
    if (!request || draining) {
      return;
    }
    draining = request;
    let successful = true;
    while (current(request) && queued.size) {
      const batch = [...queued].slice(0, batchSize);
      for (const id of batch) {
        queued.delete(id);
      }
      const ids = batch.filter(id => !pending.has(id));
      if (ids.length) {
        successful = await readBatch(request, ids) && successful;
      }
    }
    if (current(request)) {
      syncError.value = !successful;
      draining = undefined;
    }
  }

  async function toggle(id: string, emoji: string) {
    const request = scope;
    const token = csrf.value;
    if (!request || !token || !canSend.value || pending.has(id)) {
      return;
    }
    writeError.value = false;
    pending.add(id);
    invalidate(id);
    try {
      const currentSummary = summaries.get(id)
        ?? (await conversationsApi.reactions(request.id, [id], signalFor(request.abort))).items.find(row => row.message_id === id);
      if (!current(request) || !canSend.value) {
        return;
      }
      const choice = currentSummary?.own_emoji === emoji ? null : emoji;
      const updated = await conversationsApi.updateReaction(request.id, id, choice, token, signalFor(request.abort));
      if (current(request)) {
        summaries.set(id, updated);
      }
    }
    catch (error) {
      if (current(request) && !await onDenied(request.id, error, signalFor(request.abort)) && current(request)) {
        writeError.value = true;
      }
    }
    finally {
      if (current(request)) {
        pending.delete(id);
        enqueue([id]);
        if (peopleOpen.value && peopleTarget === id) {
          void loadPeople(true);
        }
      }
    }
  }

  function clearPeople() {
    peopleRequest?.abort();
    peopleTarget = undefined;
    people.value = [];
    peopleCursor.value = null;
    peopleState.value = 'idle';
  }

  async function loadPeople(restart = false) {
    const request = scope;
    const target = peopleTarget;
    if (!request || !target || (!restart && peopleState.value === 'loading')) {
      return;
    }
    peopleRequest?.abort();
    const controller = peopleRequest = new AbortController();
    const signal = AbortSignal.any([request.abort.signal, signalFor(controller)]);
    if (restart) {
      peopleCursor.value = null;
    }
    const cursor = peopleCursor.value ?? undefined;
    peopleState.value = 'loading';
    try {
      const page = await conversationsApi.reactionPeople(request.id, target, { cursor }, signal);
      if (current(request) && !controller.signal.aborted && target === peopleTarget) {
        if (page.next_cursor && cursor === page.next_cursor) {
          throw new Error('Unchanged reaction people cursor');
        }
        const byUser = new Map(cursor ? people.value.map(person => [person.user_id, person]) : []);
        page.items.forEach(person => byUser.set(person.user_id, person));
        people.value = [...byUser.values()];
        peopleCursor.value = page.next_cursor;
        peopleState.value = 'ready';
      }
    }
    catch (error) {
      if (current(request) && !controller.signal.aborted
        && !await onDenied(request.id, error, signalFor(controller)) && current(request) && !controller.signal.aborted) {
        peopleState.value = 'error';
      }
    }
  }

  function openPeople(messageId: string) {
    if (scope) {
      clearPeople();
      peopleTarget = messageId;
      peopleOpen.value = true;
      void loadPeople(true);
    }
  }

  function reset() {
    scope?.abort.abort();
    scope = undefined;
    clearTimeout(refreshTimer);
    refreshTimer = undefined;
    queued = new Set();
    draining = undefined;
    revisions.clear();
    requested.clear();
    summaries.clear();
    pending.clear();
    syncError.value = false;
    writeError.value = false;
    peopleOpen.value = false;
    clearPeople();
  }

  watch([conversationId, viewerId, allowed], ([id, viewer, readable]) => {
    reset();
    if (id && viewer && readable) {
      scope = { id, abort: new AbortController() };
      messageIds.value.forEach(messageId => requested.add(messageId));
      enqueue(messageIds.value);
    }
  }, { immediate: true, flush: 'sync' });
  watch(messageIds, (ids) => {
    if (!scope) {
      return;
    }
    const next = new Set(ids);
    for (const id of requested) {
      if (!next.has(id)) {
        requested.delete(id);
        queued.delete(id);
        summaries.delete(id);
        revisions.delete(id);
      }
    }
    const added = ids.filter(id => !requested.has(id));
    added.forEach(id => requested.add(id));
    enqueue(added);
  });
  watch(event, (changed) => {
    if (!changed || scope?.id !== changed.conversationId) {
      return;
    }
    const { messageId } = changed;
    if (messageId && !requested.has(messageId)) {
      return;
    }
    const ids = messageId ? [messageId] : messageIds.value;
    ids.forEach(invalidate);
    enqueue(ids);
    if (peopleOpen.value && (!messageId || peopleTarget === messageId)) {
      void loadPeople(true);
    }
  }, { flush: 'sync' });
  watch(peopleOpen, (open) => {
    if (!open) {
      clearPeople();
    }
  });
  onScopeDispose(reset);

  return {
    summaries,
    pending,
    syncError,
    writeError,
    retry,
    toggle,
    openPeople,
    peopleOpen,
    people,
    peopleState,
    peopleCursor,
    loadPeople,
  };
}
