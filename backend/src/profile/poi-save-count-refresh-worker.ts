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
import { PoiService } from '../geo/pois/poi.service.js';
import { PoiSaveCounts } from '../social/poi-save-counts.js';

export const POI_SAVE_COUNT_REFRESH_ENABLED = Symbol('poi save count refresh enabled');
const refreshInterval = 60_000;

@Injectable()
export class PoiSaveCountRefreshWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PoiSaveCountRefreshWorker.name);
  private timer?: NodeJS.Timeout;
  private pending?: Promise<unknown>;

  constructor(
    @Inject(HttpAdapterHost) private readonly http: HttpAdapterHost,
    @Inject(PoiSaveCounts) private readonly counts: PoiSaveCounts,
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(POI_SAVE_COUNT_REFRESH_ENABLED) private readonly enabled: boolean,
  ) {}

  onApplicationBootstrap() {
    if (this.enabled && this.http.httpAdapter) {
      this.tick();
      this.timer = setInterval(() => this.tick(), refreshInterval).unref();
    }
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.pending;
  }

  refresh(day?: string) {
    return this.counts.refresh(ids => this.pois.publicEpochs(ids), day);
  }

  private tick() {
    this.pending ??= this.refresh()
      .catch(() => this.logger.warn('POI save count refresh failed'))
      .finally(() => {
        this.pending = undefined;
      });
  }
}
