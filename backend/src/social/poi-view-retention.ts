import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { PoiViews } from './poi-views.js';
import { SOCIAL_DATABASE_URL } from './profile-social.js';

const cleanupInterval = 60_000;

@Injectable()
export class PoiViewRetention implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PoiViewRetention.name);
  private timer?: NodeJS.Timeout;
  private pending?: Promise<unknown>;

  constructor(
    @Inject(PoiViews) private readonly views: PoiViews,
    @Inject(SOCIAL_DATABASE_URL) private readonly url: string | undefined,
  ) {}

  onApplicationBootstrap() {
    if (!this.url) {
      return;
    }
    this.cleanup();
    this.timer = setInterval(() => this.cleanup(), cleanupInterval).unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.pending;
  }

  private cleanup() {
    this.pending ??= this.views.prune()
      .catch(() => this.logger.warn('POI view cleanup failed'))
      .finally(() => {
        this.pending = undefined;
      });
  }
}
