import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import { IdentityService } from '../identity/identity.service.js';
import type { ApplicationEmailSender } from '../mail/application-request-mail.js';
import { TripApplications } from '../travel/trip-applications.js';
import { NotificationDatabase } from './notification-database.js';

export const APPLICATION_EMAIL_SENDER = Symbol('Application email sender');

interface Delivery {
  application_id: string;
  recipient_user_id: string;
  trip_id: string;
  generation: string;
  attempts: number;
}

const initialRetryDelay = 30_000;
const claimLifetime = 5 * 60_000;
const maximumAttempts = 4;
const terminalDeliveryStatus = {
  accepted: 'sent',
  retry: 'failed',
  failed: 'failed',
  unknown: 'unknown',
  cancelled: 'cancelled',
};

@Injectable()
export class ApplicationEmails {
  constructor(
    @Inject(NotificationDatabase) private readonly database: NotificationDatabase,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(TripApplications) private readonly applications: TripApplications,
    @Inject(APPLICATION_EMAIL_SENDER) private readonly sender?: ApplicationEmailSender,
  ) {}

  async preferences(recipient: string) {
    const available = await this.deliveryAvailable(recipient);
    return this.database.transaction(async (client) => {
      const { rows: [preference] } = await client.query<{ enabled: boolean }>(
        `SELECT enabled_at IS NOT NULL AS enabled FROM notification.application_email_preferences
         WHERE recipient_user_id = $1`, [recipient],
      );
      return { available, application_requests: preference?.enabled ?? false };
    });
  }

  async updatePreferences(recipient: string, enabled: boolean, confirmSession: () => Promise<string>) {
    const available = await this.deliveryAvailable(recipient);
    if (enabled && !available) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    return this.database.transaction(async (client) => {
      await client.query(
        `INSERT INTO notification.application_email_preferences (recipient_user_id, enabled_at)
         VALUES ($1, CASE WHEN $2 THEN clock_timestamp() END)
         ON CONFLICT (recipient_user_id) DO UPDATE SET
           enabled_at = CASE WHEN $2 THEN clock_timestamp() END, generation = gen_random_uuid()
         WHERE (application_email_preferences.enabled_at IS NOT NULL) <> $2`, [recipient, enabled],
      );
      if (!enabled) {
        await client.query(
          `UPDATE notification.application_email_deliveries SET status = 'cancelled'
           WHERE recipient_user_id = $1 AND status = 'pending'`, [recipient],
        );
      }
      await confirmSession();
      return { available, application_requests: enabled };
    });
  }

  async run(at?: Date) {
    await this.importFacts();
    const sender = this.sender;
    if (!sender) {
      return;
    }
    const now = () => at ?? new Date();
    await this.markUncertainClaims(now());
    for (let processed = 0; processed < 16; processed++) {
      const delivery = await this.claim(now());
      if (!delivery) {
        break;
      }
      await this.deliver(delivery, sender, now);
    }
  }

  private async deliveryAvailable(recipient: string) {
    return Boolean(this.sender && await this.identity.applicationEmailAddress(recipient));
  }

  private async importFacts() {
    const facts = await this.applications.applicationEmailFacts();
    if (!facts.length) {
      return;
    }
    await this.database.transaction(async (client) => {
      await client.query(
        `WITH eligible AS (
           SELECT f.application_id, f.recipient_user_id, f.trip_id, p.generation, f.occurred_at
           FROM jsonb_to_recordset($1::jsonb) AS f
             (application_id uuid, recipient_user_id uuid, trip_id uuid, occurred_at timestamptz)
           JOIN notification.application_email_preferences p ON p.recipient_user_id = f.recipient_user_id
           WHERE p.enabled_at < f.occurred_at
           ORDER BY p.recipient_user_id FOR SHARE OF p
         )
         INSERT INTO notification.application_email_deliveries (application_id, recipient_user_id, trip_id, generation, next_attempt_at)
         SELECT application_id, recipient_user_id, trip_id, generation, occurred_at FROM eligible
         ON CONFLICT (application_id, recipient_user_id) DO NOTHING`, [JSON.stringify(facts)],
      );
    });
    await this.applications.acknowledgeApplicationEmailFacts(facts.map(fact => fact.application_id));
  }

  private async markUncertainClaims(at: Date) {
    await this.database.transaction(async (client) => {
      await client.query(
        `WITH expired AS (
           SELECT application_id, recipient_user_id FROM notification.application_email_deliveries
           WHERE status = 'sending' AND next_attempt_at <= $1
           ORDER BY next_attempt_at LIMIT 128 FOR NO KEY UPDATE SKIP LOCKED
         )
         UPDATE notification.application_email_deliveries d SET status = 'unknown' FROM expired
         WHERE (d.application_id, d.recipient_user_id) = (expired.application_id, expired.recipient_user_id)`, [at],
      );
    });
  }

  private async claim(at: Date) {
    return this.database.transaction(async (client) => {
      const { rows: [delivery] } = await client.query<Delivery>(
        `WITH due AS (
           SELECT application_id, recipient_user_id FROM notification.application_email_deliveries
           WHERE status = 'pending' AND next_attempt_at <= $1
           ORDER BY next_attempt_at, application_id, recipient_user_id LIMIT 1 FOR NO KEY UPDATE SKIP LOCKED
         )
         UPDATE notification.application_email_deliveries d
         SET status = 'sending', attempts = d.attempts + 1, next_attempt_at = $2 FROM due
         WHERE (d.application_id, d.recipient_user_id) = (due.application_id, due.recipient_user_id)
         RETURNING d.application_id, d.recipient_user_id, d.trip_id, d.generation, d.attempts`,
        [at, new Date(at.getTime() + claimLifetime)],
      );
      return delivery;
    });
  }

  private async deliver(delivery: Delivery, sender: ApplicationEmailSender, now: () => Date) {
    const { application_id, recipient_user_id, generation, attempts } = delivery;
    await this.database.transaction(async (client) => {
      const { rowCount: enabled } = await client.query(
        `SELECT 1 FROM notification.application_email_preferences
         WHERE recipient_user_id = $1 AND generation = $2 AND enabled_at IS NOT NULL FOR SHARE`,
        [recipient_user_id, generation],
      );
      const { rowCount: claimed } = await client.query(
        `SELECT 1 FROM notification.application_email_deliveries
         WHERE application_id = $1 AND recipient_user_id = $2 AND attempts = $3 AND status = 'sending' FOR NO KEY UPDATE`,
        [application_id, recipient_user_id, attempts],
      );
      if (!claimed) {
        return;
      }
      await client.query('SET LOCAL idle_in_transaction_session_timeout TO \'30s\'');
      const outcome = enabled ? await this.send(delivery, sender) : 'cancelled';
      const retry = outcome === 'retry' && attempts < maximumAttempts;
      const next = new Date(now().getTime() + (retry ? initialRetryDelay * 2 ** (attempts - 1) : 0));
      const status = retry ? 'pending' : terminalDeliveryStatus[outcome];
      await client.query(
        `UPDATE notification.application_email_deliveries SET status = $3, next_attempt_at = $4
         WHERE application_id = $1 AND recipient_user_id = $2`, [application_id, recipient_user_id, status, next],
      );
    });
  }

  private async send({ application_id, recipient_user_id, trip_id }: Delivery, sender: ApplicationEmailSender) {
    let email: string | null;
    try {
      if (!await this.applications.canSendApplicationEmail(application_id, trip_id, recipient_user_id)) {
        return 'cancelled';
      }
      email = await this.identity.applicationEmailAddress(recipient_user_id);
      if (!email) {
        return 'cancelled';
      }
    }
    catch {
      return 'retry';
    }
    try {
      return await sender({ email, tripId: trip_id });
    }
    catch {
      return 'unknown';
    }
  }
}
