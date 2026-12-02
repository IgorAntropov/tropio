import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { IdentityService } from '../identity/identity.service.js';
import { CatalogService } from '../publication/catalog.service.js';
import { NotificationDatabase } from './notification-database.js';
import { createPushSender } from './web-push.js';
import type {
  PushSender,
  PushSubscription,
  WebPushConfiguration,
} from './web-push.js';

export const WEB_PUSH_CONFIGURATION = Symbol('Web Push configuration');
export const WEB_PUSH_SENDER = Symbol('Web Push sender');

export interface PushSession {
  userId: string;
  sessionId: string;
}

const pushCategories = {
  reminders: { enabledAt: 'reminders_enabled_at', otherEnabledAt: 'chat_enabled_at', deliveries: 'push_deliveries' },
  chat: { enabledAt: 'chat_enabled_at', otherEnabledAt: 'reminders_enabled_at', deliveries: 'chat_push_deliveries' },
} as const;

export type PushCategory = keyof typeof pushCategories;

interface Delivery {
  notification_id: string;
  subscription_id: string;
  recipient_user_id: string;
  session_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  trip_id: string;
  participant_entry_id: string;
  meeting_at: Date;
  expires_at: Date;
  attempts: number;
}

const deliveryKeys = 'notification_id = $1 AND subscription_id = $2';

@Injectable()
export class NotificationPush {
  readonly publicKey: string | null;
  readonly sender?: PushSender;

  constructor(
    @Inject(NotificationDatabase) private readonly database: NotificationDatabase,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(WEB_PUSH_CONFIGURATION) configuration?: WebPushConfiguration,
    @Inject(WEB_PUSH_SENDER) sender?: PushSender,
  ) {
    this.publicKey = configuration?.publicKey ?? null;
    this.sender = configuration && (sender ?? createPushSender(configuration));
  }

  async enabled({ userId, sessionId }: PushSession, id: string, category: PushCategory = 'reminders') {
    if (!this.publicKey) {
      return false;
    }
    return this.database.transaction(async (client) => {
      const { rowCount } = await client.query(
        `SELECT 1 FROM notification.push_subscriptions
         WHERE id = $1 AND recipient_user_id = $2 AND session_id = $3 AND vapid_public_key = $4
           AND ${pushCategories[category].enabledAt} IS NOT NULL`,
        [id, userId, sessionId, this.publicKey],
      );
      return Boolean(rowCount);
    });
  }

  async subscribe({ userId, sessionId }: PushSession, id: string, subscription: PushSubscription, category: PushCategory = 'reminders') {
    if (!this.publicKey) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    await this.database.transaction(async (client) => {
      const { enabledAt } = pushCategories[category];
      const identity = [id, userId, sessionId, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth, this.publicKey];
      const { rowCount } = await client.query(
        `INSERT INTO notification.push_subscriptions
           (id, recipient_user_id, session_id, endpoint, p256dh, auth, vapid_public_key, reminders_enabled_at, chat_enabled_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7,
           CASE WHEN $8 = 'reminders' THEN clock_timestamp() END, CASE WHEN $8 = 'chat' THEN clock_timestamp() END)
         ON CONFLICT DO NOTHING`, [...identity, category],
      );
      if (rowCount) {
        return;
      }
      const existing = await client.query(
        `UPDATE notification.push_subscriptions SET ${enabledAt} = coalesce(${enabledAt}, clock_timestamp())
         WHERE (id, recipient_user_id, session_id, endpoint, p256dh, auth, vapid_public_key) = ($1, $2, $3, $4, $5, $6, $7)`, identity,
      );
      if (!existing.rowCount) {
        throw new BffProblem('PUSH_SUBSCRIPTION_CONFLICT');
      }
    });
  }

  async unsubscribe({ userId, sessionId }: PushSession, id: string, category: PushCategory = 'reminders') {
    await this.database.transaction(async (client) => {
      const { enabledAt, otherEnabledAt, deliveries } = pushCategories[category];
      const { rows: [subscription] } = await client.query<{ other_enabled: boolean }>(
        `SELECT ${otherEnabledAt} IS NOT NULL AS other_enabled FROM notification.push_subscriptions
         WHERE id = $1 AND recipient_user_id = $2 AND session_id = $3 AND ${enabledAt} IS NOT NULL FOR NO KEY UPDATE`,
        [id, userId, sessionId],
      );
      if (!subscription) {
        return;
      }
      if (subscription.other_enabled) {
        await client.query(`UPDATE notification.push_subscriptions SET ${enabledAt} = NULL WHERE id = $1`, [id]);
        await client.query(`DELETE FROM notification.${deliveries} WHERE subscription_id = $1`, [id]);
      }
      else {
        await client.query('DELETE FROM notification.push_subscriptions WHERE id = $1', [id]);
      }
    });
  }

  async runDelivery(at?: Date) {
    const sender = this.sender;
    const publicKey = this.publicKey;
    if (!sender || !publicKey) {
      return 0;
    }
    const clock = () => at ?? new Date();
    await this.database.transaction(async (client) => {
      await client.query(
        `WITH expired AS (
           SELECT notification_id, subscription_id FROM notification.push_deliveries
           WHERE expires_at <= $1 ORDER BY expires_at LIMIT 256 FOR UPDATE SKIP LOCKED
         ) DELETE FROM notification.push_deliveries d USING expired
         WHERE (d.notification_id, d.subscription_id) = (expired.notification_id, expired.subscription_id)`,
        [clock()],
      );
    });
    let processed = 0;
    for (; processed < 32; processed++) {
      const found = await this.database.transaction(async (client) => {
        const { rows: [delivery] } = await client.query<Delivery>(
          `SELECT d.notification_id, d.subscription_id, s.recipient_user_id, s.session_id, s.endpoint, s.p256dh, s.auth,
             n.trip_id, n.participant_entry_id, n.meeting_at, d.expires_at, d.attempts
           FROM notification.push_deliveries d
           JOIN notification.push_subscriptions s ON s.id = d.subscription_id
           JOIN notification.notifications n ON n.id = d.notification_id
           WHERE d.next_attempt_at <= $1 AND d.expires_at > $1 AND s.vapid_public_key = $2
             AND s.reminders_enabled_at <= n.meeting_at - n.lead_hours * interval '1 hour'
           ORDER BY d.next_attempt_at, d.subscription_id, d.notification_id LIMIT 1 FOR NO KEY UPDATE OF s, d SKIP LOCKED`,
          [clock(), publicKey],
        );
        if (!delivery) {
          return false;
        }
        await client.query('SET LOCAL idle_in_transaction_session_timeout TO \'30s\'');
        await this.deliver(client, delivery, sender, clock);
        return true;
      });
      if (!found) {
        break;
      }
    }
    return processed;
  }

  private async deliver(client: PoolClient, delivery: Delivery, sender: PushSender, clock: () => Date) {
    const { recipient_user_id, session_id, trip_id, participant_entry_id, meeting_at, expires_at, notification_id, subscription_id } = delivery;
    const keys = [notification_id, subscription_id];
    let statusCode: number | undefined;
    let retryAfter: number | undefined;
    let active = true;
    let authorized = true;
    try {
      active = await this.identity.isPushSessionActive(recipient_user_id, session_id);
      if (active) {
        const [trip] = await this.catalog.meetingReminderTrips(recipient_user_id, [trip_id]);
        authorized = trip?.lifecycle === 'planned' && trip.participant_entry_id === participant_entry_id
          && Date.parse(trip.meeting_at) === meeting_at.getTime();
      }
      const ttl = Math.min(60, Math.floor((expires_at.getTime() - clock().getTime()) / 1000));
      if (active && authorized && ttl > 0) {
        ({ statusCode, retryAfter } = await sender({ endpoint: delivery.endpoint, keys: { p256dh: delivery.p256dh, auth: delivery.auth } }, {
          kind: 'trip_meeting_reminder',
          id: notification_id,
          subscription_id,
        }, ttl));
      }
      else if (ttl <= 0) {
        authorized = false;
      }
    }
    catch {
      statusCode = undefined;
    }
    if (!active || statusCode === 404 || statusCode === 410) {
      await client.query('DELETE FROM notification.push_subscriptions WHERE id = $1', [subscription_id]);
      return;
    }
    const attempts = delivery.attempts + 1;
    const temporary = statusCode === undefined || statusCode === 408 || statusCode === 429 || statusCode >= 500;
    const delay = Math.max(15 * 2 ** delivery.attempts, retryAfter ?? 0);
    const next = new Date(clock().getTime() + delay * 1000);
    if (authorized && temporary && attempts < 7 && next < expires_at) {
      await client.query(`UPDATE notification.push_deliveries SET attempts = $3, next_attempt_at = $4 WHERE ${deliveryKeys}`, [...keys, attempts, next]);
      return;
    }
    await client.query(`DELETE FROM notification.push_deliveries WHERE ${deliveryKeys}`, keys);
  }
}
