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
import { PoiTripUseEvidence } from '../geo/pois/poi-trip-use-evidence.js';
import { PoiSaveCounts } from '../social/poi-save-counts.js';

export const POI_SAVE_COUNT_REFRESH_ENABLED = Symbol('poi save count refresh enabled');
const refreshInterval = 60_000;
const placePageSize = 128;

@Injectable()
export class PoiSaveCountRefreshWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PoiSaveCountRefreshWorker.name);
  private timer?: NodeJS.Timeout;
  private pending?: Promise<unknown>;

  constructor(
    @Inject(HttpAdapterHost) private readonly http: HttpAdapterHost,
    @Inject(PoiSaveCounts) private readonly counts: PoiSaveCounts,
    @Inject(PoiTripUseEvidence) private readonly geo: PoiTripUseEvidence,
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

  refresh(day?: string, minimumActiveFrom?: string) {
    return this.counts.refresh(({ asOf }) => this.evidence(asOf), day, minimumActiveFrom);
  }

  private async* evidence(asOf: string) {
    await this.geo.openSnapshot(asOf);
    let cursor: string | null = null;
    do {
      const page = await this.geo.publicEpochPage(asOf, cursor, placePageSize);
      if (page.items.length) {
        yield page.items;
      }
      cursor = page.nextPoiId;
    } while (cursor);
  }

  private tick() {
    this.pending ??= this.refresh()
      .catch(() => this.logger.warn('POI save count refresh failed'))
      .finally(() => {
        this.pending = undefined;
      });
  }
}
