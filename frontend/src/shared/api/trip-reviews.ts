import { identityRequest } from './identity';
import type { components } from './openapi';

type Schemas = components['schemas'];
export type TripReview = Schemas['TripReview'];
export type TripReviewInput = Schemas['TripReviewInput'];
export type TripReviewsPage = Schemas['TripReviewsPage'];
export type TripReviewSaved = Schemas['TripReviewSaved'];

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
  const timeout = AbortSignal.timeout(30_000);
  return identityRequest<undefined>(`/trips/${encodeURIComponent(id)}/reviews/${encodeURIComponent(reviewId)}/reports`, {
    method: 'POST',
    body,
    csrf,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
}
