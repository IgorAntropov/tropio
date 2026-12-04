import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { LocalSeatConfirmationDelivery } from '../events/local-seat-confirmation-delivery.js';

export const CHECKOUT_DELIVERY_WORKER_ENABLED = Symbol('checkout delivery worker enabled');

@Injectable()
export class CheckoutDeliveryWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: ReturnType<typeof setTimeout>;
  private active?: Promise<void>;
  private stopping = false;
  private readonly logger = new Logger(CheckoutDeliveryWorker.name);

  constructor(
    @Inject(LocalSeatConfirmationDelivery) private readonly delivery: LocalSeatConfirmationDelivery,
    @Inject(CHECKOUT_DELIVERY_WORKER_ENABLED) private readonly enabled: boolean,
  ) {}

  onApplicationBootstrap() {
    if (this.enabled) {
      this.schedule(0);
    }
  }

  async onModuleDestroy() {
    this.stopping = true;
    clearTimeout(this.timer);
    await this.active;
  }

  private schedule(delay: number) {
    if (this.stopping) {
      return;
    }
    this.timer = setTimeout(() => {
      this.active = this.delivery.runOnce(32)
        .then(count => this.schedule(count ? 0 : 250))
        .catch(() => {
          this.logger.warn('Checkout delivery is pending');
          this.schedule(1500);
        });
    }, delay);
    this.timer.unref();
  }
}
