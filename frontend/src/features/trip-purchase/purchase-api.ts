import { identityRequest } from '@fsd/shared/api/identity';
import type { components } from '@fsd/shared/api/openapi';
import type { PublicTripSummary } from '@fsd/shared/api';

export type CheckoutStatus = components['schemas']['CheckoutStatus'];
export type PaidOffer = NonNullable<PublicTripSummary['paid_offer']>;
type CheckoutCommand = { csrf: string; key: string; signal: AbortSignal };

export const tripPurchaseApi = {
  current: (tripId: string, signal: AbortSignal) =>
    identityRequest<CheckoutStatus | null>('/trips/' + encodeURIComponent(tripId) + '/order', { signal }),
  reserve: (tripId: string, offer: PaidOffer, options: CheckoutCommand) =>
    identityRequest<CheckoutStatus>('/trips/' + encodeURIComponent(tripId) + '/orders', {
      ...options,
      method: 'POST',
      body: { publication_id: offer.publication_id, offer_revision_id: offer.offer_revision_id, quantity: 1 },
    }),
  pay: (orderId: string, options: CheckoutCommand) =>
    identityRequest<CheckoutStatus>('/orders/' + encodeURIComponent(orderId) + '/test-payment', { ...options, method: 'POST', body: {} }),
  cancel: (orderId: string, options: CheckoutCommand) =>
    identityRequest<CheckoutStatus>('/orders/' + encodeURIComponent(orderId) + '/cancel', { ...options, method: 'POST', body: {} }),
};
