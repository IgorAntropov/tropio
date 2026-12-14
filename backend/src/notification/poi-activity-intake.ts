import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { PoiService } from '../geo/pois/poi.service.js';
import { PoiTripActivity } from '../geo/pois/poi-trip-activity.js';
import { IdentityService } from '../identity/identity.service.js';
import type { PoiActivityFact } from '../poi-activity-fact.js';
import { PoiDiscussionActivity } from '../social/poi-discussion-activity.js';
import { TravelService } from '../travel/travel.service.js';
import { NotificationDatabase } from './notification-database.js';

export const POI_ACTIVITY_WORKER_ENABLED = Symbol('POI activity notifications worker enabled');

interface ActivitySource {
  acknowledge(ids: readonly string[]): Promise<void>;
  withActive<T>(ids: readonly string[], operation: (activeIds: ReadonlySet<string>) => Promise<T>): Promise<T>;
}

@Injectable()
export class PoiActivityIntake implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PoiActivityIntake.name);
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private stopped = false;

  constructor(
    @Inject(NotificationDatabase) private readonly database: NotificationDatabase,
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(PoiTripActivity) private readonly trips: PoiTripActivity,
    @Inject(PoiDiscussionActivity) private readonly discussion: PoiDiscussionActivity,
    @Inject(TravelService) private readonly travel: TravelService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(POI_ACTIVITY_WORKER_ENABLED) private readonly enabled: boolean,
  ) {}

  onApplicationBootstrap() {
    if (this.enabled) {
      this.schedule(0);
    }
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  private schedule(delay: number) {
    if (this.stopped) {
      return;
    }
    this.timer = setTimeout(() => {
      this.running = this.run()
        .catch(() => this.logger.warn('Place activity notifications unavailable, retrying'))
        .then(() => this.schedule(15_000));
    }, delay);
    this.timer.unref();
  }

  async run() {
    const results = await Promise.allSettled([
      this.discussion.pending().then(facts => this.import(this.discussion, facts)),
      this.trips.pending(ids => this.travel.readyTripIds(ids)).then(facts => this.import(this.trips, facts)),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') {
        throw result.reason;
      }
    }
  }

  private async import(source: ActivitySource, facts: readonly PoiActivityFact[]) {
    if (!facts.length) {
      return;
    }
    const places = await this.pois.publicNotificationTargets([...new Set(facts.map(fact => fact.poiId))]);
    const current = facts.filter((fact) => {
      const place = places.get(fact.poiId);
      return place?.authorId === fact.recipientId && place.publicEpoch === fact.publicEpoch
        && (fact.kind !== 'poi_comment' || place.positionRevisionId === fact.positionRevisionId);
    });
    const comments = await this.discussion.visibleComments(current.flatMap(({ poiId, commentId, positionRevisionId }) =>
      commentId && positionRevisionId ? [{ poiId, positionRevisionId, commentId }] : []), ids => this.identity.publicOrganizers(ids));
    const available = current.filter(fact => fact.kind !== 'poi_comment' || (fact.commentId && comments.has(fact.commentId)));
    if (available.length) {
      await source.withActive(available.map(fact => fact.id), async (activeIds) => {
        const active = available.filter(fact => activeIds.has(fact.id));
        if (active.length) {
          await this.deliver(active);
        }
      });
    }
    await source.acknowledge(facts.map(fact => fact.id));
  }

  private deliver(facts: readonly PoiActivityFact[]) {
    const recipients = [...new Set(facts.map(fact => fact.recipientId))];
    const deadline = AbortSignal.timeout(3500);
    return this.database.transaction(async (client) => {
      await client.query('SET LOCAL lock_timeout = \'2s\'');
      deadline.throwIfAborted();
      await client.query(
        `INSERT INTO notification.poi_activity_preferences (recipient_user_id)
         SELECT recipient FROM unnest($1::uuid[]) AS recipient ORDER BY recipient ON CONFLICT DO NOTHING`,
        [recipients],
      );
      deadline.throwIfAborted();
      await client.query(
        `WITH facts AS MATERIALIZED (
           SELECT f.*, (f."occurredAt" AT TIME ZONE 'UTC')::date AS activity_day
           FROM jsonb_to_recordset($1::jsonb) AS f (
             kind text, "recipientId" uuid, "poiId" uuid, "publicEpoch" uuid, "occurredAt" timestamptz,
             "commentId" uuid, "positionRevisionId" uuid
           )
         ), preferences AS MATERIALIZED (
           SELECT recipient_user_id, enabled, enabled_since FROM notification.poi_activity_preferences
           WHERE recipient_user_id = ANY($2::uuid[]) ORDER BY recipient_user_id FOR UPDATE
         )
         INSERT INTO notification.poi_notifications
           (recipient_user_id, poi_id, public_epoch, kind, comment_id, position_revision_id, activity_day, created_at)
         SELECT f."recipientId", f."poiId", f."publicEpoch", f.kind, f."commentId",
           CASE WHEN f.kind = 'poi_comment' THEN f."positionRevisionId" END,
           CASE WHEN f.kind <> 'poi_comment' THEN f.activity_day END,
           date_trunc('milliseconds', statement_timestamp())
         FROM facts f JOIN preferences p ON p.recipient_user_id = f."recipientId"
         WHERE p.enabled AND p.enabled_since < f."occurredAt"
           AND (f.kind = 'poi_comment' OR f.activity_day < (statement_timestamp() AT TIME ZONE 'UTC')::date)
         ORDER BY f."recipientId", f."poiId", f.kind, f.activity_day ON CONFLICT DO NOTHING`,
        [JSON.stringify(facts), recipients],
      );
      deadline.throwIfAborted();
    });
  }
}
