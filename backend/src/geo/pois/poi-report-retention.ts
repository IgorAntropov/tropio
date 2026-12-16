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
import { GeoDatabase } from '../geo-database.js';
import { GEO_OPTIONS } from '../geo.config.js';
import type { GeoOptions } from '../geo.config.js';

const intervalMs = 60_000;
const maximumPages = 8;

@Injectable()
export class PoiReportRetention implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PoiReportRetention.name);
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private stopped = false;

  constructor(
    @Inject(GeoDatabase) private readonly database: GeoDatabase,
    @Inject(GEO_OPTIONS) private readonly options: GeoOptions,
  ) {}

  onApplicationBootstrap() {
    if (this.options.reportRetentionWorker !== false && (this.options.databaseUrl ?? process.env.TROPIO_GEO_DATABASE_URL)) {
      this.schedule();
    }
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  async cleanup(): Promise<void> {
    for (let page = 0; page < maximumPages; page++) {
      const { rows: [result] } = await this.database.transaction(client => client.query<{ changed: boolean }>(
        'SELECT geo.prune_poi_report_retention() AS changed',
      ));
      if (!result?.changed) {
        return;
      }
    }
  }

  private schedule() {
    if (this.stopped) {
      return;
    }
    this.timer = setTimeout(() => {
      this.running = this.cleanup()
        .catch(() => this.logger.warn('Place report retention cleanup unavailable, retrying'))
        .then(() => this.schedule());
    }, intervalMs);
    this.timer.unref();
  }
}
