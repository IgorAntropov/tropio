import {
  computed,
  onMounted,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { readFailureStatus } from '@fsd/shared/api';
import { poiDiscussionApi } from '@fsd/shared/api/poi-discussion';
import type {
  PoiDiscussionComment,
  PoiDiscussionPage,
} from '@fsd/shared/api/poi-discussion';

type Context = { poiId: string; viewerId: string | null; commentId?: string };
type Command = { position: string; signal: AbortSignal };

export const poiCommentLimit = 500;

export function poiCommentIssue(value: string) {
  const text = value.trim();
  if (!text) {
    return 'empty';
  }
  if ([...text].length > poiCommentLimit) {
    return 'long';
  }
  if (text.includes(String.fromCharCode(0)) || /[\uD800-\uDFFF]/u.test(text)) {
    return 'invalid';
  }
}

export function usePoiDiscussion(source: () => Context, onUnavailable: () => void) {
  const ready = ref(false);
  const page = shallowRef<PoiDiscussionPage>();
  const focused = shallowRef<PoiDiscussionComment>();
  const focusIssue = ref<'unavailable' | 'retry'>();
  const reading = ref(false);
  const readingMore = ref(false);
  const issue = ref<'unavailable' | 'initial' | 'more'>();
  const writing = ref(false);
  const writeIssue = ref<'changed' | 'retry'>();
  let context = new AbortController();
  let read: AbortController | undefined;
  let focus: AbortController | undefined;
  let gone = false;

  const position = computed(() => page.value?.position_revision_id);
  const items = computed(() => {
    const visible = page.value?.items ?? [];
    const item = focused.value;
    if (!item) {
      return visible;
    }
    return visible.some(comment => comment.id === item.id)
      ? visible.map(comment => comment.id === item.id ? item : comment)
      : [item, ...visible];
  });

  function clear() {
    focus?.abort();
    page.value = undefined;
    focused.value = undefined;
    focusIssue.value = undefined;
  }

  async function load(cursor?: string) {
    if (context.signal.aborted || (cursor && read)) {
      return;
    }
    read?.abort();
    const request = new AbortController();
    const signal = AbortSignal.any([context.signal, request.signal, AbortSignal.timeout(15_000)]);
    read = request;
    reading.value = !cursor;
    readingMore.value = Boolean(cursor);
    issue.value = undefined;
    let restart = false;
    try {
      const current = await poiDiscussionApi.list(source().poiId, signal, cursor);
      signal.throwIfAborted();
      if (cursor && position.value !== current.position_revision_id) {
        clear();
        restart = true;
        return;
      }
      if (position.value && position.value !== current.position_revision_id) {
        focus?.abort();
        focused.value = undefined;
        focusIssue.value = undefined;
      }
      const previous = cursor ? page.value?.items ?? [] : [];
      const visible = new Map([...previous, ...current.items].map(item => [item.id, item]));
      page.value = { ...current, items: [...visible.values()] };
      gone = false;
    }
    catch (error) {
      if (request.signal.aborted || read !== request) {
        return;
      }
      const failure = readFailureStatus(error);
      if (failure === 404) {
        clear();
        issue.value = 'unavailable';
        if (!gone) {
          gone = true;
          onUnavailable();
        }
      }
      else if (cursor && failure === 400) {
        clear();
        restart = true;
      }
      else {
        issue.value = cursor ? 'more' : 'initial';
      }
    }
    finally {
      if (read === request) {
        read = undefined;
        reading.value = false;
        readingMore.value = false;
        if (restart) {
          void load();
        }
      }
    }
  }

  async function loadFocus() {
    focus?.abort();
    focused.value = undefined;
    focusIssue.value = undefined;
    const { poiId, commentId } = source();
    const expectedPosition = position.value;
    if (!commentId || !expectedPosition || context.signal.aborted) {
      return;
    }
    const request = new AbortController();
    const signal = AbortSignal.any([context.signal, request.signal, AbortSignal.timeout(15_000)]);
    focus = request;
    try {
      const visible = await poiDiscussionApi.get(poiId, commentId, expectedPosition, signal);
      signal.throwIfAborted();
      if (position.value === expectedPosition && source().commentId === commentId) {
        focused.value = visible;
      }
    }
    catch (error) {
      if (request.signal.aborted || focus !== request || position.value !== expectedPosition || source().commentId !== commentId) {
        return;
      }
      if (readFailureStatus(error) === 404) {
        if (page.value) {
          page.value = { ...page.value, items: page.value.items.filter(item => item.id !== commentId) };
        }
        focusIssue.value = 'unavailable';
        await load();
        if (issue.value === 'initial' && focus === request && position.value === expectedPosition && source().commentId === commentId) {
          clear();
        }
      }
      else {
        focusIssue.value = 'retry';
      }
    }
  }

  function restart() {
    context.abort();
    read?.abort();
    read = undefined;
    context = new AbortController();
    clear();
    issue.value = undefined;
    writeIssue.value = undefined;
    writing.value = false;
    gone = false;
    if (ready.value) {
      void load();
    }
  }

  onMounted(() => {
    ready.value = true;
    void load();
  });
  onScopeDispose(() => {
    context.abort();
    read?.abort();
    focus?.abort();
  });
  watch([() => source().poiId, () => source().viewerId], restart, { flush: 'sync' });
  watch([() => source().commentId, position], loadFocus, { flush: 'post' });

  async function action<T>(operation: (id: string, command: Command) => Promise<T>, apply?: (value: T) => Promise<void> | void) {
    if (!source().viewerId || !position.value || writing.value || reading.value) {
      return false;
    }
    if (readingMore.value) {
      read?.abort();
      read = undefined;
      readingMore.value = false;
    }
    const signal = context.signal;
    const command = { position: position.value, signal };
    writing.value = true;
    writeIssue.value = undefined;
    try {
      const result = await operation(source().poiId, command);
      signal.throwIfAborted();
      if (position.value !== command.position) {
        return false;
      }
      await apply?.(result);
      return !signal.aborted;
    }
    catch (error) {
      if (!signal.aborted) {
        if (readFailureStatus(error) === 404) {
          clear();
          writeIssue.value = 'changed';
          void load();
        }
        else {
          writeIssue.value = 'retry';
        }
      }
      return false;
    }
    finally {
      if (!signal.aborted) {
        writing.value = false;
      }
    }
  }

  async function syncComments() {
    await load();
    await loadFocus();
  }

  function applyComment(comment: PoiDiscussionComment, created: boolean) {
    const current = page.value;
    if (current) {
      const alreadyLoaded = current.items.some(item => item.id === comment.id);
      const updatedItems = current.items.map(item => item.id === comment.id ? comment : item);
      const add = created && !alreadyLoaded;
      page.value = {
        ...current,
        items: add ? [comment, ...updatedItems] : updatedItems,
        metrics: add ? { ...current.metrics, comments: current.metrics.comments + 1 } : current.metrics,
      };
    }
    if (focused.value?.id === comment.id) {
      focused.value = comment;
    }
    return syncComments();
  }

  function removeComment(commentId: string) {
    const current = page.value;
    if (current) {
      page.value = {
        ...current,
        items: current.items.filter(item => item.id !== commentId),
        metrics: { ...current.metrics, comments: Math.max(0, current.metrics.comments - 1) },
      };
    }
    if (focused.value?.id === commentId) {
      focused.value = undefined;
    }
    return syncComments();
  }

  return {
    focused,
    focusIssue,
    issue,
    items,
    loading: computed(() => !ready.value || reading.value),
    loadingMore: readingMore,
    page,
    position,
    writeIssue,
    writing,
    load: () => load(),
    loadMore: () => !writing.value && page.value?.next_cursor && load(page.value.next_cursor),
    loadFocus,
    like: (liked: boolean) => action((id, command) => poiDiscussionApi.like(id, liked, command), (metrics) => {
      if (page.value) {
        page.value = { ...page.value, metrics };
      }
    }),
    create: (text: string, key: string) => action((id, command) => poiDiscussionApi.create(id, text, { ...command, key }), value => applyComment(value, true)),
    edit: (commentId: string, text: string) => action((id, command) => poiDiscussionApi.edit(id, commentId, text, command), value => applyComment(value, false)),
    remove: (commentId: string) => action((id, command) => poiDiscussionApi.remove(id, commentId, command), () => removeComment(commentId)),
    report: (commentId: string, reason: string, key: string) =>
      action((id, command) => poiDiscussionApi.report(id, commentId, reason, { ...command, key })),
  };
}
