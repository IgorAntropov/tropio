import {
  browserSession,
  readFailureStatus,
  reportTripReview,
} from '@fsd/shared/api';
import type { TripReview } from '@fsd/shared/api';
import {
  computed,
  onScopeDispose,
  ref,
  watch,
} from 'vue';

type ReportTarget = { tripId: string; review: TripReview; viewerId: string | null };
type ReportIssue = 'send' | 'unavailable';

export const tripReviewReportReasonLimit = 500;

export function reviewReportReasonIssue(text: string) {
  const reason = text.trim();
  if (!reason) {
    return 'required';
  }
  if (Array.from(reason).length > tripReviewReportReasonLimit) {
    return 'tooLong';
  }
}

export function mayReportTripReview(review: TripReview, viewerId: string | null) {
  return Boolean(viewerId && review.author.id !== viewerId && !review.text_hidden && review.text.trim());
}

export function useTripReviewReport(target: () => ReportTarget) {
  const pending = ref(false);
  const reported = ref(false);
  const issue = ref<ReportIssue>();
  const profile = computed(() => browserSession?.profile.value);
  const available = computed(() => {
    const { review, viewerId } = target();
    return profile.value?.id === viewerId && Boolean(profile.value?.csrf_token) && mayReportTripReview(review, viewerId);
  });
  let active: AbortController | undefined;

  function reset() {
    active?.abort();
    active = undefined;
    pending.value = false;
    reported.value = false;
    issue.value = undefined;
  }

  watch([() => target().tripId, () => target().review.id, () => target().viewerId, profile, available], reset, { flush: 'sync' });
  onScopeDispose(reset);

  async function submit(rawReason: string) {
    const { tripId, review } = target();
    const csrf = profile.value?.csrf_token;
    if (!available.value || !csrf || active || reported.value || reviewReportReasonIssue(rawReason)) {
      return false;
    }
    const request = new AbortController();
    const revision = browserSession?.revision();
    const current = () => !request.signal.aborted && browserSession?.revision() === revision;
    active = request;
    pending.value = true;
    issue.value = undefined;
    try {
      await reportTripReview(tripId, review.id, { reason: rawReason.trim() }, csrf, request.signal);
      if (!current()) {
        return false;
      }
      reported.value = true;
      return true;
    }
    catch (error) {
      if (current()) {
        const status = readFailureStatus(error);
        issue.value = status === 403 || status === 404 || status === 409 || status === 410 ? 'unavailable' : 'send';
      }
      return false;
    }
    finally {
      if (active === request) {
        active = undefined;
        pending.value = false;
      }
    }
  }

  return {
    available,
    pending,
    reported,
    issue,
    submit,
  };
}
