import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { TravelDatabase } from './travel-database.js';
import { runTripLifecycleTick } from './trip-lifecycle.js';

export const TRIP_LIFECYCLE_WORKER_ENABLED = Symbol('trip lifecycle worker enabled');

const idleDelay = 5_000;
const retryDelay = 10_000;

@Injectable()
export class TripLifecycleWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TripLifecycleWorker.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;

  constructor(
    @Inject(TravelDatabase) private readonly database: TravelDatabase,
    @Inject(TRIP_LIFECYCLE_WORKER_ENABLED) private readonly enabled: boolean,
  ) {}

  onApplicationBootstrap() {
    if (this.enabled) {
      this.schedule(0);
    }
  }

  private schedule(delay: number) {
    if (this.stopped) {
      return;
    }
    this.timer = setTimeout(() => {
      this.running = runTripLifecycleTick(this.database)
        .then(count => this.schedule(count ? 0 : idleDelay))
        .catch(() => {
          this.logger.warn('Trip lifecycle storage unavailable, retrying');
          this.schedule(retryDelay);
        });
    }, delay);
    this.timer.unref();
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }
}
