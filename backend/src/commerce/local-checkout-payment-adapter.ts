import { Buffer } from 'node:buffer';
import {
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import { CommerceDatabase } from './commerce-database.js';
import type {
  PaymentAdapter,
  ProviderPaymentRequest,
  ProviderPaymentSnapshot,
  SignedProviderEvent,
  VerifiedProviderEvent,
} from './departure-payment-adapter.js';

type StoredPayment = ProviderPaymentRequest & { created_at: Date };

@Injectable()
export class LocalCheckoutPaymentAdapter implements PaymentAdapter {
  readonly provider = 'local_checkout';
  private readonly signingKey = randomBytes(32);

  constructor(@Inject(CommerceDatabase) private readonly database: CommerceDatabase) {}

  async create(request: ProviderPaymentRequest): Promise<ProviderPaymentSnapshot> {
    return this.pending(request);
  }

  async lookup(requestKey: string): Promise<ProviderPaymentSnapshot | null> {
    const payment = await this.payment(requestKey);
    return payment ? this.pending(payment) : null;
  }

  async success(requestKey: string): Promise<SignedProviderEvent> {
    const payment = await this.payment(requestKey);
    if (!payment) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    const { created_at, ...request } = payment;
    const event: VerifiedProviderEvent = {
      ...request,
      provider: this.provider,
      provider_payment_id: requestKey,
      provider_event_id: requestKey,
      occurred_at: created_at.toISOString(),
      provider_state: 'succeeded',
    };
    const body = Buffer.from(JSON.stringify(event));
    return { body, signature: this.sign(body).toString('hex') };
  }

  async verify({ body, signature }: SignedProviderEvent): Promise<VerifiedProviderEvent> {
    if (!/^[a-f0-9]{64}$/u.test(signature) || !timingSafeEqual(Buffer.from(signature, 'hex'), this.sign(body))) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return JSON.parse(Buffer.from(body).toString('utf8')) as VerifiedProviderEvent;
  }

  private sign(body: Uint8Array) {
    return createHmac('sha256', this.signingKey).update(body).digest();
  }

  private pending({ attempt_id, order_id, provider_request_key, amount_minor, currency }: ProviderPaymentRequest): ProviderPaymentSnapshot {
    return {
      attempt_id,
      order_id,
      provider_request_key,
      amount_minor,
      currency,
      provider_payment_id: provider_request_key,
      provider_state: 'pending',
    };
  }

  private payment(requestKey: string) {
    return this.database.transaction(async (client) => {
      const { rows: [payment] } = await client.query<StoredPayment>(
        `SELECT id AS attempt_id, order_id, provider_request_key, amount_minor::float8 AS amount_minor, currency, created_at
         FROM commerce.departure_payment_attempts WHERE provider = $1 AND provider_request_key = $2`,
        [this.provider, requestKey],
      );
      return payment;
    });
  }
}
