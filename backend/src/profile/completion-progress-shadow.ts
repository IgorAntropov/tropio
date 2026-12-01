import { performance } from 'node:perf_hooks';
import process from 'node:process';
import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { CompletionProgressProjection } from '../social/completion-progress-projection.js';
import type { CompletionProgress } from '../social/completion-progress-projection.js';

const reportIntervalMs = 60_000;
const latencyBoundsMs = [5, 10, 25, 50, 100, 150];

function samplePercent(value = process.env.TROPIO_SOCIAL_COMPLETION_SHADOW_PERCENT ?? '') {
  const percent = Number(value);
  return /^[0-9]{1,3}$/.test(value) && percent <= 100 ? percent : 0;
}

function newWindow() {
  return {
    outcomes: {
      match: 0,
      mismatch: 0,
      missing: 0,
      error: 0,
      timeout: 0,
      skipped: 0,
    },
    latency: Array<number>(latencyBoundsMs.length + 1).fill(0),
  };
}

function timedOut(error: unknown) {
  return error instanceof Error && (('code' in error && error.code === '57014')
    || error.message === 'Query read timeout'
    || error.message === 'timeout exceeded when trying to connect'
    || error.message === 'Connection terminated due to connection timeout');
}

function compare(travel: CompletionProgress, projected: CompletionProgress | undefined) {
  if (!projected) {
    return 'missing';
  }
  return projected.travel === travel.travel && projected.organizing === travel.organizing ? 'match' : 'mismatch';
}

@Injectable()
export class CompletionProgressShadow implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly percentage = samplePercent();
  private readonly logger = new Logger(CompletionProgressShadow.name);
  private window = newWindow();
  private reportTimer?: NodeJS.Timeout;
  private inFlight?: Promise<void>;
  private stopped = false;

  constructor(@Inject(CompletionProgressProjection) private readonly projection: CompletionProgressProjection) {}

  onApplicationBootstrap() {
    if (this.percentage) {
      this.reportTimer = setInterval(() => this.report(), reportIntervalMs).unref();
    }
  }

  observe(userId: string, travel: CompletionProgress) {
    if (this.stopped || !this.percentage || Math.random() * 100 >= this.percentage) {
      return;
    }
    if (this.inFlight) {
      this.window.outcomes.skipped++;
      return;
    }
    this.inFlight = this.run(userId, travel).finally(() => {
      this.inFlight = undefined;
    });
  }

  private async run(userId: string, travel: CompletionProgress) {
    const started = performance.now();
    let outcome: keyof ReturnType<typeof newWindow>['outcomes'];
    try {
      outcome = compare(travel, await this.projection.read(userId));
    }
    catch (error) {
      outcome = timedOut(error) ? 'timeout' : 'error';
    }
    const elapsed = performance.now() - started;
    const bucket = latencyBoundsMs.findIndex(bound => elapsed <= bound);
    this.window.outcomes[outcome]++;
    this.window.latency[bucket < 0 ? latencyBoundsMs.length : bucket]!++;
  }

  private report() {
    const { outcomes, latency } = this.window;
    if (!Object.values(outcomes).some(Boolean)) {
      return;
    }
    this.window = newWindow();
    this.logger.log({
      event: 'completion_progress_shadow',
      ...outcomes,
      latency_ms: { upper_bounds: latencyBoundsMs, counts: latency },
    });
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearInterval(this.reportTimer);
    await this.inFlight;
    this.report();
  }
}
