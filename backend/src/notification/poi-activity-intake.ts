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
    const results = await Promise.allSettled([this.importDiscussion(), this.importTrips(), this.expire()]);
    for (const result of results) {
      if (result.status === 'rejected') {
        throw result.reason;
      }
    }
  }

  private async importDiscussion() {
    const facts = await this.discussion.pending();
    const legacy = facts.filter(fact => fact.version === 1);
    const digests = facts.filter(fact => fact.version === 2);
    if (legacy.length) {
      const deadline = AbortSignal.timeout(3500);
      const acknowledged = await this.pois.withPublicNotificationTargets([...new Set(legacy.map(fact => fact.poiId))], async (places) => {
        const current = legacy.filter((fact) => {
          const place = places.get(fact.poiId);
          return place?.authorId === fact.recipientId && place.publicEpoch === fact.publicEpoch
            && (!fact.positionRevisionId || place.positionRevisionId === fact.positionRevisionId);
        });
        const comments = await this.discussion.visibleComments(current.flatMap(fact =>
          fact.commentId && fact.positionRevisionId
            ? [{ poiId: fact.poiId, positionRevisionId: fact.positionRevisionId, commentId: fact.commentId }]
            : []), ids => this.identity.publicOrganizers(ids));
        const available = current.filter(fact => fact.kind !== 'poi_comment' || (fact.commentId && comments.has(fact.commentId)));
        return this.discussion.withActive(available.map(fact => fact.factId),
          activeIds => this.complete(legacy, available.filter(fact => activeIds.has(fact.factId)), deadline),
        );
      });
      await this.discussion.acknowledge(acknowledged);
    }
    if (digests.length) {
      const acknowledged = await this.deliver(digests, AbortSignal.timeout(3500));
      await this.discussion.acknowledge([...acknowledged]);
    }
  }

  private async importTrips() {
    const facts = await this.trips.pending();
    const legacy = facts.filter(fact => fact.version === 1);
    const digests = facts.filter(fact => fact.version === 2);
    if (legacy.length) {
      const deadline = AbortSignal.timeout(3500);
      const acknowledged = await this.trips.withActive(legacy.map(fact => fact.factId),
        ids => this.travel.readyTripIds(ids),
        (activeIds, deferredIds) => this.complete(
          legacy.filter(fact => !deferredIds.has(fact.factId)),
          legacy.filter(fact => activeIds.has(fact.factId)),
          deadline,
        ),
      );
      await this.trips.acknowledge(acknowledged);
    }
    if (digests.length) {
      const acknowledged = await this.deliver(digests, AbortSignal.timeout(3500));
      await this.trips.acknowledge([...acknowledged]);
      await this.trips.defer(digests.filter(fact => !acknowledged.has(fact.factId)).map(fact => fact.factId));
    }
  }

  private async complete(batch: readonly PoiActivityFact[], available: readonly PoiActivityFact[], deadline: AbortSignal) {
    deadline.throwIfAborted();
    const candidates = new Set(available.map(fact => fact.factId));
    const completed = available.length ? await this.deliver(available, deadline) : new Set<string>();
    return batch.filter(fact => !candidates.has(fact.factId) || completed.has(fact.factId)).map(fact => fact.factId);
  }

  private expire() {
    return this.database.transaction(client => client.query('SELECT notification.expire_poi_digest_facts()'));
  }

  private deliver(facts: readonly PoiActivityFact[], deadline: AbortSignal) {
    const recipients = [...new Set(facts.map(fact => fact.recipientId))];
    const legacy = facts.filter(fact => fact.version === 1);
    const digests = facts.filter(fact => fact.version === 2);
    return this.database.transaction(async (client) => {
      await client.query('SET LOCAL lock_timeout = \'2s\'');
      deadline.throwIfAborted();
      if (legacy.length) {
        await client.query(
          `INSERT INTO notification.poi_activity_preferences (recipient_user_id)
           SELECT recipient FROM unnest($1::uuid[]) AS recipient ORDER BY recipient ON CONFLICT DO NOTHING`,
          [recipients],
        );
        await client.query(
          `SELECT FROM notification.poi_activity_preferences
           WHERE recipient_user_id = ANY($1::uuid[]) ORDER BY recipient_user_id FOR UPDATE`, [recipients],
        );
        deadline.throwIfAborted();
        await client.query(
          `WITH facts AS MATERIALIZED (
             SELECT f.*, (f."occurredAt" AT TIME ZONE 'UTC')::date AS activity_day
             FROM jsonb_to_recordset($1::jsonb) AS f (
               kind text, "recipientId" uuid, "poiId" uuid, "publicEpoch" uuid, "occurredAt" timestamptz,
               "commentId" uuid, "positionRevisionId" uuid
             )
           )
           INSERT INTO notification.poi_notifications
             (recipient_user_id, poi_id, public_epoch, kind, comment_id, position_revision_id, activity_day)
           SELECT f."recipientId", f."poiId", f."publicEpoch", f.kind, f."commentId",
             CASE WHEN f.kind = 'poi_comment' THEN f."positionRevisionId" END,
             CASE WHEN f.kind <> 'poi_comment' THEN f.activity_day END
           FROM facts f JOIN notification.poi_activity_preferences p ON p.recipient_user_id = f."recipientId"
           WHERE p.enabled AND p.enabled_since < f."occurredAt"
             AND (f.kind = 'poi_comment' OR f.activity_day < (statement_timestamp() AT TIME ZONE 'UTC')::date)
           ORDER BY f."recipientId", f."poiId", f.kind, f.activity_day ON CONFLICT DO NOTHING`, [JSON.stringify(legacy)],
        );
      }
      const results = digests.length
        ? (await client.query<{ fact_id: string }>(
            'SELECT fact_id FROM notification.process_poi_digest_facts($1::jsonb)', [JSON.stringify(digests)],
          )).rows
        : [];
      deadline.throwIfAborted();
      return new Set([...legacy.map(fact => fact.factId), ...results.map(({ fact_id }) => fact_id)]);
    });
  }
}
