import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { TripApplications } from '../travel/trip-applications.js';
import { NotificationDatabase } from './notification-database.js';

@Injectable()
export class ApplicationNotificationIntake {
  constructor(
    @Inject(NotificationDatabase) private readonly database: NotificationDatabase,
    @Inject(TripApplications) private readonly applications: TripApplications,
  ) {}

  async run() {
    const facts = await this.applications.applicationFacts();
    if (!facts.length) {
      return;
    }
    await this.database.transaction(async (client) => {
      await client.query(
        `WITH facts AS MATERIALIZED (
           SELECT * FROM jsonb_to_recordset($1::jsonb) AS f
             (application_id uuid, recipient_user_id uuid, trip_id uuid, occurred_at timestamptz)
         ), inbox AS (
           INSERT INTO notification.notifications (kind, application_id, recipient_user_id, trip_id, created_at)
           SELECT 'trip_application_created', application_id, recipient_user_id, trip_id, date_trunc('milliseconds', occurred_at)
           FROM facts ORDER BY occurred_at, application_id
           ON CONFLICT (recipient_user_id, application_id) DO NOTHING
         ), eligible AS (
           SELECT f.application_id, f.recipient_user_id, f.trip_id, p.generation, f.occurred_at
           FROM facts f JOIN notification.application_email_preferences p ON p.recipient_user_id = f.recipient_user_id
           WHERE p.enabled_at < f.occurred_at
           ORDER BY p.recipient_user_id, f.occurred_at, f.application_id FOR SHARE OF p
         )
         INSERT INTO notification.application_email_deliveries (application_id, recipient_user_id, trip_id, generation, next_attempt_at)
         SELECT application_id, recipient_user_id, trip_id, generation, occurred_at FROM eligible
         ON CONFLICT (application_id, recipient_user_id) DO NOTHING`, [JSON.stringify(facts)],
      );
    });
    await this.applications.acknowledgeApplicationFacts(facts.map(fact => fact.application_id));
  }
}
