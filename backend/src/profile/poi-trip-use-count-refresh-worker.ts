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
import { poiCountThresholds } from '../social/poi-count-snapshot.js';
import { PoiTripUseCounts } from '../social/poi-trip-use-counts.js';
import { TravelService } from '../travel/travel.service.js';

export const POI_TRIP_USE_COUNT_REFRESH_ENABLED = Symbol('poi trip use count refresh enabled');
const refreshInterval = 60_000;

@Injectable()
export class PoiTripUseCountRefreshWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PoiTripUseCountRefreshWorker.name);
  private timer?: NodeJS.Timeout;
  private pending?: Promise<unknown>;

  constructor(
    @Inject(HttpAdapterHost) private readonly http: HttpAdapterHost,
    @Inject(PoiTripUseCounts) private readonly counts: PoiTripUseCounts,
    @Inject(PoiTripUseEvidence) private readonly geo: PoiTripUseEvidence,
    @Inject(TravelService) private readonly travel: TravelService,
    @Inject(POI_TRIP_USE_COUNT_REFRESH_ENABLED) private readonly enabled: boolean,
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
    return this.counts.refresh(() => this.evidence(), day);
  }

  private async* evidence() {
    const minimum = poiCountThresholds[0];
    const maximum = poiCountThresholds.at(-1)!;
    let cursor: string | null = null;
    do {
      const page = await this.geo.page(cursor, minimum, maximum, ids => this.travel.readyTripIds(ids));
      yield page.items;
      cursor = page.nextPoiId;
    } while (cursor);
  }

  private tick() {
    this.pending ??= this.refresh()
      .catch(() => this.logger.warn('POI trip use count refresh failed'))
      .finally(() => {
        this.pending = undefined;
      });
  }
}
