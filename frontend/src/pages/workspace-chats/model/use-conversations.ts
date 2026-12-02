import {
  computed,
  onMounted,
  onScopeDispose,
  ref,
  shallowReactive,
  shallowRef,
  watch,
} from 'vue';
import type { Ref } from 'vue';
import {
  conversationsApi,
  conversationUnreadChanges,
} from '../../../shared/api/conversations';
import type {
  ConversationMessage,
  ConversationMessagePage,
  ConversationSummary,
} from '../../../shared/api/conversations';
import {
  canRetryRead,
  readFailureStatus,
} from '../../../shared/api/read-failure';
import { validChatAttachments } from './chat-attachments';
import type {
  AttachmentSelection,
  ChatFile,
} from './chat-attachments';
import type { CapturedChatRecording } from './chat-recording';
import { createConversationDelivery } from './conversation-delivery';
import type { ConversationQuote } from './conversation-interactions';

type Inputs = {
  conversationId: Ref<string | null>;
  viewerId: Ref<string | undefined>;
  csrf: Ref<string | undefined>;
  listQuery?: Ref<string>;
  listUnreadOnly?: Ref<boolean>;
};
type Draft = { text: string; reply?: ConversationQuote };
export type OutgoingFile = ChatFile & {
  status: 'queued' | 'uploading' | 'processing' | 'ready' | 'failed';
  loaded: number;
  invalid?: boolean;
};
export type OutgoingAttachments = Omit<AttachmentSelection, 'files'> & {
  files: OutgoingFile[];
  editable: boolean;
  cancelled?: boolean;
};
export type Outgoing = Draft & {
  media?: CapturedChatRecording & { id: string };
  attachmentBatch?: OutgoingAttachments;
  clientId: string;
  createdAt: string;
  state: 'pending' | 'failed';
};
type Socket = Pick<WebSocket, 'addEventListener' | 'readyState' | 'send' | 'close'>;
type Browser = { start: (run: () => void) => void; socket: () => Socket };
type Scope = { id: string; abort: AbortController };
type LoadMode = 'initial' | 'more' | 'catch-up';

const browser: Browser = {
  start: onMounted,
  socket: () => {
    const url = new URL('/api/v1/conversations/socket', window.location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return new WebSocket(url);
  },
};

const maxListSubscriptions = 31;
const requestTimeout = 10_000;
const readDelay = 180;
const readRetryDelay = 900;
const liveLedgerLimit = 256;
const listRefreshInterval = 30_000;

function comparePosition(a?: string | null, b?: string | null) {
  const x = BigInt(a ?? 0);
  const y = BigInt(b ?? 0);
  return x < y ? -1 : Number(x > y);
}

function normalizedActivity(timestamp: string) {
  return timestamp.replace(/\.(\d+)Z$/, (_, fraction: string) => '.' + fraction.padEnd(6, '0') + 'Z');
}

function isMessage(value: unknown): value is ConversationMessage {
  return typeof value === 'object' && value !== null
    && 'id' in value && typeof value.id === 'string'
    && 'sender_id' in value && typeof value.sender_id === 'string'
    && 'text' in value && typeof value.text === 'string'
    && 'created_at' in value && typeof value.created_at === 'string' && Number.isFinite(Date.parse(value.created_at))
    && 'position' in value && typeof value.position === 'string' && /^[1-9]\d{0,18}$/.test(value.position)
    && (!('client_message_id' in value) || typeof value.client_message_id === 'string')
    && (!('reply_to' in value) || isQuote(value.reply_to))
    && (!('media' in value) || (isMedia(value.media) && !('attachments' in value) && !('location' in value)))
    && validChatAttachments(value);
}

function isMedia(value: unknown) {
  return typeof value === 'object' && value !== null
    && 'id' in value && typeof value.id === 'string'
    && 'kind' in value && (value.kind === 'voice' || value.kind === 'video')
    && 'duration_ms' in value && typeof value.duration_ms === 'number' && Number.isFinite(value.duration_ms)
    && value.duration_ms > 0
    && (!('waveform' in value) || (Array.isArray(value.waveform) && value.waveform.every(Number.isFinite)))
    && (!('listened' in value) || typeof value.listened === 'boolean');
}

function isQuote(value: unknown): value is ConversationQuote {
  return typeof value === 'object' && value !== null
    && 'message_id' in value && typeof value.message_id === 'string'
    && 'sender_id' in value && typeof value.sender_id === 'string'
    && 'text' in value && typeof value.text === 'string';
}

function signalFor(controller: AbortController) {
  return AbortSignal.any([controller.signal, AbortSignal.timeout(requestTimeout)]);
}

export function useConversations({ conversationId, viewerId, csrf, listQuery = ref(''), listUnreadOnly = ref(false) }: Inputs, runtime = browser) {
  const summaries = shallowRef<ConversationSummary[]>([]);
  const listState = ref<'loading' | 'ready' | 'error'>('loading');
  const groupsUnavailable = ref(false);
  const nextListCursor = ref<string | null>(null);
  const listMorePending = ref(false);
  const listMoreError = ref(false);
  const conversation = shallowRef<ConversationSummary | null>(null);
  const history = shallowRef<ConversationMessage[]>([]);
  const historyState = ref<'loading' | 'ready' | 'error' | 'revoked'>('loading');
  const authors = shallowRef<ConversationMessagePage['authors']>({});
  const readPosition = ref<string | null>(null);
  const nextHistoryCursor = ref<string | null>(null);
  const historyMorePending = ref(false);
  const historyMoreError = ref(false);
  const historySyncError = ref(false);
  const connection = ref<'connecting' | 'online' | 'reconnecting'>('connecting');
  const available = ref(false);
  const sessionAllowed = ref(true);
  const searchQuery = computed(() => listQuery.value.trim());
  const searchUnread = computed(() => Boolean(searchQuery.value) && listUnreadOnly.value);
  const selectedId = computed(() => conversationId.value?.toLowerCase() ?? null);
  const drafts = shallowRef(new Map<string, Draft>());
  const attempts = shallowRef(new Map<string, Outgoing[]>());
  const mediaListened = shallowRef(new Set<string>());
  const pendingListened = new Map<string, Scope>();
  const attachmentUploads = new Map<string, AbortController>();
  const reactionEvent = shallowRef<{ conversationId: string; messageId?: string }>();
  const receiptEvent = shallowRef<{ conversationId: string }>();
  const delivery = createConversationDelivery(() => ({ viewer: viewerId.value, token: csrf.value }), reportRestrictedRead);
  const activeDraft = computed(() => available.value && historyState.value !== 'revoked' && selectedId.value
    ? drafts.value.get(selectedId.value)
    : undefined);

  function updateDraft(change: Partial<Draft>) {
    const id = selectedId.value;
    if (available.value && id && historyState.value !== 'revoked') {
      drafts.value = new Map(drafts.value).set(id, { text: '', ...activeDraft.value, ...change });
    }
  }

  const draft = computed({
    get: () => activeDraft.value?.text ?? '',
    set: (text: string) => updateDraft({ text }),
  });
  const replyDraft = computed({
    get: () => activeDraft.value?.reply,
    set: (reply: ConversationQuote | undefined) => updateDraft({ reply }),
  });
  const outgoing = computed(() => attempts.value.get(selectedId.value ?? '') ?? []);
  const permissions = shallowReactive(new Map<string, boolean | null>());
  const canSend = computed(() => historyState.value === 'ready' && !historySyncError.value && connection.value === 'online'
    && selectedId.value !== null && permissions.get(selectedId.value) === true
    && conversation.value?.can_send === true && Boolean(csrf.value));

  const subscriptions = new Set<string>();
  const awaitingAccess = new Set<string>();
  let refreshAfterAccess = false;
  const denied = new Set<string>();
  const revocations = new Map<string, number>();
  let accessRevision = 0;
  const liveMessages = new Map<string, Map<string, ConversationMessage>>();
  const serverPositions = new Map<string, string>();
  const readCountPositions = new Map<string, string>();
  let active: Scope | undefined;
  let listRequest: AbortController | undefined;
  let listSearchTimer: ReturnType<typeof setTimeout> | undefined;
  let historyRequest: AbortController | undefined;
  let historySettled = Promise.resolve();
  let restBoundary: ConversationMessage | undefined;
  let listDepth = 0;
  let socket: Socket | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let listRefreshTimer: ReturnType<typeof setInterval> | undefined;
  let readTimer: ReturnType<typeof setTimeout> | undefined;
  let authorTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectDelay = 1000;
  let running = false;
  let readPending = false;
  let visible: ConversationMessage | undefined;
  let retriedRead: string | undefined;

  function setAttempts(id: string, value: Outgoing[]) {
    const map = new Map(attempts.value);
    if (value.length) {
      map.set(id, value);
    }
    else {
      map.delete(id);
    }
    attempts.value = map;
  }

  function changeAttempt(id: string, command: string, change: (item: Outgoing) => Outgoing) {
    const items = attempts.value.get(id);
    if (items?.some(item => item.clientId === command)) {
      setAttempts(id, items.map(item => item.clientId === command ? change(item) : item));
    }
  }

  function clearAttachmentAttempts(id: string) {
    const items = attempts.value.get(id) ?? [];
    for (const item of items) {
      if (item.attachmentBatch) {
        attachmentUploads.get(item.clientId)?.abort();
      }
    }
    setAttempts(id, items.filter(item => !item.attachmentBatch));
  }

  function sortSummaries(rows: ConversationSummary[]) {
    return rows.sort((a, b) => normalizedActivity(b.activity_at).localeCompare(normalizedActivity(a.activity_at))
      || b.id.localeCompare(a.id));
  }

  function syncSubscriptions() {
    const current = socket;
    if (current?.readyState !== 1) {
      return;
    }
    const wanted = new Set<string>();
    if (selectedId.value && !denied.has(selectedId.value)) {
      wanted.add(selectedId.value);
    }
    for (const row of summaries.value.slice(0, maxListSubscriptions)) {
      wanted.add(row.id);
    }
    for (const id of subscriptions) {
      if (!wanted.has(id)) {
        current.send(JSON.stringify({ type: 'unsubscribe', conversation_id: id }));
        subscriptions.delete(id);
        awaitingAccess.delete(id);
        permissions.delete(id);
        liveMessages.delete(id);
      }
    }
    for (const id of wanted) {
      if (!subscriptions.has(id)) {
        current.send(JSON.stringify({ type: 'subscribe', conversation_id: id }));
        subscriptions.add(id);
        awaitingAccess.add(id);
        refreshAfterAccess = true;
      }
    }
  }

  function updateSummary(id: string, update: (row: ConversationSummary) => ConversationSummary) {
    if (conversation.value?.id === id) {
      conversation.value = update(conversation.value);
    }
    if (summaries.value.some(row => row.id === id)) {
      summaries.value = sortSummaries(summaries.value.map(row => row.id === id ? update(row) : row));
      syncSubscriptions();
    }
  }

  function stopHistory() {
    if (active) {
      clearAttachmentAttempts(active.id);
      const current = attempts.value.get(active.id) ?? [];
      if (current.some(item => item.media && item.state === 'pending')) {
        setAttempts(active.id, current.map(item => item.media && item.state === 'pending' ? { ...item, state: 'failed' } : item));
      }
      active.abort.abort();
    }
    historyRequest?.abort();
    historyRequest = undefined;
    clearTimeout(readTimer);
    clearTimeout(authorTimer);
    readPending = false;
    visible = undefined;
    retriedRead = undefined;
    historyMorePending.value = false;
    historyMoreError.value = false;
  }

  function clearHistory() {
    mediaListened.value = new Set();
    pendingListened.clear();
    conversation.value = null;
    history.value = [];
    restBoundary = undefined;
    authors.value = {};
    readPosition.value = null;
    nextHistoryCursor.value = null;
    historySyncError.value = false;
  }

  function revoke(id: string) {
    denied.add(id);
    revocations.set(id, ++accessRevision);
    permissions.delete(id);
    delivery.clear(id);
    liveMessages.delete(id);
    serverPositions.delete(id);
    readCountPositions.delete(id);
    const remaining = new Map(drafts.value);
    remaining.delete(id);
    drafts.value = remaining;
    clearAttachmentAttempts(id);
    setAttempts(id, []);
    if (active?.id === id) {
      stopHistory();
      clearHistory();
      historyState.value = 'revoked';
    }
    summaries.value = summaries.value.filter(row => row.id !== id);
    syncSubscriptions();
    conversationUnreadChanges.dispatchEvent(new Event('change'));
  }

  function applySummary(row: ConversationSummary, previous?: ConversationSummary) {
    const freshRead = comparePosition(row.read_position, previous?.read_position) >= 0;
    const read = freshRead ? row.read_position : previous!.read_position;
    const lastPosition = row.last_message?.position;
    if (lastPosition && comparePosition(lastPosition, serverPositions.get(row.id)) > 0) {
      serverPositions.set(row.id, lastPosition);
    }
    const later = [...(liveMessages.get(row.id)?.values() ?? [])]
      .filter(message => comparePosition(message.position, lastPosition) > 0)
      .sort((a, b) => comparePosition(a.position, b.position));
    const last = later.at(-1);
    const previousIsNewer = comparePosition(previous?.last_message?.position, last?.position ?? lastPosition) > 0;
    const freshCount = freshRead && !previousIsNewer && comparePosition(lastPosition, readCountPositions.get(row.id)) >= 0;
    if (freshCount && lastPosition) {
      readCountPositions.set(row.id, lastPosition);
    }
    const unread = later.filter(message => comparePosition(message.position, read) > 0 && message.sender_id !== viewerId.value).length;
    return {
      ...row,
      can_send: permissions.has(row.id) ? permissions.get(row.id)! : row.can_send,
      last_message: previousIsNewer ? previous!.last_message : last ?? row.last_message,
      activity_at: previousIsNewer ? previous!.activity_at : last?.created_at ?? row.activity_at,
      unread_count: freshCount ? row.unread_count + unread : previous?.unread_count ?? row.unread_count,
      read_position: read,
    };
  }

  async function loadList(mode: LoadMode) {
    if (!running || !sessionAllowed.value || !viewerId.value || listSearchTimer
      || (mode === 'more' && (!nextListCursor.value || listMorePending.value || listState.value !== 'ready'))) {
      return;
    }
    const q = searchQuery.value;
    const unread_only = searchUnread.value;
    const token = csrf.value;
    if (q && !token) {
      return;
    }
    listRequest?.abort();
    const controller = listRequest = new AbortController();
    const signal = signalFor(controller);
    const revision = accessRevision;
    const more = mode === 'more';
    let cursor = more ? nextListCursor.value : null;
    const rows = new Map<string, ConversationSummary>();
    const depth = mode === 'catch-up' ? Math.max(1, listDepth) : 1;
    let loaded = 0;
    let unavailable = false;
    listMorePending.value = more;
    listMoreError.value = false;
    if (mode === 'initial') {
      listState.value = 'loading';
    }
    try {
      do {
        const page = q && token
          ? await conversationsApi.searchList({ q, unread_only, cursor: cursor ?? undefined }, token, signal)
          : await conversationsApi.list(cursor ?? undefined, signal);
        signal.throwIfAborted();
        for (const row of page.items) {
          rows.set(row.id, row);
        }
        unavailable ||= page.groups_unavailable === true;
        if (cursor && cursor === page.next_cursor) {
          throw new Error('Unchanged conversation list cursor');
        }
        cursor = page.next_cursor;
        loaded++;
      } while (cursor && loaded < depth);
      const previous = new Map(summaries.value.map(row => [row.id, row]));
      const merged = more ? new Map(previous) : new Map<string, ConversationSummary>();
      let restoredActive = false;
      for (const row of rows.values()) {
        if ((revocations.get(row.id) ?? 0) > revision) {
          const restored = previous.get(row.id);
          if (restored) {
            merged.set(restored.id, restored);
          }
          continue;
        }
        if (denied.delete(row.id)) {
          restoredActive ||= row.id === active?.id && active.abort.signal.aborted;
        }
        merged.set(row.id, applySummary(row, previous.get(row.id)));
      }
      summaries.value = sortSummaries([...merged.values()]);
      const current = conversation.value && rows.get(conversation.value.id);
      if (current && (revocations.get(current.id) ?? 0) <= revision && !denied.has(current.id)) {
        conversation.value = applySummary(current, conversation.value ?? undefined);
        advanceReadPosition(conversation.value.read_position);
      }
      nextListCursor.value = cursor;
      listDepth = more ? listDepth + loaded : loaded;
      groupsUnavailable.value = unavailable || (more && groupsUnavailable.value);
      listState.value = 'ready';
      if (restoredActive) {
        openRoute();
      }
      syncSubscriptions();
    }
    catch (error) {
      if (!controller.signal.aborted) {
        if (readFailureStatus(error) === 401) {
          denySession();
        }
        else if (more) {
          listMoreError.value = true;
        }
        else if (listState.value !== 'ready') {
          listState.value = 'error';
        }
      }
    }
    finally {
      if (listRequest === controller) {
        listRequest = undefined;
        if (!controller.signal.aborted) {
          listMorePending.value = false;
        }
      }
    }
  }

  function refreshVisibleList() {
    if (document.visibilityState === 'visible' && !listRequest) {
      void loadList('catch-up');
    }
  }

  function mergeMessages(id: string, items: ConversationMessage[]) {
    const byId = new Map(history.value.map(item => [item.id, item]));
    const acknowledged = new Set<string>();
    for (const item of items) {
      byId.set(item.id, item);
      if (item.sender_id === viewerId.value && item.client_message_id) {
        acknowledged.add(item.client_message_id);
      }
    }
    if (acknowledged.size) {
      setAttempts(id, (attempts.value.get(id) ?? []).filter(item => !acknowledged.has(item.clientId)));
    }
    history.value = [...byId.values()].sort((a, b) => comparePosition(a.position, b.position));
  }

  function advanceReadPosition(position: string | null) {
    if (comparePosition(position, readPosition.value) > 0) {
      readPosition.value = position;
    }
  }

  async function loadHistory(mode: LoadMode) {
    const scope = active;
    const more = mode === 'more';
    if (!scope || scope.abort.signal.aborted
      || (more && (!nextHistoryCursor.value || historyMorePending.value || historyState.value !== 'ready'))) {
      return;
    }
    while (mode !== 'initial' && historyRequest) {
      await historySettled;
      if (scope !== active || scope.abort.signal.aborted) {
        return;
      }
    }
    if (more && !nextHistoryCursor.value) {
      return;
    }
    historyRequest?.abort();
    const controller = historyRequest = new AbortController();
    const signal = AbortSignal.any([scope.abort.signal, signalFor(controller)]);
    const { id } = scope;
    const boundary = more ? undefined : restBoundary;
    let cursor = more ? nextHistoryCursor.value : null;
    const oldCursor = nextHistoryCursor.value;
    historyMorePending.value = more;
    historyMoreError.value = false;
    if (mode === 'initial') {
      historyState.value = 'loading';
    }
    let settle!: () => void;
    historySettled = new Promise<void>(resolve => settle = resolve);
    try {
      const header = more ? undefined : await conversationsApi.get(id, signal);
      signal.throwIfAborted();
      const items: ConversationMessage[] = [];
      const names: ConversationMessagePage['authors'] = {};
      let position = header?.read_position ?? null;
      let overlapped = false;
      do {
        const page = await conversationsApi.history(id, cursor ?? undefined, signal);
        signal.throwIfAborted();
        if (cursor && cursor === page.next_cursor) {
          throw new Error('Unchanged conversation history cursor');
        }
        cursor = page.next_cursor;
        items.push(...page.items);
        Object.assign(names, page.authors);
        if (comparePosition(page.read_position, position) > 0) {
          position = page.read_position;
        }
        overlapped = Boolean(boundary && page.items.some(item => item.id === boundary.id));
      } while (boundary && cursor && !overlapped);

      if (header) {
        denied.delete(id);
        conversation.value = applySummary(header, conversation.value ?? undefined);
        updateSummary(id, row => row.id === header.id ? applySummary(header, row) : row);
      }
      advanceReadPosition(position);
      authors.value = { ...authors.value, ...names };
      mergeMessages(id, items);
      acceptHistory(id, items);
      if (!more) {
        historySyncError.value = false;
        for (const item of items) {
          if (comparePosition(item.position, restBoundary?.position) > 0) {
            restBoundary = item;
          }
        }
      }
      nextHistoryCursor.value = overlapped ? oldCursor : cursor;
      historyState.value = 'ready';
      syncSubscriptions();
    }
    catch (error) {
      if (!controller.signal.aborted && !scope.abort.signal.aborted) {
        if (reportRestrictedRead(id, error)) {
          return;
        }
        if (more) {
          historyMoreError.value = true;
        }
        else if (historyState.value !== 'ready') {
          historyState.value = 'error';
        }
        else if (mode === 'catch-up') {
          historySyncError.value = true;
        }
      }
    }
    finally {
      if (historyRequest === controller) {
        historyRequest = undefined;
        historyMorePending.value = false;
      }
      settle();
    }
  }

  function openRoute() {
    const oldId = active?.id;
    stopHistory();
    if (oldId) {
      setAttempts(oldId, (attempts.value.get(oldId) ?? []).map(item => ({ ...item, state: 'failed' })));
    }
    clearHistory();
    const id = selectedId.value;
    active = running && sessionAllowed.value && id && viewerId.value ? { id, abort: new AbortController() } : undefined;
    available.value = Boolean(active);
    historyState.value = sessionAllowed.value ? 'loading' : 'revoked';
    if (active) {
      void loadHistory('initial');
    }
    syncSubscriptions();
  }

  async function reloadHistory() {
    if (historyState.value === 'revoked' && selectedId.value) {
      openRoute();
      await historySettled;
      return;
    }
    await loadHistory(historySyncError.value ? 'catch-up' : 'initial');
  }

  function recordLive(id: string, item: ConversationMessage) {
    if (comparePosition(item.position, serverPositions.get(id)) <= 0) {
      return;
    }
    const live = liveMessages.get(id) ?? new Map<string, ConversationMessage>();
    if (live.has(item.id)) {
      return;
    }
    live.set(item.id, item);
    if (live.size > liveLedgerLimit) {
      live.delete(live.keys().next().value!);
    }
    liveMessages.set(id, live);
    updateSummary(id, (summary) => {
      const newer = comparePosition(item.position, summary.last_message?.position) > 0;
      return {
        ...summary,
        activity_at: newer ? item.created_at : summary.activity_at,
        last_message: newer ? item : summary.last_message,
        unread_count: summary.unread_count + Number(item.sender_id !== viewerId.value
          && comparePosition(item.position, readCountPositions.get(id)) > 0
          && comparePosition(item.position, summary.read_position) > 0),
      };
    });
  }

  function accessChanged(id: string, canRead: boolean, canWrite: boolean | null) {
    if (!canRead) {
      revoke(id);
      return;
    }
    permissions.set(id, canWrite);
    if (canWrite === false) {
      clearAttachmentAttempts(id);
      setAttempts(id, (attempts.value.get(id) ?? []).filter(item => !item.media));
    }
    updateSummary(id, row => ({ ...row, can_send: canWrite }));
  }

  function acceptHistory(id: string, items: readonly ConversationMessage[]) {
    if (active?.id === id && !active.abort.signal.aborted && !denied.has(id)) {
      delivery.accept(id, items);
    }
  }

  function refreshMissingAuthors(item: ConversationMessage) {
    const missing = (id: string) => id !== viewerId.value && !authors.value[id];
    if (missing(item.sender_id) || (item.reply_to && missing(item.reply_to.sender_id))) {
      clearTimeout(authorTimer);
      authorTimer = setTimeout(() => {
        void loadHistory('catch-up');
      }, readDelay);
    }
  }

  function onMessage(data: unknown) {
    if (typeof data !== 'string') {
      return;
    }
    let event: unknown;
    try {
      event = JSON.parse(data);
    }
    catch {
      return;
    }
    if (typeof event !== 'object' || event === null
      || !('type' in event) || !('conversation_id' in event) || typeof event.conversation_id !== 'string') {
      return;
    }
    const id = event.conversation_id;
    if (!subscriptions.has(id)) {
      return;
    }
    if (event.type === 'access.changed' && 'can_read' in event && typeof event.can_read === 'boolean'
      && 'can_send' in event && (event.can_send === null || typeof event.can_send === 'boolean')) {
      const firstAccess = awaitingAccess.delete(id);
      accessChanged(id, event.can_read, event.can_send);
      if (firstAccess && event.can_read && active?.id === id) {
        reactionEvent.value = { conversationId: id };
        receiptEvent.value = { conversationId: id };
        void loadHistory('catch-up');
      }
      if (refreshAfterAccess && awaitingAccess.size === 0) {
        refreshAfterAccess = false;
        void loadList('catch-up');
      }
    }
    if (event.type === 'message.created' && permissions.has(id) && !denied.has(id)
      && 'message' in event && isMessage(event.message)) {
      const item = event.message;
      recordLive(id, item);
      delivery.accept(id, [item]);
      if (item.sender_id !== viewerId.value) {
        conversationUnreadChanges.dispatchEvent(new Event('change'));
      }
      if (active?.id === id && !active.abort.signal.aborted) {
        mergeMessages(id, [item]);
        refreshMissingAuthors(item);
      }
    }
    if (event.type === 'message.reactions_changed' && active?.id === id && permissions.has(id) && !denied.has(id)
      && 'message_id' in event && typeof event.message_id === 'string') {
      reactionEvent.value = { conversationId: id, messageId: event.message_id };
    }
    if (event.type === 'conversation.receipts_changed' && active?.id === id && !active.abort.signal.aborted
      && permissions.has(id) && !denied.has(id)) {
      receiptEvent.value = { conversationId: id };
    }
  }

  function disconnect() {
    clearTimeout(reconnectTimer);
    const current = socket;
    socket = undefined;
    subscriptions.clear();
    awaitingAccess.clear();
    refreshAfterAccess = false;
    permissions.clear();
    current?.close();
  }

  function scheduleReconnect() {
    disconnect();
    connection.value = 'reconnecting';
    reconnectTimer = setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 15_000);
  }

  function connect() {
    if (!running || !sessionAllowed.value || !viewerId.value) {
      return;
    }
    let current: Socket;
    try {
      current = socket = runtime.socket();
    }
    catch {
      scheduleReconnect();
      return;
    }
    current.addEventListener('open', () => {
      if (current === socket) {
        reconnectDelay = 1000;
        connection.value = 'online';
        delivery.resume();
        syncSubscriptions();
        void loadList('catch-up');
        if (historyState.value === 'revoked') {
          void reloadHistory();
        }
      }
    });
    current.addEventListener('message', (event) => {
      if (current === socket) {
        onMessage(event.data);
      }
    });
    current.addEventListener('close', (event) => {
      if (current === socket) {
        if (event.code === 1008) {
          resetSession();
        }
        else {
          scheduleReconnect();
        }
      }
    });
  }

  function reconnect() {
    disconnect();
    connection.value = 'reconnecting';
    connect();
  }

  async function uploadAttachments(scope: Scope, item: Outgoing, batch: OutgoingAttachments, token: string) {
    const controller = new AbortController();
    attachmentUploads.set(item.clientId, controller);
    const updateFile = (fileId: string, change: Partial<OutgoingFile>) => {
      changeAttempt(scope.id, item.clientId, current => ({
        ...current,
        attachmentBatch: {
          ...current.attachmentBatch!,
          files: current.attachmentBatch!.files.map(file => file.id === fileId ? { ...file, ...change } : file),
        },
      }));
    };
    try {
      for (const { file, id, kind } of batch.files) {
        const signal = AbortSignal.any([controller.signal, scope.abort.signal, AbortSignal.timeout(180_000)]);
        signal.throwIfAborted();
        updateFile(id, { loaded: 0, status: 'uploading', invalid: false });
        try {
          await conversationsApi.uploadAttachment(scope.id, id, kind, file, token, signal, (loaded, total) => {
            if (!signal.aborted) {
              updateFile(id, { loaded: Math.min(loaded, file.size), status: loaded >= (total || file.size) ? 'processing' : 'uploading' });
            }
          });
          signal.throwIfAborted();
          updateFile(id, { loaded: file.size, status: 'ready' });
        }
        catch (error) {
          const invalid = typeof error === 'object' && error !== null && 'code' in error && error.code === 'INVALID_REQUEST';
          updateFile(id, { status: controller.signal.aborted ? 'queued' : 'failed', loaded: 0, invalid });
          throw error;
        }
      }
    }
    finally {
      attachmentUploads.delete(item.clientId);
    }
  }

  async function send(item: Outgoing) {
    const scope = active;
    const token = csrf.value;
    if (!scope || !canSend.value || !token) {
      return;
    }
    const items = attempts.value.get(scope.id) ?? [];
    const pending: Outgoing = {
      ...item,
      state: 'pending',
      ...(item.attachmentBatch && { attachmentBatch: { ...item.attachmentBatch, cancelled: false } }),
    };
    setAttempts(scope.id, [...items.filter(other => other.clientId !== item.clientId), pending]);
    try {
      if (item.media) {
        const uploadSignal = AbortSignal.any([scope.abort.signal, AbortSignal.timeout(120_000)]);
        await conversationsApi.uploadMedia(scope.id, item.media.id, item.media.kind, item.media.blob, token, uploadSignal);
        uploadSignal.throwIfAborted();
        if (scope !== active || permissions.get(scope.id) === false) {
          return;
        }
      }
      if (item.attachmentBatch) {
        await uploadAttachments(scope, item, item.attachmentBatch, token);
        scope.abort.signal.throwIfAborted();
        if (scope !== active || permissions.get(scope.id) === false) {
          return;
        }
        changeAttempt(scope.id, item.clientId, current => ({
          ...current,
          attachmentBatch: { ...current.attachmentBatch!, editable: false },
        }));
      }
      const signal = signalFor(scope.abort);
      const result = await conversationsApi.send(scope.id, {
        client_message_id: item.clientId,
        text: item.text,
        ...(item.reply && { reply_to_message_id: item.reply.message_id }),
        ...(item.media && { media_id: item.media.id }),
        ...(item.attachmentBatch?.files.length && { attachment_ids: item.attachmentBatch.files.map(file => file.id) }),
        ...(item.attachmentBatch?.location && { location: item.attachmentBatch.location }),
      }, token, signal);
      signal.throwIfAborted();
      setAttempts(scope.id, (attempts.value.get(scope.id) ?? []).filter(other => other.clientId !== item.clientId));
      recordLive(scope.id, result);
      mergeMessages(scope.id, [result]);
      refreshMissingAuthors(result);
    }
    catch (error) {
      if (scope.abort.signal.aborted) {
        return;
      }
      const denied = item.reply || item.media || item.attachmentBatch
        ? await reportMessageFailure(scope.id, error, signalFor(scope.abort))
        : reportRestrictedRead(scope.id, error);
      if (denied || scope !== active || scope.abort.signal.aborted) {
        return;
      }
      setAttempts(scope.id, (attempts.value.get(scope.id) ?? []).map(other =>
        other.clientId === item.clientId ? { ...other, state: 'failed' } : other));
      if (error && typeof error === 'object' && 'code' in error && error.code === 'CONVERSATION_READ_ONLY') {
        accessChanged(scope.id, true, false);
      }
    }
  }

  async function sendDraft(selection?: AttachmentSelection) {
    const text = draft.value.trim();
    const attached = Boolean(selection && (selection.files.length || selection.location));
    if (!canSend.value || (!text && !attached) || text.includes('\0') || /[\uD800-\uDFFF]/u.test(text) || [...text].length > 2000) {
      return;
    }
    const clientId = crypto.randomUUID();
    const reply = replyDraft.value;
    updateDraft({ text: '', reply: undefined });
    await send({
      clientId,
      text,
      reply,
      ...(attached && selection && {
        attachmentBatch: {
          files: selection.files.map(file => ({ ...file, loaded: 0, status: 'queued' as const })),
          location: selection.location,
          editable: true,
        },
      }),
      createdAt: new Date().toISOString(),
      state: 'pending',
    });
  }

  async function sendRecording(recording: CapturedChatRecording) {
    if (!canSend.value || !recording.blob.size) {
      return;
    }
    const reply = replyDraft.value;
    updateDraft({ reply: undefined });
    await send({
      media: { ...recording, id: crypto.randomUUID() },
      clientId: crypto.randomUUID(),
      text: '',
      reply,
      createdAt: new Date().toISOString(),
      state: 'pending',
    });
  }

  async function markMediaListened(messageId: string) {
    const scope = active;
    const token = csrf.value;
    if (!scope || !token || mediaListened.value.has(messageId) || pendingListened.has(messageId)) {
      return;
    }
    pendingListened.set(messageId, scope);
    const signal = signalFor(scope.abort);
    try {
      await conversationsApi.markMediaListened(scope.id, messageId, token, signal);
      signal.throwIfAborted();
      mediaListened.value = new Set([...mediaListened.value, messageId]);
    }
    catch (error) {
      if (scope === active && !scope.abort.signal.aborted) {
        await reportMessageFailure(scope.id, error, signalFor(scope.abort));
      }
    }
    finally {
      if (pendingListened.get(messageId) === scope) {
        pendingListened.delete(messageId);
      }
    }
  }

  async function retryMessage(clientId: string) {
    const item = outgoing.value.find(message => message.clientId === clientId && message.state === 'failed');
    if (item) {
      await send(item);
    }
  }

  function cancelAttachmentUpload(clientId: string) {
    const id = active?.id;
    const upload = attachmentUploads.get(clientId);
    if (id && upload) {
      changeAttempt(id, clientId, current => ({
        ...current,
        attachmentBatch: { ...current.attachmentBatch!, cancelled: true },
      }));
      upload.abort();
    }
  }

  function removeOutgoingAttachment(clientId: string, attachmentId?: string) {
    const id = active?.id;
    const item = outgoing.value.find(message => message.clientId === clientId);
    if (!id || !canSend.value || item?.state !== 'failed' || !item.attachmentBatch?.editable) {
      return;
    }
    const files = item.attachmentBatch.files.filter(file => file.id !== attachmentId);
    const location = attachmentId ? item.attachmentBatch.location : undefined;
    if (!files.length && !location && !item.text) {
      setAttempts(id, outgoing.value.filter(message => message.clientId !== clientId));
      return;
    }
    changeAttempt(id, clientId, current => ({
      ...current,
      attachmentBatch: { files, location, editable: true },
    }));
  }

  async function flushRead() {
    const scope = active;
    const token = csrf.value;
    const target = visible;
    if (!scope || !token || !target || readPending) {
      return;
    }
    visible = undefined;
    if (comparePosition(target.position, readPosition.value) <= 0) {
      return;
    }
    readPending = true;
    let delay = readDelay;
    try {
      const result = await conversationsApi.markRead(scope.id, target.id, token, signalFor(scope.abort));
      scope.abort.signal.throwIfAborted();
      conversationUnreadChanges.dispatchEvent(new Event('change'));
      if (comparePosition(result.read_position, readPosition.value) >= 0) {
        advanceReadPosition(result.read_position);
        const newerSnapshot = comparePosition(readCountPositions.get(scope.id), result.latest_position) > 0;
        if (!newerSnapshot) {
          readCountPositions.set(scope.id, result.latest_position);
        }
        const laterUnread = [...(liveMessages.get(scope.id)?.values() ?? [])].filter(message =>
          message.sender_id !== viewerId.value && comparePosition(message.position, result.latest_position) > 0).length;
        updateSummary(scope.id, row => ({
          ...row,
          unread_count: newerSnapshot && comparePosition(row.read_position, result.read_position) >= 0
            ? row.unread_count
            : result.unread_count + laterUnread,
          read_position: result.read_position,
        }));
        if (newerSnapshot) {
          void loadList('catch-up');
        }
      }
    }
    catch (error) {
      if (!scope.abort.signal.aborted) {
        const status = readFailureStatus(error);
        if (!reportRestrictedRead(scope.id, error) && canRetryRead(status) && !visible && retriedRead !== target.id) {
          retriedRead = target.id;
          visible = target;
          delay = readRetryDelay;
        }
      }
    }
    finally {
      if (!scope.abort.signal.aborted) {
        readPending = false;
        if (visible) {
          scheduleRead(delay);
        }
      }
    }
  }

  function scheduleRead(delay = readDelay) {
    if (!readPending) {
      clearTimeout(readTimer);
      readTimer = setTimeout(() => {
        void flushRead();
      }, delay);
    }
  }

  function markVisible(message: ConversationMessage) {
    const item = history.value.find(candidate => candidate.id === message.id);
    if (item) {
      markContextVisible(item);
    }
  }

  function markContextVisible(item: ConversationMessage) {
    if (!active || active.abort.signal.aborted || item.sender_id === viewerId.value
      || comparePosition(item.position, readPosition.value) <= 0) {
      return;
    }
    if (comparePosition(item.position, visible?.position) > 0) {
      visible = item;
      scheduleRead();
    }
  }

  function clearSession() {
    disconnect();
    stopHistory();
    delivery.reset();
    receiptEvent.value = undefined;
    active = undefined;
    available.value = false;
    clearHistory();
    clearTimeout(listSearchTimer);
    listSearchTimer = undefined;
    listRequest?.abort();
    summaries.value = [];
    drafts.value = new Map();
    attempts.value = new Map();
    denied.clear();
    revocations.clear();
    accessRevision = 0;
    liveMessages.clear();
    serverPositions.clear();
    readCountPositions.clear();
    listDepth = 0;
    listState.value = 'loading';
    groupsUnavailable.value = false;
    nextListCursor.value = null;
    listMorePending.value = false;
    listMoreError.value = false;
    connection.value = 'connecting';
    reconnectDelay = 1000;
  }

  function denySession() {
    sessionAllowed.value = false;
    clearSession();
    historyState.value = 'revoked';
    listState.value = 'error';
  }

  function reportRestrictedRead(id: string, error: unknown) {
    const status = readFailureStatus(error);
    if (status === 401) {
      denySession();
    }
    else if (status === 404) {
      revoke(id);
    }
    return status === 401 || status === 404;
  }

  async function reportMessageFailure(id: string, error: unknown, signal: AbortSignal) {
    const scope = active;
    if (scope?.id !== id || scope.abort.signal.aborted || signal.aborted) {
      return true;
    }
    if (readFailureStatus(error) !== 404) {
      return reportRestrictedRead(id, error);
    }
    try {
      await conversationsApi.get(id, signal);
    }
    catch (lookupError) {
      if (scope === active && !scope.abort.signal.aborted && !signal.aborted) {
        return reportRestrictedRead(id, lookupError);
      }
    }
    return scope !== active || scope.abort.signal.aborted;
  }

  function resetSession() {
    clearSession();
    sessionAllowed.value = true;
    openRoute();
    void loadList('initial');
    connect();
  }

  function reloadList() {
    clearTimeout(listSearchTimer);
    listSearchTimer = undefined;
    return loadList('initial');
  }

  watch(selectedId, () => {
    if (running) {
      openRoute();
    }
  }, { flush: 'sync' });
  watch([viewerId, csrf], () => {
    if (running) {
      resetSession();
    }
  }, { flush: 'sync' });
  watch([searchQuery, searchUnread], ([query]) => {
    if (!running || !sessionAllowed.value) {
      return;
    }
    listRequest?.abort();
    clearTimeout(listSearchTimer);
    listSearchTimer = undefined;
    summaries.value = [];
    listState.value = 'loading';
    listDepth = 0;
    nextListCursor.value = null;
    groupsUnavailable.value = false;
    listMorePending.value = false;
    listMoreError.value = false;
    if (query) {
      listSearchTimer = setTimeout(() => {
        listSearchTimer = undefined;
        void loadList('initial');
      }, 250);
    }
    else {
      void loadList('initial');
    }
  }, { flush: 'sync' });
  runtime.start(() => {
    running = true;
    resetSession();
    if (typeof window !== 'undefined') {
      listRefreshTimer = setInterval(refreshVisibleList, listRefreshInterval);
      window.addEventListener('focus', refreshVisibleList);
      window.addEventListener('online', delivery.resume);
      document.addEventListener('visibilitychange', refreshVisibleList);
    }
  });
  onScopeDispose(() => {
    running = false;
    available.value = false;
    clearInterval(listRefreshTimer);
    clearTimeout(listSearchTimer);
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', refreshVisibleList);
      window.removeEventListener('online', delivery.resume);
      document.removeEventListener('visibilitychange', refreshVisibleList);
    }
    disconnect();
    stopHistory();
    delivery.reset();
    listRequest?.abort();
    clearHistory();
    summaries.value = [];
    drafts.value = new Map();
    attempts.value = new Map();
  });

  return {
    summaries,
    listState,
    groupsUnavailable,
    nextListCursor,
    listMorePending,
    listMoreError,
    sessionAllowed,
    conversation,
    history,
    historyState,
    authors,
    readPosition,
    nextHistoryCursor,
    historyMorePending,
    historyMoreError,
    historySyncError,
    draft,
    replyDraft,
    outgoing,
    reactionEvent,
    receiptEvent,
    acceptHistory,
    canSend,
    connection,
    reloadList,
    loadMoreList: () => loadList('more'),
    reloadHistory,
    loadMoreHistory: () => loadHistory('more'),
    sendDraft,
    sendRecording,
    markMediaListened,
    mediaListened,
    retryMessage,
    cancelAttachmentUpload,
    removeOutgoingAttachment,
    markVisible,
    markContextVisible,
    advanceReadPosition,
    reportRestrictedRead,
    reportMessageFailure,
    reconnect,
  };
}
