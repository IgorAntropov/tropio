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
import { PoiGuideGeo } from '../geo/pois/poi-guide-geo.js';
import { PoiGuideSocial } from '../social/poi-guide-social.js';

export const POI_GUIDE_REFRESH_ENABLED = Symbol('poi guide refresh enabled');
const refreshInterval = 60_000;

@Injectable()
export class PoiGuideRefreshWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PoiGuideRefreshWorker.name);
  private timer?: NodeJS.Timeout;
  private pending?: Promise<boolean>;

  constructor(
    @Inject(HttpAdapterHost) private readonly http: HttpAdapterHost,
    @Inject(PoiGuideGeo) private readonly geo: PoiGuideGeo,
    @Inject(PoiGuideSocial) private readonly social: PoiGuideSocial,
    @Inject(POI_GUIDE_REFRESH_ENABLED) private readonly enabled: boolean,
  ) {}

  onApplicationBootstrap() {
    if (this.enabled && this.http.httpAdapter) {
      const tick = () => this.refresh().catch(() => this.logger.warn('POI guide refresh failed'));
      void tick();
      this.timer = setInterval(tick, refreshInterval).unref();
    }
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.pending?.catch(() => undefined);
  }

  refresh(asOf?: string) {
    this.pending ??= this.refreshSnapshot(asOf).finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async refreshSnapshot(asOf?: string) {
    const snapshot = await this.social.startPoiGuideSnapshot(asOf);
    if (!snapshot) {
      return false;
    }
    const { run_id: runId, as_of, window_start } = snapshot;
    try {
      await this.geo.openPoiGuideSnapshot(runId, as_of, window_start);
      let cursor: string | null = null;
      do {
        const page = await this.geo.readPoiGuidePage(runId, cursor);
        if (page.run_id !== runId || page.as_of !== as_of || page.snapshot_day !== snapshot.snapshot_day
          || (page.next_cursor !== null && page.next_cursor === cursor)) {
          throw new Error('POI guide snapshot page mismatch');
        }
        await this.social.stagePoiGuidePage(page, cursor);
        cursor = page.next_cursor;
      } while (cursor !== null);
      return await this.social.publishPoiGuideSnapshot(runId);
    }
    finally {
      const cleanup = await Promise.allSettled([
        this.geo.releasePoiGuideSnapshot(runId),
        this.social.discardPoiGuideSnapshot(runId),
      ]);
      if (cleanup.some(result => result.status === 'rejected')) {
        this.logger.warn({ message: 'POI guide snapshot cleanup failed', run_id: runId });
      }
    }
  }
}
