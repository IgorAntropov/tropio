import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue';
import type { Ref } from 'vue';
import {
  type ConversationAttachmentFilterKind,
  type ConversationAuthor,
  type ConversationDetails,
  type ConversationHistoryWindow,
  type ConversationMessage,
  type ConversationMessageSearchPage,
  type ConversationMessageSearchRequest,
  conversationsApi,
} from '../../../shared/api/conversations';
import { searchPeriod } from './search-presentation';

type Panel = 'search' | 'details';
type State = 'idle' | 'loading' | 'ready' | 'error';
type Direction = 'older' | 'newer';
type Inputs = {
  conversationId: Ref<string | null>;
  viewerId: Ref<string | undefined>;
  csrf: Ref<string | undefined>;
  allowed: Ref<boolean>;
  onDenied: (id: string, error: unknown) => boolean;
  onMessageDenied?: (id: string, error: unknown, signal: AbortSignal) => Promise<boolean>;
  onReadPosition: (position: string | null) => void;
  onMessages?: (id: string, messages: readonly ConversationMessage[]) => void;
};

const timeout = 10_000;

function signalFor(controller: AbortController) {
  return AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]);
}

export function useConversationPanels({ conversationId, viewerId, csrf, allowed, onDenied, onMessageDenied, onReadPosition, onMessages }: Inputs) {
  const panel = ref<Panel | null>(null);
  const query = ref('');
  const author = ref<readonly string[]>([]);
  const attachmentKind = ref<readonly string[]>([]);
  const start = ref('');
  const end = ref('');
  const filters = computed<ConversationMessageSearchRequest>(() => ({
    q: query.value.trim(),
    ...(author.value[0] && { author_id: author.value[0] }),
    ...(attachmentKind.value[0] && { attachment_kind: attachmentKind.value[0] as ConversationAttachmentFilterKind }),
    ...searchPeriod(start.value, end.value),
  }));
  const results = shallowRef<ConversationMessageSearchPage | null>(null);
  const resultsQuery = ref('');
  const resultsAttachmentKind = ref<ConversationAttachmentFilterKind>();
  const searchState = ref<State>('idle');
  const searchMoreState = ref<State>('idle');
  const authorRows = shallowRef<ConversationAuthor[]>([]);
  const authorsState = ref<State>('idle');
  const authorsCursor = ref<string | null>(null);
  const details = shallowRef<ConversationDetails | null>(null);
  const detailsState = ref<State>('idle');
  const context = shallowRef<ConversationHistoryWindow | null>(null);
  const contextAnchor = ref('');
  const contextSource = ref<'search' | 'reply'>();
  const contextRevision = ref(0);
  const selectedResult = ref<string | null>(null);
  const contextState = ref<State>('idle');
  const replyJumpIssue = ref(false);
  const olderState = ref<State>('idle');
  const newerState = ref<State>('idle');

  let searchRequest: AbortController | undefined;
  let authorsRequest: AbortController | undefined;
  let detailsRequest: AbortController | undefined;
  let contextRequest: AbortController | undefined;
  let contextRequestSource: 'search' | 'reply' | undefined;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let resetting = false;

  function current(id: string, controller: AbortController) {
    return allowed.value && id === conversationId.value && !controller.signal.aborted;
  }

  function clearSearchRequest() {
    clearTimeout(searchTimer);
    searchTimer = undefined;
    searchRequest?.abort();
  }

  function cancelResult() {
    if (contextState.value === 'loading' && contextRequestSource === 'search') {
      contextRequest?.abort();
      selectedResult.value = contextAnchor.value || null;
      contextState.value = context.value ? 'ready' : 'idle';
    }
  }

  function clearContext() {
    contextRequest?.abort();
    context.value = null;
    contextAnchor.value = '';
    contextSource.value = undefined;
    selectedResult.value = null;
    contextState.value = 'idle';
    replyJumpIssue.value = false;
    olderState.value = 'idle';
    newerState.value = 'idle';
  }

  function reset() {
    resetting = true;
    clearSearchRequest();
    authorsRequest?.abort();
    detailsRequest?.abort();
    clearContext();
    panel.value = null;
    query.value = '';
    author.value = [];
    attachmentKind.value = [];
    start.value = '';
    end.value = '';
    results.value = null;
    resultsQuery.value = '';
    resultsAttachmentKind.value = undefined;
    searchState.value = 'idle';
    searchMoreState.value = 'idle';
    authorRows.value = [];
    authorsState.value = 'idle';
    authorsCursor.value = null;
    details.value = null;
    detailsState.value = 'idle';
    resetting = false;
  }

  async function search(more = false) {
    const id = conversationId.value;
    const token = csrf.value;
    const value = filters.value;
    const cursor = more ? results.value?.next_cursor : null;
    if (!id || !token || !allowed.value || (more && (!cursor || searchMoreState.value === 'loading'))) {
      return;
    }
    clearSearchRequest();
    if (!value.q && !value.author_id && !value.from && !value.until && !value.attachment_kind) {
      searchState.value = 'idle';
      results.value = null;
      return;
    }
    const controller = searchRequest = new AbortController();
    const state = more ? searchMoreState : searchState;
    state.value = 'loading';
    try {
      const page = await conversationsApi.searchMessages(id, { ...value, ...(cursor && { cursor }) }, token, signalFor(controller));
      if (!current(id, controller)) {
        return;
      }
      if (cursor && cursor === page.next_cursor) {
        throw new Error('Unchanged message search cursor');
      }
      const previous = more ? results.value : null;
      const items = new Map(previous?.items.map(item => [item.id, item]));
      for (const item of page.items) {
        items.set(item.id, item);
      }
      results.value = { ...page, items: [...items.values()], authors: { ...previous?.authors, ...page.authors } };
      resultsQuery.value = value.q;
      resultsAttachmentKind.value = value.attachment_kind;
      state.value = 'ready';
    }
    catch (error) {
      if (current(id, controller) && !onDenied(id, error)) {
        state.value = 'error';
      }
    }
  }

  async function loadAuthors() {
    const id = conversationId.value;
    if (!id || !allowed.value || authorsState.value === 'loading') {
      return;
    }
    const controller = authorsRequest = new AbortController();
    const cursor = authorsCursor.value;
    authorsState.value = 'loading';
    try {
      const page = await conversationsApi.authors(id, cursor ?? undefined, signalFor(controller));
      if (!current(id, controller)) {
        return;
      }
      if (cursor && cursor === page.next_cursor) {
        throw new Error('Unchanged message authors cursor');
      }
      const items = new Map(authorRows.value.map(item => [item.user_id, item]));
      for (const item of page.items) {
        items.set(item.user_id, item);
      }
      authorRows.value = [...items.values()];
      authorsCursor.value = page.next_cursor;
      authorsState.value = 'ready';
    }
    catch (error) {
      if (current(id, controller) && !onDenied(id, error)) {
        authorsState.value = 'error';
      }
    }
  }

  async function loadDetails() {
    const id = conversationId.value;
    if (!id || !allowed.value) {
      return;
    }
    detailsRequest?.abort();
    const controller = detailsRequest = new AbortController();
    details.value = null;
    detailsState.value = 'loading';
    try {
      const data = await conversationsApi.details(id, signalFor(controller));
      if (current(id, controller)) {
        details.value = data;
        detailsState.value = 'ready';
      }
    }
    catch (error) {
      if (current(id, controller) && !onDenied(id, error)) {
        detailsState.value = 'error';
      }
    }
  }

  function openPanel(mode: Panel) {
    panel.value = mode;
    if (mode === 'search' && authorsState.value === 'idle') {
      void loadAuthors();
    }
    else if (mode === 'details') {
      void loadDetails();
    }
  }

  async function openResult(messageId: string, source: 'search' | 'reply' = 'search') {
    const id = conversationId.value;
    if (!id || !allowed.value) {
      return false;
    }
    contextRequest?.abort();
    const controller = contextRequest = new AbortController();
    contextRequestSource = source;
    if (source === 'search') {
      selectedResult.value = messageId;
    }
    replyJumpIssue.value = false;
    contextState.value = 'loading';
    olderState.value = 'idle';
    newerState.value = 'idle';
    try {
      const page = await conversationsApi.context(id, messageId, undefined, signalFor(controller));
      if (current(id, controller)) {
        onReadPosition(page.read_position);
        context.value = page;
        contextAnchor.value = messageId;
        contextSource.value = source;
        contextRevision.value++;
        contextState.value = 'ready';
        onMessages?.(id, page.items);
        return true;
      }
    }
    catch (error) {
      if (current(id, controller)) {
        const denied = onMessageDenied
          ? await onMessageDenied(id, error, signalFor(controller))
          : onDenied(id, error);
        if (current(id, controller) && !denied) {
          replyJumpIssue.value = source === 'reply';
          contextState.value = source === 'search' ? 'error' : context.value ? 'ready' : 'idle';
        }
      }
    }
    return false;
  }

  async function pageContext(direction: Direction) {
    const id = conversationId.value;
    const scope = contextAnchor.value;
    const previous = context.value;
    const key = direction === 'older' ? 'older_cursor' : 'newer_cursor';
    const cursor = previous?.[key];
    const state = direction === 'older' ? olderState : newerState;
    if (!id || !allowed.value || !previous || !cursor || contextState.value !== 'ready'
      || olderState.value === 'loading' || newerState.value === 'loading') {
      return;
    }
    const controller = contextRequest = new AbortController();
    state.value = 'loading';
    try {
      const page = await conversationsApi.context(id, scope, cursor, signalFor(controller));
      if (!current(id, controller) || contextAnchor.value !== scope) {
        return;
      }
      if (page[key] === cursor) {
        throw new Error('Unchanged message window cursor');
      }
      const items = new Map(previous.items.map(item => [item.id, item]));
      for (const item of page.items) {
        items.set(item.id, item);
      }
      onReadPosition(page.read_position);
      context.value = {
        ...previous,
        items: [...items.values()].sort((a, b) => BigInt(a.position) > BigInt(b.position) ? -1 : 1),
        authors: { ...previous.authors, ...page.authors },
        [key]: page[key],
      };
      state.value = 'ready';
      onMessages?.(id, page.items);
    }
    catch (error) {
      if (current(id, controller) && !onDenied(id, error)) {
        state.value = 'error';
      }
    }
  }

  watch([conversationId, viewerId, csrf, allowed], reset, { flush: 'sync' });
  watch(panel, (mode, previous) => {
    if (previous === 'search' && mode !== 'search') {
      cancelResult();
    }
  }, { flush: 'sync' });
  watch(filters, (request, previous) => {
    if (resetting || !allowed.value || JSON.stringify(request) === JSON.stringify(previous)) {
      return;
    }
    clearSearchRequest();
    cancelResult();
    results.value = null;
    selectedResult.value = null;
    if (contextState.value === 'error') {
      contextState.value = 'idle';
    }
    searchMoreState.value = 'idle';
    if (!request.q && !request.author_id && !request.from && !request.until && !request.attachment_kind) {
      searchState.value = 'idle';
      return;
    }
    searchState.value = 'loading';
    searchTimer = setTimeout(() => {
      void search();
    }, 280);
  }, { flush: 'sync' });
  onScopeDispose(reset);

  return {
    panel,
    query,
    author,
    attachmentKind,
    start,
    end,
    results,
    resultsQuery,
    resultsAttachmentKind,
    searchState,
    searchMoreState,
    authorRows,
    authorsState,
    authorsCursor,
    details,
    detailsState,
    context,
    contextAnchor,
    contextSource,
    contextRevision,
    selectedResult,
    contextState,
    replyJumpIssue,
    olderState,
    newerState,
    openPanel,
    search,
    loadAuthors,
    loadDetails,
    openResult,
    clearContext,
    pageContext,
  };
}
