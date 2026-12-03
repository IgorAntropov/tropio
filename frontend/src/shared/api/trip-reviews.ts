import { identityRequest } from './identity';
import type { components } from './openapi';

type Schemas = components['schemas'];
export type TripReview = Schemas['TripReview'];
export type TripReviewInput = Schemas['TripReviewInput'];
export type TripReviewsPage = Schemas['TripReviewsPage'];
export type TripReviewSaved = Schemas['TripReviewSaved'];
export type TripReviewReply = Schemas['TripReviewReply'];
export type TripReviewRepliesPage = Schemas['TripReviewRepliesPage'];
export type TripReviewReplyInput = Schemas['TripReviewReplyInput'];
export type TripReviewUseful = Schemas['TripReviewUseful'];

function reviewPath(id: string, reviewId: string) {
  return `/trips/${encodeURIComponent(id)}/reviews/${encodeURIComponent(reviewId)}`;
}

function writeSignal(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(30_000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function tripReviews(id: string, cursor?: string, signal?: AbortSignal) {
  const query = cursor ? `?${new URLSearchParams({ cursor })}` : '';
  return identityRequest<TripReviewsPage>(`/catalog/trips/${encodeURIComponent(id)}/reviews${query}`, { signal });
}

export function saveTripReview(id: string, body: TripReviewInput, csrf: string, signal?: AbortSignal) {
  return identityRequest<TripReviewSaved>(`/trips/${encodeURIComponent(id)}/review`, {
    method: 'PUT',
    body,
    csrf,
    signal,
  });
}

export function reportTripReview(id: string, reviewId: string, body: Schemas['TripReviewReportInput'], csrf: string, signal?: AbortSignal) {
  return identityRequest<undefined>(reviewPath(id, reviewId) + '/reports', {
    method: 'POST',
    body,
    csrf,
    signal: writeSignal(signal),
  });
}

export function tripReviewReplies(id: string, reviewId: string, cursor?: string, signal?: AbortSignal) {
  const query = cursor ? `?${new URLSearchParams({ cursor })}` : '';
  return identityRequest<TripReviewRepliesPage>('/catalog' + reviewPath(id, reviewId) + '/replies' + query, { signal });
}

export function postTripReviewReply(id: string, reviewId: string, body: TripReviewReplyInput, csrf: string, signal?: AbortSignal) {
  return identityRequest<TripReviewReply>(reviewPath(id, reviewId) + '/replies', {
    method: 'POST',
    body,
    csrf,
    signal: writeSignal(signal),
  });
}

export function setTripReviewUseful(id: string, reviewId: string, useful: boolean, csrf: string, signal?: AbortSignal) {
  return identityRequest<TripReviewUseful>(reviewPath(id, reviewId) + '/useful', {
    method: 'PUT',
    body: { useful },
    csrf,
    signal: writeSignal(signal),
  });
}

export function reportTripReviewReply(id: string, reviewId: string, replyId: string, body: Schemas['TripReviewReportInput'], csrf: string, signal?: AbortSignal) {
  return identityRequest<undefined>(reviewPath(id, reviewId) + `/replies/${encodeURIComponent(replyId)}/reports`, {
    method: 'POST',
    body,
    csrf,
    signal: writeSignal(signal),
  });
}
