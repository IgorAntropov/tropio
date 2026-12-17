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
import { PoiFavoriteGeo } from '../geo/pois/poi-favorite-geo.js';
import { PoiFavoriteSocial } from '../social/poi-favorite-social.js';

export const POI_FAVORITE_REFRESH_ENABLED = Symbol('poi favorite refresh enabled');
const refreshInterval = 5_000;
const batchSize = 64;

@Injectable()
export class PoiFavoriteRefreshWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PoiFavoriteRefreshWorker.name);
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;
  private lastGeoAuthor?: string;
  private lastSocialAuthor?: string;

  constructor(
    @Inject(HttpAdapterHost) private readonly http: HttpAdapterHost,
    @Inject(PoiFavoriteGeo) private readonly geo: PoiFavoriteGeo,
    @Inject(PoiFavoriteSocial) private readonly social: PoiFavoriteSocial,
    @Inject(POI_FAVORITE_REFRESH_ENABLED) private readonly enabled: boolean,
  ) {}

  onApplicationBootstrap() {
    if (this.enabled && this.http.httpAdapter) {
      const tick = () => this.refreshPending().catch(() => this.logger.warn('POI favorite refresh failed'));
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
    const [geoAuthors, socialAuthors] = await Promise.all([
      this.geo.pendingPoiFavoriteAuthors(batchSize, this.lastGeoAuthor),
      this.social.pendingPoiFavoriteAuthors(batchSize, this.lastSocialAuthor),
    ]);
    this.lastGeoAuthor = geoAuthors.length === batchSize ? geoAuthors.at(-1) : undefined;
    this.lastSocialAuthor = socialAuthors.length === batchSize ? socialAuthors.at(-1) : undefined;
    for (const authorId of new Set([...geoAuthors, ...socialAuthors])) {
      try {
        await this.refreshAuthor(authorId);
      }
      catch {
        this.logger.warn('POI favorite author refresh failed');
      }
    }
  }

  private async refreshAuthor(authorId: string) {
    const first = await this.geo.readPoiFavoriteSources(authorId);
    if (first.author_id !== authorId) {
      return;
    }
    const places = [...first.places];
    const geoVersion = first.geo_version;
    let cursor = first.next_cursor;
    while (cursor !== null) {
      const page = await this.geo.readPoiFavoriteSources(authorId, cursor);
      if (page.author_id !== authorId || page.geo_version !== geoVersion || page.next_cursor === cursor) {
        return;
      }
      places.push(...page.places);
      cursor = page.next_cursor;
    }

    const likes = await this.social.readPoiFavoriteLikeCount(authorId, places);
    if (await this.geo.readPoiFavoriteGeoVersion(authorId) !== geoVersion) {
      return;
    }
    const applied = await this.social.applyPoiFavoriteSnapshot({ author_id: authorId, geo_version: geoVersion, ...likes });
    if (applied) {
      await this.geo.acknowledgePoiFavoriteSources(authorId, geoVersion);
    }
  }
}
