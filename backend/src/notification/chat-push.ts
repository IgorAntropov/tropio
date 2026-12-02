import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import { IdentityService } from '../identity/identity.service.js';
import { ChatNotificationFacts } from '../messaging/chat-notification-facts.js';
import type { ChatNotificationFact } from '../messaging/chat-notification-facts.js';
import { chatFactColumns } from './chat-notification-intake.js';
import { NotificationDatabase } from './notification-database.js';
import { NotificationPush } from './notification-push.js';
import type { PushSession } from './notification-push.js';
import type {
  PushResponse,
  PushSender,
} from './web-push.js';

interface Delivery extends ChatNotificationFact {
  session_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  expires_at: Date;
}

interface Claim {
  fact_id: string;
  subscription_id: string;
  attempts: number;
}

const claimLifetime = 5 * 60_000;
const verificationRetryDelay = 15_000;
const keysSql = 'fact_id = $1 AND subscription_id = $2';

type DeliveryOutcome = PushResponse | 'inactive' | 'cancelled' | 'verificationUnavailable' | 'unknown';

@Injectable()
export class ChatPush {
  constructor(
    @Inject(NotificationDatabase) private readonly database: NotificationDatabase,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(ChatNotificationFacts) private readonly source: ChatNotificationFacts,
    @Inject(NotificationPush) private readonly push: NotificationPush,
  ) {}

  async resolve({ userId, sessionId }: PushSession, notificationId: string, subscriptionId: string, confirmSession: () => Promise<PushSession>) {
    return this.database.transaction(async (client) => {
      const { rows: [fact] } = await client.query<ChatNotificationFact>(
        `SELECT ${chatFactColumns} FROM notification.chat_push_deliveries d
         JOIN notification.chat_message_facts f ON f.id = d.fact_id
         JOIN notification.push_subscriptions s ON s.id = d.subscription_id AND s.recipient_user_id = f.recipient_user_id
         WHERE (d.fact_id, d.subscription_id, s.recipient_user_id, s.session_id, s.vapid_public_key) = ($1, $2, $3, $4, $5)
           AND s.chat_enabled_at <= f.occurred_at AND d.status <> 'pending'
         FOR SHARE OF s`,
        [notificationId, subscriptionId, userId, sessionId, this.push.publicKey],
      );
      const destination = fact && await this.source.destination(fact);
      if (!destination) {
        throw new BffProblem('NOT_FOUND');
      }
      const current = await confirmSession();
      if (current.userId !== userId || current.sessionId !== sessionId) {
        throw new BffProblem('NOT_FOUND');
      }
      return {
        conversation_id: fact.conversation_id,
        ...(destination.media_kind && { media_kind: destination.media_kind }),
        ...(destination.attachment_kind && { attachment_kind: destination.attachment_kind }),
      };
    });
  }

  async run(at?: Date) {
    const { sender, publicKey } = this.push;
    if (!sender || !publicKey) {
      return 0;
    }
    const clock = () => at ?? new Date();
    await this.resolveExpired(clock());
    let processed = 0;
    for (; processed < 32; processed++) {
      const claim = await this.claim(clock(), publicKey);
      if (!claim) {
        break;
      }
      await this.deliver(claim, sender, publicKey, clock);
    }
    return processed;
  }

  private async resolveExpired(at: Date) {
    await this.database.transaction(client => client.query(
      `WITH expired_claims AS (
         SELECT fact_id, subscription_id FROM notification.chat_push_deliveries
         WHERE status = 'sending' AND next_attempt_at <= $1 ORDER BY next_attempt_at LIMIT 256 FOR NO KEY UPDATE SKIP LOCKED
       ), uncertain AS (
         UPDATE notification.chat_push_deliveries d SET status = 'unknown' FROM expired_claims e
         WHERE (d.fact_id, d.subscription_id) = (e.fact_id, e.subscription_id)
       ), expired AS (
         SELECT fact_id, subscription_id FROM notification.chat_push_deliveries
         WHERE status = 'pending' AND expires_at <= $1 ORDER BY expires_at LIMIT 256 FOR UPDATE SKIP LOCKED
       ) DELETE FROM notification.chat_push_deliveries d USING expired e
       WHERE (d.fact_id, d.subscription_id) = (e.fact_id, e.subscription_id)`, [at],
    ));
  }

  private async claim(at: Date, publicKey: string) {
    return this.database.transaction(async (client) => {
      const { rows: [claim] } = await client.query<Claim>(
        `WITH due AS (
           SELECT d.fact_id, d.subscription_id FROM notification.chat_push_deliveries d
           JOIN notification.chat_message_facts f ON f.id = d.fact_id
           JOIN notification.push_subscriptions s ON s.id = d.subscription_id AND s.recipient_user_id = f.recipient_user_id
           WHERE d.status = 'pending' AND d.next_attempt_at <= $1 AND d.expires_at > $1 AND s.vapid_public_key = $2
             AND s.chat_enabled_at <= f.occurred_at
           ORDER BY d.next_attempt_at, d.subscription_id, d.fact_id LIMIT 1 FOR NO KEY UPDATE OF d SKIP LOCKED
         ) UPDATE notification.chat_push_deliveries d SET status = 'sending', attempts = d.attempts + 1, next_attempt_at = $3
         FROM due WHERE (d.fact_id, d.subscription_id) = (due.fact_id, due.subscription_id)
         RETURNING d.fact_id, d.subscription_id, d.attempts`, [at, publicKey, new Date(at.getTime() + claimLifetime)],
      );
      return claim;
    });
  }

  private async deliver({ fact_id, subscription_id, attempts }: Claim, sender: PushSender, publicKey: string, clock: () => Date) {
    const keys = [fact_id, subscription_id];
    await this.database.transaction(async (client) => {
      const subscription = await client.query(
        'SELECT 1 FROM notification.push_subscriptions WHERE id = $1 FOR NO KEY UPDATE', [subscription_id],
      );
      if (!subscription.rowCount) {
        return;
      }
      const { rows: [delivery] } = await client.query<Delivery>(
        `SELECT ${chatFactColumns}, s.session_id, s.endpoint, s.p256dh, s.auth, d.expires_at
         FROM notification.chat_push_deliveries d JOIN notification.chat_message_facts f ON f.id = d.fact_id
         JOIN notification.push_subscriptions s ON s.id = d.subscription_id AND s.recipient_user_id = f.recipient_user_id
         WHERE (d.fact_id, d.subscription_id, d.attempts, s.vapid_public_key) = ($1, $2, $3, $4)
           AND d.status = 'sending' AND s.chat_enabled_at <= f.occurred_at FOR NO KEY UPDATE OF d`,
        [...keys, attempts, publicKey],
      );
      if (!delivery) {
        return;
      }
      await client.query('SET LOCAL idle_in_transaction_session_timeout TO \'30s\'');
      const outcome = await this.send(delivery, subscription_id, sender, clock);
      if (outcome === 'verificationUnavailable') {
        const next = new Date(Math.min(clock().getTime() + verificationRetryDelay, delivery.expires_at.getTime()));
        await client.query(
          `UPDATE notification.chat_push_deliveries SET status = 'pending', attempts = attempts - 1, next_attempt_at = $3 WHERE ${keysSql}`,
          [...keys, next],
        );
        return;
      }
      const status = typeof outcome === 'object' ? outcome.statusCode : undefined;
      if (outcome === 'inactive' || status === 404 || status === 410) {
        await client.query('DELETE FROM notification.push_subscriptions WHERE id = $1', [subscription_id]);
        return;
      }
      if (outcome === 'unknown' || (status !== undefined && status >= 200 && status < 300)) {
        await client.query(`UPDATE notification.chat_push_deliveries SET status = $3 WHERE ${keysSql}`, [...keys, outcome === 'unknown' ? 'unknown' : 'sent']);
        return;
      }
      const retryable = status === 408 || status === 429 || (status !== undefined && status >= 500);
      const retryAfter = typeof outcome === 'object' ? outcome.retryAfter ?? 0 : 0;
      const next = new Date(clock().getTime() + Math.max(15 * 2 ** (attempts - 1), retryAfter) * 1000);
      if (retryable && attempts < 7 && next < delivery.expires_at) {
        await client.query(`UPDATE notification.chat_push_deliveries SET status = 'pending', next_attempt_at = $3 WHERE ${keysSql}`, [...keys, next]);
        return;
      }
      await client.query(`DELETE FROM notification.chat_push_deliveries WHERE ${keysSql}`, keys);
    });
  }

  private async send(delivery: Delivery, subscription_id: string, sender: PushSender, clock: () => Date): Promise<DeliveryOutcome> {
    const { session_id, endpoint, p256dh, auth, expires_at, ...fact } = delivery;
    try {
      if (!await this.identity.isPushSessionActive(fact.recipient_user_id, session_id)) {
        return 'inactive';
      }
      if (!(await this.source.eligible([fact])).has(fact.id)) {
        return 'cancelled';
      }
    }
    catch {
      return 'verificationUnavailable';
    }
    const ttl = Math.min(60, Math.floor((expires_at.getTime() - clock().getTime()) / 1000));
    if (ttl <= 0) {
      return 'cancelled';
    }
    try {
      return await sender({ endpoint, keys: { p256dh, auth } }, { kind: 'chat_message', id: fact.id, subscription_id }, ttl);
    }
    catch {
      return 'unknown';
    }
  }
}
