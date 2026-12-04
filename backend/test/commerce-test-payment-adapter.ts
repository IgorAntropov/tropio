import { Buffer } from 'node:buffer';
import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import type {
  PaymentAdapter,
  ProviderPaymentRequest,
  ProviderPaymentSnapshot,
  SignedProviderEvent,
  VerifiedProviderEvent,
} from '../src/commerce/departure-payment-adapter.js';
import { BffProblem } from '../src/http/bff-problem.js';

export class CommerceTestPaymentAdapter implements PaymentAdapter {
  readonly provider = 'test';
  readonly requests: ProviderPaymentRequest[] = [];
  afterCreate?: (snapshot: ProviderPaymentSnapshot) => Promise<void>;
  private readonly secret = randomBytes(32);
  private readonly payments = new Map<string, ProviderPaymentSnapshot>();

  async create(request: ProviderPaymentRequest): Promise<ProviderPaymentSnapshot> {
    this.requests.push(request);
    let snapshot = this.payments.get(request.provider_request_key);
    if (!snapshot) {
      snapshot = { ...request, provider_payment_id: randomUUID(), provider_state: 'pending' };
      this.payments.set(request.provider_request_key, snapshot);
      await this.afterCreate?.(snapshot);
    }
    return snapshot;
  }

  async lookup(providerRequestKey: string): Promise<ProviderPaymentSnapshot | null> {
    return this.payments.get(providerRequestKey) ?? null;
  }

  private sign(body: Uint8Array) {
    return createHmac('sha256', this.secret).update(body).digest();
  }

  async verify(input: SignedProviderEvent): Promise<VerifiedProviderEvent> {
    const expected = this.sign(input.body);
    const received = Buffer.from(input.signature, 'hex');
    if (!/^[0-9a-f]{64}$/u.test(input.signature) || !timingSafeEqual(received, expected)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return JSON.parse(Buffer.from(input.body).toString('utf8')) as VerifiedProviderEvent;
  }

  signed(event: VerifiedProviderEvent): SignedProviderEvent {
    const body = Buffer.from(JSON.stringify(event));
    return { body, signature: this.sign(body).toString('hex') };
  }

  event(providerRequestKey: string, state: ProviderPaymentSnapshot['provider_state'], occurredAt: string): VerifiedProviderEvent {
    const payment = this.payments.get(providerRequestKey);
    if (!payment) {
      throw new Error('Payment adapter has no matching attempt');
    }
    const snapshot = { ...payment, provider_state: state };
    this.payments.set(providerRequestKey, snapshot);
    return {
      ...snapshot,
      provider: this.provider,
      provider_event_id: randomUUID(),
      occurred_at: occurredAt,
    };
  }
}
