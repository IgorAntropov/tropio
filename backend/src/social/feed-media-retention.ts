import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  SOCIAL_DATABASE_URL,
  SocialDatabase,
} from './profile-social.js';

const cleanupInterval = 5 * 60_000;
const cleanupBatch = 512;

@Injectable()
export class FeedMediaRetention implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(FeedMediaRetention.name);
  private timer?: NodeJS.Timeout;
  private pending?: Promise<unknown>;

  constructor(
    @Inject(SocialDatabase) private readonly database: SocialDatabase,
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
    this.pending ??= this.prune()
      .catch(() => this.logger.warn('Feed media cleanup failed'))
      .finally(() => {
        this.pending = undefined;
      });
  }

  async prune() {
    return await this.database.transaction(async (client) => {
      const result = await client.query(
        `WITH pending AS (
           SELECT id FROM social.feed_media WHERE post_id IS NULL AND story_id IS NULL
             AND uploaded_at <= statement_timestamp() - interval '1 hour'
           ORDER BY uploaded_at LIMIT $1 FOR UPDATE SKIP LOCKED
         ), expired AS (
           SELECT m.id FROM social.feed_story_batches b
           JOIN social.feed_story_frames f ON f.batch_id = b.id
           JOIN social.feed_media m ON m.story_id = f.id
           WHERE b.expires_at <= statement_timestamp()
           ORDER BY b.expires_at LIMIT $1 FOR UPDATE OF m SKIP LOCKED
         )
         DELETE FROM social.feed_media m WHERE m.id IN (SELECT id FROM pending UNION ALL SELECT id FROM expired)`,
        [cleanupBatch],
      );
      return result.rowCount ?? 0;
    });
  }
}
