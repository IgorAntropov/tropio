import {
  canRetryRead,
  IdentityResponseError,
  readFailureStatus,
} from '@fsd/shared/api';
import type {
  PoiRatingBody,
  PoiRatingScope,
  PoiRatingView,
} from '@fsd/shared/api/poi-ratings';
import { poiRatingsApi } from '@fsd/shared/api/poi-ratings';
import {
  ref,
  shallowRef,
} from 'vue';

type Scope = PoiRatingScope & { viewer: string | null };
type Attempt = { key: string; body: PoiRatingBody };
type SaveIssue = 'retry' | 'context' | 'changed' | 'forbidden';

export function usePoiRating(
  scope: () => Scope,
  onUnavailable: () => void,
  refreshContext: (signal: AbortSignal) => Promise<boolean>,
) {
  const response = shallowRef<PoiRatingView>();
  const loading = ref(true);
  const readingFailed = ref(false);
  const unavailable = ref(false);
  const saving = ref(false);
  const issue = ref<SaveIssue>();
  const requiresChoice = ref(false);
  let request: AbortController | undefined;
  let attempt: Attempt | undefined;
  let refreshNeeded = false;

  function begin() {
    request?.abort();
    request = new AbortController();
    return request;
  }

  function cancel() {
    request?.abort();
    request = undefined;
    attempt = undefined;
    issue.value = undefined;
    saving.value = false;
  }

  function hideUnavailable() {
    response.value = undefined;
    unavailable.value = true;
    onUnavailable();
  }

  async function load() {
    const controller = begin();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
    loading.value = true;
    readingFailed.value = false;
    try {
      if (refreshNeeded && !await refreshContext(signal)) {
        signal.throwIfAborted();
        readingFailed.value = true;
        return;
      }
      signal.throwIfAborted();
      const current = scope();
      const result = await poiRatingsApi.read(current, signal);
      signal.throwIfAborted();
      refreshNeeded = false;
      response.value = current.viewer ? result : { ...result, my_rating: null };
      unavailable.value = false;
    }
    catch (error) {
      if (!controller.signal.aborted) {
        response.value = undefined;
        if (readFailureStatus(error) === 404) {
          hideUnavailable();
        }
        else {
          readingFailed.value = true;
        }
      }
    }
    finally {
      if (request === controller) {
        request = undefined;
        loading.value = false;
      }
    }
  }

  function reset() {
    cancel();
    response.value = undefined;
    readingFailed.value = false;
    unavailable.value = false;
    refreshNeeded = false;
    requiresChoice.value = false;
  }

  function choose() {
    if (loading.value || readingFailed.value) {
      return;
    }
    attempt = undefined;
    requiresChoice.value = false;
    if (issue.value === 'retry' || issue.value === 'context') {
      issue.value = undefined;
    }
  }

  async function save(score: number) {
    const current = scope();
    const baseline = response.value;
    if (!current.viewer || !baseline?.can_rate || loading.value || saving.value || readingFailed.value || requiresChoice.value
      || !Number.isInteger(score) || score < 1 || score > 5 || (!current.tripId && !baseline.public_epoch)) {
      return false;
    }

    const body = {
      score,
      position_revision_id: baseline.position_revision_id,
      expected_rating_revision_id: baseline.my_rating?.revision_id ?? null,
      ...(current.tripId ? {} : { public_epoch: baseline.public_epoch! }),
    };
    attempt ??= { key: crypto.randomUUID(), body };

    const controller = begin();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    saving.value = true;
    issue.value = undefined;

    try {
      const result = await poiRatingsApi.write(current, attempt.body, attempt.key, current.viewer, signal);
      signal.throwIfAborted();
      response.value = result;
      attempt = undefined;
      return true;
    }
    catch (error) {
      if (controller.signal.aborted) {
        return false;
      }
      const status = readFailureStatus(error);
      if (status === 404) {
        attempt = undefined;
        hideUnavailable();
      }
      else if (status === 409) {
        attempt = undefined;
        issue.value = error instanceof IdentityResponseError && error.code === 'POI_RATING_CONTEXT_CHANGED' ? 'context' : 'changed';
        if (issue.value === 'context') {
          refreshNeeded = true;
          requiresChoice.value = true;
          response.value = undefined;
        }
        saving.value = false;
        await load();
      }
      else if (canRetryRead(status)) {
        issue.value = 'retry';
      }
      else {
        attempt = undefined;
        issue.value = 'forbidden';
        if (error instanceof IdentityResponseError && error.code === 'POI_RATING_OWN') {
          saving.value = false;
          await load();
        }
      }
      return false;
    }
    finally {
      if (request === controller) {
        request = undefined;
        saving.value = false;
      }
    }
  }

  return {
    response,
    loading,
    readingFailed,
    unavailable,
    saving,
    issue,
    requiresChoice,
    load,
    reset,
    choose,
    save,
  };
}
