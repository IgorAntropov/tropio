import {
  browserSession,
  postTripReviewReply,
  readFailureStatus,
  setTripReviewUseful,
  tripReviewReplies,
} from '@fsd/shared/api';
import type {
  TripReview,
  TripReviewRepliesPage,
  TripReviewReply,
  TripReviewUseful,
} from '@fsd/shared/api';
import {
  computed,
  onScopeDispose,
  ref,
  watch,
} from 'vue';

type DiscussionTarget = {
  tripId: string;
  viewerId: string | null;
  review: Pick<TripReview, 'id' | 'text' | 'text_hidden' | 'discussion'>;
};
type ReadIssue = 'read' | 'more' | 'unavailable';
type WriteIssue = 'send' | 'unavailable';

export const tripReviewReplyLimit = 500;

export function reviewReplyValidation(text: string) {
  const clean = text.trim();
  if (!clean) {
    return 'required';
  }
  if (Array.from(clean).length > tripReviewReplyLimit) {
    return 'tooLong';
  }
}

function unavailable(status: number) {
  return status === 401 || status === 403 || status === 404 || status === 410;
}

function current(request: AbortController, revision: number | undefined) {
  return !request.signal.aborted && browserSession?.revision() === revision;
}

function mergeReplies(rows: TripReviewReply[]) {
  return [...new Map(rows.map(reply => [reply.id, reply])).values()]
    .sort((left, right) => left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id));
}

export function useTripReviewDiscussion(target: () => DiscussionTarget) {
  const page = ref<TripReviewRepliesPage>();
  const confirmed = ref<TripReviewReply>();
  const useful = ref<TripReviewUseful>();
  const loading = ref(false);
  const loadingMore = ref(false);
  const posting = ref(false);
  const marking = ref(false);
  const readIssue = ref<ReadIssue>();
  const accessUnavailable = ref(false);
  const replyIssue = ref<WriteIssue>();
  const usefulIssue = ref<WriteIssue>();
  const profile = computed(() => browserSession?.profile.value);
  const sessionViewer = computed(() => target().viewerId === profile.value?.id ? target().viewerId : null);
  const viewerId = computed(() => accessUnavailable.value || page.value?.viewer_id === null ? null : sessionViewer.value);
  const sourceTextVisible = computed(() => !target().review.text_hidden && Boolean(target().review.text.trim()));
  const visibleText = computed(() => !accessUnavailable.value && sourceTextVisible.value && page.value?.text_visible !== false);
  const shouldRefreshReview = computed(() => accessUnavailable.value || (sourceTextVisible.value && page.value?.text_visible === false));
  const canWrite = computed(() => Boolean(visibleText.value && viewerId.value && profile.value?.csrf_token));
  const canReply = computed(() => canWrite.value && replyIssue.value !== 'unavailable'
    && (page.value?.can_reply ?? target().review.discussion.can_reply));
  const canMarkUseful = computed(() => canWrite.value && usefulIssue.value !== 'unavailable'
    && target().review.discussion.can_mark_useful);
  const replies = computed(() => confirmed.value
    ? mergeReplies([...(page.value?.items ?? []), confirmed.value])
    : page.value?.items ?? []);
  const replyCount = computed(() => accessUnavailable.value ? 0 : page.value?.reply_count ?? target().review.discussion.reply_count);
  const usefulCount = computed(() => useful.value?.useful_count ?? target().review.discussion.useful_count);
  const markedUseful = computed(() => Boolean(viewerId.value && (useful.value?.marked_useful ?? target().review.discussion.marked_useful)));
  const cursor = computed(() => page.value?.next_cursor ?? null);
  let reading: AbortController | undefined;
  let writing: AbortController | undefined;
  let reacting: AbortController | undefined;
  let rejectedCursor: string | undefined;
  let attempt: { text: string; id: string } | undefined;

  function stopMutations() {
    writing?.abort();
    reacting?.abort();
    writing = undefined;
    reacting = undefined;
    posting.value = false;
    marking.value = false;
    attempt = undefined;
    replyIssue.value = undefined;
    usefulIssue.value = undefined;
  }

  function reset() {
    stopMutations();
    reading?.abort();
    reading = undefined;
    rejectedCursor = undefined;
    loading.value = false;
    loadingMore.value = false;
    readIssue.value = undefined;
    accessUnavailable.value = false;
    page.value = undefined;
    confirmed.value = undefined;
    useful.value = undefined;
  }

  watch([() => target().tripId, () => target().review.id, () => target().viewerId, profile], reset, { flush: 'sync' });
  watch(visibleText, (value) => {
    if (!value) {
      stopMutations();
    }
  }, { flush: 'sync' });
  watch(() => target().review.discussion, () => {
    useful.value = undefined;
  });
  onScopeDispose(reset);

  async function load(nextCursor?: string) {
    if (reading || writing) {
      return;
    }
    const { tripId, review } = target();
    const request = new AbortController();
    const revision = browserSession?.revision();
    reading = request;
    loading.value = !nextCursor;
    loadingMore.value = Boolean(nextCursor);
    readIssue.value = undefined;
    let restart = false;
    try {
      const result = await tripReviewReplies(tripId, review.id, nextCursor, request.signal);
      if (!current(request, revision)) {
        return;
      }
      if (result.viewer_id !== null && result.viewer_id !== sessionViewer.value) {
        markUnavailable();
        return;
      }
      accessUnavailable.value = false;
      confirmed.value = undefined;
      if (nextCursor && page.value && (result.visibility_revision !== page.value.visibility_revision
        || result.reply_count < page.value.reply_count)) {
        page.value = { ...result, items: [], next_cursor: null };
        confirmed.value = undefined;
        restart = true;
        return;
      }
      const items = nextCursor && page.value?.viewer_id === result.viewer_id
        ? mergeReplies([...page.value.items, ...result.items])
        : result.items;
      if (result.viewer_id === null && sessionViewer.value) {
        stopMutations();
      }
      page.value = { ...result, items };
      if (result.next_cursor === rejectedCursor) {
        readIssue.value = 'more';
      }
      if (result.can_reply && replyIssue.value === 'unavailable') {
        replyIssue.value = undefined;
      }
    }
    catch (error) {
      if (!current(request, revision)) {
        return;
      }
      const status = readFailureStatus(error);
      if (unavailable(status)) {
        markUnavailable();
      }
      else if (status === 400 && nextCursor && nextCursor !== rejectedCursor) {
        rejectedCursor = nextCursor;
        restart = true;
      }
      else {
        readIssue.value = nextCursor ? 'more' : 'read';
      }
    }
    finally {
      if (reading === request) {
        reading = undefined;
        loading.value = false;
        loadingMore.value = false;
        if (restart) {
          void load();
        }
      }
    }
  }

  function markUnavailable() {
    accessUnavailable.value = true;
    page.value = undefined;
    confirmed.value = undefined;
    readIssue.value = 'unavailable';
  }

  async function sendReply(rawText: string) {
    const csrf = profile.value?.csrf_token;
    if (!canReply.value || !csrf || writing || reviewReplyValidation(rawText)) {
      return false;
    }
    reading?.abort();
    reading = undefined;
    loading.value = false;
    loadingMore.value = false;
    const { tripId, review } = target();
    const text = rawText.trim();
    if (attempt?.text !== text) {
      attempt = { text, id: crypto.randomUUID() };
    }
    const request = new AbortController();
    const revision = browserSession?.revision();
    writing = request;
    posting.value = true;
    replyIssue.value = undefined;
    let refresh = false;
    try {
      const saved = await postTripReviewReply(tripId, review.id, { text, client_request_id: attempt.id }, csrf, request.signal);
      if (!current(request, revision) || saved.author.id !== viewerId.value) {
        return false;
      }
      confirmed.value = page.value?.next_cursor ? undefined : saved;
      attempt = undefined;
      refresh = true;
      return true;
    }
    catch (error) {
      if (current(request, revision)) {
        const status = readFailureStatus(error);
        refresh = unavailable(status);
        replyIssue.value = refresh ? 'unavailable' : 'send';
      }
      return false;
    }
    finally {
      if (writing === request) {
        writing = undefined;
        posting.value = false;
        if (refresh) {
          void load();
        }
      }
    }
  }

  async function toggleUseful() {
    const csrf = profile.value?.csrf_token;
    if (!canMarkUseful.value || !csrf || reacting) {
      return false;
    }
    const { tripId, review } = target();
    const request = new AbortController();
    const revision = browserSession?.revision();
    reacting = request;
    marking.value = true;
    usefulIssue.value = undefined;
    try {
      const result = await setTripReviewUseful(tripId, review.id, !markedUseful.value, csrf, request.signal);
      if (current(request, revision)) {
        useful.value = result;
        return true;
      }
      return false;
    }
    catch (error) {
      if (current(request, revision)) {
        usefulIssue.value = unavailable(readFailureStatus(error)) ? 'unavailable' : 'send';
      }
      return false;
    }
    finally {
      if (reacting === request) {
        reacting = undefined;
        marking.value = false;
      }
    }
  }

  return {
    viewerId,
    visibleText,
    shouldRefreshReview,
    canReply,
    canMarkUseful,
    usefulCount,
    markedUseful,
    replies,
    replyCount,
    cursor,
    loading,
    loadingMore,
    posting,
    marking,
    readIssue,
    replyIssue,
    usefulIssue,
    load,
    loadMore: () => cursor.value ? load(cursor.value) : undefined,
    sendReply,
    toggleUseful,
  };
}
