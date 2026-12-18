import type { OrderView } from './departure-orders.js';

export type ProviderPaymentState = 'pending' | 'succeeded' | 'failed' | 'cancelled';

export interface ProviderPaymentRequest {
  attempt_id: string;
  order_id: string;
  provider_request_key: string;
  amount_minor: number;
  currency: OrderView['currency'];
  recipient_id?: string;
  expires_at?: string;
}

export interface ProviderPaymentSnapshot extends ProviderPaymentRequest {
  provider_payment_id: string;
  provider_state: ProviderPaymentState;
  payment_url?: string;
}

export interface SignedProviderEvent {
  body: Uint8Array;
  signature: string;
}

export interface VerifiedProviderEvent extends ProviderPaymentSnapshot {
  provider: string;
  provider_event_id: string;
  occurred_at: string;
}

export interface PaymentAdapter {
  readonly provider: string;
  readonly method?: 'sbp';
  create(request: ProviderPaymentRequest): Promise<ProviderPaymentSnapshot>;
  lookup(providerRequestKey: string): Promise<ProviderPaymentSnapshot | null>;
  verify(input: SignedProviderEvent): Promise<VerifiedProviderEvent>;
}
