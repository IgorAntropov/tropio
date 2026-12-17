import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { PlaceExpertGeo } from '../geo/pois/place-expert-geo.js';
import { PlaceExpertSocial } from '../social/place-expert-social.js';

export const PLACE_EXPERT_REFRESH_ENABLED = Symbol('place expert refresh enabled');
const refreshInterval = 5_000;
const batchSize = 64;

@Injectable()
export class PlaceExpertRefreshWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PlaceExpertRefreshWorker.name);
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;

  constructor(
    @Inject(HttpAdapterHost) private readonly http: HttpAdapterHost,
    @Inject(PlaceExpertGeo) private readonly geo: PlaceExpertGeo,
    @Inject(PlaceExpertSocial) private readonly social: PlaceExpertSocial,
    @Inject(PLACE_EXPERT_REFRESH_ENABLED) private readonly enabled: boolean,
  ) {}

  onApplicationBootstrap() {
    if (this.enabled && this.http.httpAdapter) {
      const tick = () => this.refreshPending().catch(() => this.logger.warn('Place expert refresh failed'));
      void tick();
      this.timer = setInterval(tick, refreshInterval).unref();
    }
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.pending?.catch(() => undefined);
  }

  refreshPending() {
    this.pending ??= this.refreshBatch().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async refreshBatch() {
    const authors = await this.geo.pendingPlaceExpertAuthors(batchSize);
    for (const authorId of authors) {
      try {
        const observed = await this.geo.readPlaceExpertCount(authorId);
        await this.social.applyPlaceExpertCount(observed);
        await this.geo.acknowledgePlaceExpertCount(authorId, observed.source_version);
      }
      catch {
        this.logger.warn('Place expert author refresh failed');
      }
    }
  }
}
