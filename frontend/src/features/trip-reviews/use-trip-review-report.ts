import {
  browserSession,
  readFailureStatus,
  reportTripReview,
  reportTripReviewReply,
} from '@fsd/shared/api';
import type {
  TripReview,
  TripReviewReply,
} from '@fsd/shared/api';
import {
  computed,
  onScopeDispose,
  ref,
  watch,
} from 'vue';

type ReviewTarget = Pick<TripReview, 'id' | 'author' | 'text' | 'text_hidden'>;
type ReportTarget = { tripId: string; review: ReviewTarget; reply?: TripReviewReply; viewerId: string | null };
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

function mayReportText(item: Pick<TripReview, 'author' | 'text'>, viewerId: string | null) {
  return Boolean(viewerId && item.author.id !== viewerId && item.text.trim());
}

export function mayReportTripReview(review: ReviewTarget, viewerId: string | null) {
  return !review.text_hidden && mayReportText(review, viewerId);
}

export function mayReportTripReviewReply(reply: TripReviewReply, viewerId: string | null) {
  return mayReportText(reply, viewerId);
}

export function useTripReviewReport(target: () => ReportTarget) {
  const pending = ref(false);
  const reported = ref(false);
  const issue = ref<ReportIssue>();
  const profile = computed(() => browserSession?.profile.value);
  const available = computed(() => {
    const { review, reply, viewerId } = target();
    return profile.value?.id === viewerId && Boolean(profile.value?.csrf_token)
      && (reply ? mayReportTripReviewReply(reply, viewerId) : mayReportTripReview(review, viewerId));
  });
  let active: AbortController | undefined;

  function reset() {
    active?.abort();
    active = undefined;
    pending.value = false;
    reported.value = false;
    issue.value = undefined;
  }

  watch([() => target().tripId, () => target().review.id, () => target().reply?.id, () => target().viewerId, profile, available], reset, { flush: 'sync' });
  onScopeDispose(reset);

  async function submit(rawReason: string) {
    const { tripId, review, reply } = target();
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
      const input = { reason: rawReason.trim() };
      if (reply) {
        await reportTripReviewReply(tripId, review.id, reply.id, input, csrf, request.signal);
      }
      else {
        await reportTripReview(tripId, review.id, input, csrf, request.signal);
      }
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
