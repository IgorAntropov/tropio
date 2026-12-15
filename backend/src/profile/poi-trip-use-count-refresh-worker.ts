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
import type { PoiCountSnapshot } from '../social/poi-count-snapshot.js';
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

  refresh(day?: string, minimumActiveFrom?: string) {
    return this.counts.refresh(snapshot => this.evidence(snapshot), day, minimumActiveFrom);
  }

  private async* evidence({ asOf, minimumActiveFrom }: PoiCountSnapshot) {
    await this.geo.openSnapshot(asOf);
    const minimum = poiCountThresholds[0];
    const maximum = poiCountThresholds.at(-1)!;
    let cursor: string | null = null;
    do {
      const page = await this.geo.page(cursor, minimum, maximum, asOf, minimumActiveFrom);
      yield page.items;
      cursor = page.nextPoiId;
    } while (cursor);
  }

  private tick() {
    this.pending ??= Promise.allSettled([
      this.refresh(), this.geo.pruneClosedIntervals(), this.travel.prunePoiTripReadyIntervals(),
    ]).then(([refresh, geoCleanup, travelCleanup]) => {
      if (refresh.status === 'rejected') {
        this.logger.warn('POI trip use count refresh failed');
      }
      if (geoCleanup.status === 'rejected' || travelCleanup.status === 'rejected') {
        this.logger.warn('POI trip use interval cleanup failed');
      }
    })
      .finally(() => {
        this.pending = undefined;
      });
  }
}
