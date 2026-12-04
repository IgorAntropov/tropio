import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { DepartureSeries } from './departure-series.js';

export const DEPARTURE_SERIES_WORKER_ENABLED = Symbol('departure series worker enabled');

const recoveryInterval = 10_000;

@Injectable()
export class DepartureSeriesWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DepartureSeriesWorker.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;

  constructor(
    @Inject(DepartureSeries) private readonly series: DepartureSeries,
    @Inject(DEPARTURE_SERIES_WORKER_ENABLED) private readonly enabled: boolean,
  ) {}

  onApplicationBootstrap() {
    if (this.enabled && this.series.recoveryConfigured) {
      this.schedule();
    }
  }

  private schedule() {
    if (this.stopped) {
      return;
    }
    this.timer = setTimeout(() => {
      this.running = this.series.recover()
        .catch(() => this.logger.warn('Departure series recovery is temporarily unavailable'))
        .finally(() => this.schedule());
    }, recoveryInterval);
    this.timer.unref();
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }
}
