import {
  browserSession,
  readFailureStatus,
  saveTripReview,
  tripReviews,
} from '@fsd/shared/api';
import type {
  TripReviewInput,
  TripReviewsPage,
} from '@fsd/shared/api';
import {
  computed,
  onScopeDispose,
  ref,
  watch,
} from 'vue';

type ReviewTarget = { id: string; completed: boolean; mounted: boolean };
type Issue = 'read' | 'unavailable';

export const tripReviewTextLimit = 2000;

function unavailable(status: number) {
  return status === 403 || status === 404 || status === 410;
}

export function useTripReviews(target: () => ReviewTarget) {
  const page = ref<TripReviewsPage>();
  const pending = ref(false);
  const saving = ref(false);
  const loadingMore = ref(false);
  const issue = ref<Issue>();
  const paginationIssue = ref(false);
  const saveIssue = ref<'save' | 'unavailable'>();
  const sessionProfile = computed(() => browserSession?.profile.value);
  const viewer = computed(() => sessionProfile.value?.id ?? null);
  const viewerId = computed(() => page.value?.viewer_id === viewer.value ? viewer.value : null);
  const guest = computed(() => page.value?.viewer_id === null);
  const own = computed(() => viewerId.value ? page.value?.own ?? null : null);
  const rating = computed(() => page.value?.rating ?? { average: null, count: 0 });
  const cursor = computed(() => page.value?.next_cursor ?? null);
  const canReview = computed(() => Boolean(target().completed && page.value?.can_review
    && viewerId.value && sessionProfile.value?.csrf_token));
  const items = computed(() => {
    const rows = page.value?.items ?? [];
    const current = own.value;
    return current ? [current, ...rows.filter(row => row.id !== current.id)] : rows;
  });

  let reading: AbortController | undefined;
  let writing: AbortController | undefined;
  let rejectedCursor: string | undefined;

  function reset() {
    reading?.abort();
    writing?.abort();
    reading = undefined;
    writing = undefined;
    rejectedCursor = undefined;
    page.value = undefined;
    pending.value = false;
    loadingMore.value = false;
    saving.value = false;
    issue.value = undefined;
    paginationIssue.value = false;
    saveIssue.value = undefined;
  }

  async function load(nextCursor?: string) {
    const { id, completed, mounted } = target();
    if (!completed || !mounted || reading || writing) {
      return;
    }
    const controller = new AbortController();
    const revision = browserSession?.revision();
    let restart = false;
    reading = controller;
    pending.value = !nextCursor;
    loadingMore.value = Boolean(nextCursor);
    issue.value = undefined;
    paginationIssue.value = false;
    try {
      const result = await tripReviews(id, nextCursor, controller.signal);
      if (controller.signal.aborted || browserSession?.revision() !== revision) {
        return;
      }
      if (result.viewer_id !== null && result.viewer_id !== viewer.value) {
        page.value = undefined;
        issue.value = 'read';
        return;
      }
      const merged = nextCursor && page.value?.viewer_id === result.viewer_id
        ? [...page.value.items, ...result.items]
        : result.items;
      page.value = {
        ...result,
        items: [...new Map(merged.map(item => [item.id, item])).values()],
      };
      paginationIssue.value = result.next_cursor === rejectedCursor;
    }
    catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      const status = readFailureStatus(error);
      if (unavailable(status)) {
        page.value = undefined;
        issue.value = 'unavailable';
      }
      else if (status === 400 && nextCursor && nextCursor !== rejectedCursor) {
        rejectedCursor = nextCursor;
        page.value = undefined;
        restart = true;
      }
      else if (nextCursor) {
        paginationIssue.value = true;
      }
      else {
        issue.value = 'read';
      }
    }
    finally {
      if (reading === controller) {
        reading = undefined;
        pending.value = false;
        loadingMore.value = false;
        if (restart) {
          void load();
        }
      }
    }
  }

  async function save(input: TripReviewInput) {
    const profile = sessionProfile.value;
    const text = own.value?.text_hidden ? '' : input.text.trim();
    if (!canReview.value || !profile || writing || !Number.isInteger(input.stars)
      || input.stars < 1 || input.stars > 5 || Array.from(text).length > tripReviewTextLimit) {
      return false;
    }
    reading?.abort();
    reading = undefined;
    loadingMore.value = false;
    const controller = new AbortController();
    const revision = browserSession?.revision();
    writing = controller;
    saving.value = true;
    saveIssue.value = undefined;
    let refresh = false;
    try {
      const result = await saveTripReview(target().id, { ...input, text }, profile.csrf_token, controller.signal);
      if (controller.signal.aborted || browserSession?.revision() !== revision || !page.value) {
        return false;
      }
      if (result.review.author.id !== profile.id) {
        page.value = undefined;
        issue.value = 'read';
        return false;
      }
      page.value = {
        ...page.value,
        own: result.review,
        rating: result.rating,
      };
      return true;
    }
    catch (error) {
      if (!controller.signal.aborted) {
        const status = readFailureStatus(error);
        refresh = unavailable(status) || status === 409;
        if (refresh) {
          page.value = undefined;
        }
        saveIssue.value = refresh ? 'unavailable' : 'save';
      }
      return false;
    }
    finally {
      if (writing === controller) {
        writing = undefined;
        saving.value = false;
        if (refresh) {
          void load();
        }
      }
    }
  }

  watch([() => target().id, () => target().completed, () => target().mounted, sessionProfile], () => {
    reset();
    void load();
  }, { flush: 'sync', immediate: true });
  onScopeDispose(reset);

  return {
    items,
    viewerId,
    guest,
    rating,
    own,
    cursor,
    canReview,
    pending,
    loadingMore,
    saving,
    issue,
    paginationIssue,
    saveIssue,
    clearSaveIssue: () => {
      saveIssue.value = undefined;
    },
    retry: () => load(),
    loadMore: () => cursor.value ? load(cursor.value) : undefined,
    save,
  };
}
