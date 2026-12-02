import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { IdentityService } from '../identity/identity.service.js';
import type { ChatEmailSender } from '../mail/chat-digest-mail.js';
import type { NotificationEmailDeliveryOutcome } from '../mail/mailpit.js';
import { ChatNotificationFacts } from '../messaging/chat-notification-facts.js';
import type { ChatNotificationFact } from '../messaging/chat-notification-facts.js';
import { chatFactColumns } from './chat-notification-intake.js';
import { NotificationDatabase } from './notification-database.js';

export const CHAT_EMAIL_SENDER = Symbol('Chat email sender');

const hour = 60 * 60_000;
const claimLifetime = 5 * 60_000;
const verificationRetryDelay = 30_000;
const maximumAttempts = 4;
const terminalDeliveryStatus = {
  accepted: 'sent',
  retry: 'failed',
  failed: 'failed',
  unknown: 'unknown',
  cancelled: 'cancelled',
} as const;

type DeliveryOutcome = NotificationEmailDeliveryOutcome | 'cancelled' | 'verificationUnavailable';

interface Claim {
  id: string;
  recipient_user_id: string;
  generation: string;
  attempts: number;
}

@Injectable()
export class ChatEmails {
  constructor(
    @Inject(NotificationDatabase) private readonly database: NotificationDatabase,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(ChatNotificationFacts) private readonly source: ChatNotificationFacts,
    @Inject(CHAT_EMAIL_SENDER) private readonly sender?: ChatEmailSender,
  ) {}

  async preferences(recipient: string) {
    const available = await this.deliveryAvailable(recipient);
    return this.database.transaction(async (client) => {
      const { rows: [preference] } = await client.query<{ enabled: boolean }>(
        `SELECT enabled_at IS NOT NULL AS enabled FROM notification.chat_email_preferences WHERE recipient_user_id = $1`, [recipient],
      );
      return { available, enabled: preference?.enabled ?? false };
    });
  }

  async updatePreferences(recipient: string, enabled: boolean, confirmSession: () => Promise<string>) {
    const available = await this.deliveryAvailable(recipient);
    if (enabled && !available) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    return this.database.transaction(async (client) => {
      await client.query(
        `INSERT INTO notification.chat_email_preferences (recipient_user_id, enabled_at)
         VALUES ($1, CASE WHEN $2 THEN clock_timestamp() END)
         ON CONFLICT (recipient_user_id) DO UPDATE SET
           enabled_at = CASE WHEN $2 THEN clock_timestamp() END, generation = gen_random_uuid()
         WHERE (chat_email_preferences.enabled_at IS NOT NULL) <> $2`, [recipient, enabled],
      );
      if (!enabled) {
        await client.query(
          `UPDATE notification.chat_email_digests SET status = 'cancelled' WHERE recipient_user_id = $1 AND status = 'pending'`, [recipient],
        );
      }
      await confirmSession();
      return { available, enabled };
    });
  }

  async run(at?: Date) {
    const sender = this.sender;
    if (!sender) {
      return;
    }
    const clock = () => at ?? new Date();
    await this.markUncertainClaims(clock());
    for (let processed = 0; processed < 16; processed++) {
      const delivery = await this.claim(clock());
      if (!delivery) {
        break;
      }
      await this.deliver(delivery, sender, clock);
    }
  }

  private async deliveryAvailable(recipient: string) {
    return Boolean(this.sender && await this.identity.applicationEmailAddress(recipient));
  }

  private async markUncertainClaims(at: Date) {
    await this.database.transaction(client => client.query(
      `WITH expired AS (
         SELECT p.recipient_user_id, d.id FROM notification.chat_email_preferences p
         JOIN notification.chat_email_digests d USING (recipient_user_id)
         WHERE d.status = 'sending' AND d.next_attempt_at <= $1
         ORDER BY d.next_attempt_at, p.recipient_user_id LIMIT 128 FOR NO KEY UPDATE OF p SKIP LOCKED
       ), uncertain AS (
         UPDATE notification.chat_email_digests d SET status = 'unknown' FROM expired
         WHERE d.id = expired.id AND d.status = 'sending' AND d.next_attempt_at <= $1
         RETURNING d.recipient_user_id, d.next_attempt_at
       ) UPDATE notification.chat_email_preferences p SET next_digest_at = uncertain.next_attempt_at + interval '1 hour'
       FROM uncertain WHERE p.recipient_user_id = uncertain.recipient_user_id`, [at],
    ));
  }

  private async claim(at: Date) {
    const lease = new Date(at.getTime() + claimLifetime);
    return this.database.transaction(async (client) => {
      const { rows: [recipient] } = await client.query<{ recipient_user_id: string; generation: string; digest_id: string | null }>(
        `SELECT p.recipient_user_id, p.generation, d.id AS digest_id FROM notification.chat_email_preferences p
         LEFT JOIN notification.chat_email_digests d ON d.recipient_user_id = p.recipient_user_id AND d.status IN ('pending', 'sending')
         WHERE p.enabled_at IS NOT NULL AND (p.next_digest_at IS NULL OR p.next_digest_at <= $1)
           AND ((d.status = 'pending' AND d.generation = p.generation AND d.next_attempt_at <= $1) OR (d.id IS NULL AND EXISTS (
             SELECT 1 FROM notification.chat_email_candidates c JOIN notification.chat_message_facts f ON f.id = c.fact_id
             WHERE c.generation = p.generation AND c.digest_id IS NULL AND f.recipient_user_id = p.recipient_user_id
               AND f.occurred_at <= $1 - interval '1 hour'
           )))
         ORDER BY p.next_digest_at NULLS FIRST, p.recipient_user_id LIMIT 1 FOR NO KEY UPDATE OF p SKIP LOCKED`, [at],
      );
      if (!recipient) {
        return;
      }
      const { recipient_user_id, generation, digest_id } = recipient;
      const { rows: [delivery] } = digest_id === null
        ? await client.query<Claim>(
            `INSERT INTO notification.chat_email_digests (recipient_user_id, generation, status, next_attempt_at)
           VALUES ($1, $2, 'sending', $3)
           ON CONFLICT (recipient_user_id) WHERE status IN ('pending', 'sending') DO NOTHING
           RETURNING id, recipient_user_id, generation, attempts`, [recipient_user_id, generation, lease],
          )
        : await client.query<Claim>(
            `UPDATE notification.chat_email_digests SET status = 'sending', attempts = attempts + 1, next_attempt_at = $2
           WHERE id = $1 AND status = 'pending' AND next_attempt_at <= $3
           RETURNING id, recipient_user_id, generation, attempts`, [digest_id, lease, at],
          );
      if (!delivery) {
        return;
      }
      await client.query(
        `UPDATE notification.chat_email_candidates c SET digest_id = $3 FROM notification.chat_message_facts f
         WHERE f.id = c.fact_id AND f.recipient_user_id = $1 AND c.generation = $2 AND c.digest_id IS NULL`,
        [recipient_user_id, generation, delivery.id],
      );
      return delivery;
    });
  }

  private async deliver(delivery: Claim, sender: ChatEmailSender, clock: () => Date) {
    await this.database.transaction(async (client) => {
      const { id, recipient_user_id, generation, attempts } = delivery;
      const { rows: [preference] } = await client.query<{ enabled: boolean }>(
        `SELECT (generation = $2 AND enabled_at IS NOT NULL) AS enabled FROM notification.chat_email_preferences
         WHERE recipient_user_id = $1 FOR NO KEY UPDATE`, [recipient_user_id, generation],
      );
      const { rowCount: sending } = await client.query(
        `SELECT 1 FROM notification.chat_email_digests WHERE id = $1 AND attempts = $2 AND status = 'sending' FOR NO KEY UPDATE`, [id, attempts],
      );
      if (!sending) {
        return;
      }
      await client.query('SET LOCAL idle_in_transaction_session_timeout TO \'30s\'');
      const outcome = preference?.enabled ? await this.send(client, delivery, sender, clock()) : 'cancelled';
      const deferred = outcome === 'verificationUnavailable';
      const retry = outcome === 'retry' && attempts < maximumAttempts;
      const now = clock();
      const delay = deferred ? verificationRetryDelay : (retry ? 30_000 * 2 ** (attempts - 1) : 0);
      const next = new Date(now.getTime() + delay);
      await client.query(
        `UPDATE notification.chat_email_digests SET status = $2, next_attempt_at = $3, attempts = $4 WHERE id = $1`,
        [id, deferred || retry ? 'pending' : terminalDeliveryStatus[outcome], next, deferred ? attempts - 1 : attempts],
      );
      if (outcome === 'accepted' || outcome === 'unknown') {
        await client.query(
          'UPDATE notification.chat_email_preferences SET next_digest_at = $2 WHERE recipient_user_id = $1',
          [recipient_user_id, new Date(now.getTime() + hour)],
        );
      }
    });
  }

  private async send(client: PoolClient, { id, recipient_user_id }: Claim, sender: ChatEmailSender, at: Date): Promise<DeliveryOutcome> {
    const { rows } = await client.query<ChatNotificationFact & { due: boolean }>(
      `SELECT ${chatFactColumns}, f.occurred_at <= $2::timestamptz - interval '1 hour' AS due
       FROM notification.chat_email_candidates c JOIN notification.chat_message_facts f ON f.id = c.fact_id WHERE c.digest_id = $1`, [id, at],
    );
    let eligible: Set<string>;
    let email: string | null;
    try {
      email = await this.identity.applicationEmailAddress(recipient_user_id);
      eligible = await this.source.eligible(rows);
    }
    catch {
      return 'verificationUnavailable';
    }
    const triggered = rows.some(fact => fact.due && eligible.has(fact.id));
    let outcome: NotificationEmailDeliveryOutcome | 'cancelled' = 'cancelled';
    if (email && triggered) {
      try {
        outcome = await sender({ id, email, unreadCount: eligible.size });
      }
      catch {
        outcome = 'unknown';
      }
    }
    await client.query(
      `DELETE FROM notification.chat_email_candidates WHERE digest_id = $1 AND fact_id <> ALL ($2::uuid[])`, [id, [...eligible]],
    );
    if (email && !triggered) {
      await client.query('UPDATE notification.chat_email_candidates SET digest_id = NULL WHERE digest_id = $1', [id]);
    }
    return outcome;
  }
}
