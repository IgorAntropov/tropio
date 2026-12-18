import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { DepartureChanges } from '../travel/departure-changes.js';
import { DepartureReschedules } from '../travel/departure-reschedules.js';
import { TripApplications } from '../travel/trip-applications.js';
import { TripFriendInvitations } from '../travel/trip-friend-invitations.js';
import { NotificationDatabase } from './notification-database.js';

@Injectable()
export class ApplicationNotificationIntake {
  constructor(
    @Inject(NotificationDatabase) private readonly database: NotificationDatabase,
    @Inject(TripApplications) private readonly applications: TripApplications,
    @Inject(TripFriendInvitations) private readonly friendInvitations: TripFriendInvitations,
    @Inject(DepartureChanges) private readonly departureChanges: DepartureChanges,
    @Inject(DepartureReschedules) private readonly departureReschedules: DepartureReschedules,
  ) {}

  async run() {
    const results = await Promise.allSettled([
      this.importApplications(),
      this.importParticipationConfirmations(),
      this.importApplicationDeclines(),
      this.importParticipantRemovals(),
      this.importFriendInvitations(),
      this.importDepartureCancellations(),
      this.importDepartureReschedules(),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') {
        throw result.reason;
      }
    }
  }

  private async importDepartureCancellations() {
    const facts = await this.departureChanges.pendingCancellationFacts();
    if (!facts.length) {
      return;
    }
    await this.database.transaction(async (client) => {
      await client.query(
        `INSERT INTO notification.notifications
           (kind, departure_change_id, recipient_user_id, trip_id, created_at, departure_title,
            departure_start_date, departure_end_date, departure_explanation)
         SELECT 'trip_departure_cancelled', operation_id, recipient_user_id, trip_id, date_trunc('milliseconds', occurred_at),
           departure_title, start_date, end_date, explanation
         FROM jsonb_to_recordset($1::jsonb) AS f
           (event_id uuid, operation_id uuid, recipient_user_id uuid, trip_id uuid, occurred_at timestamptz,
            departure_title text, start_date date, end_date date, explanation text)
         ORDER BY occurred_at, event_id
         ON CONFLICT (recipient_user_id, departure_change_id) WHERE kind = 'trip_departure_cancelled' DO NOTHING`,
        [JSON.stringify(facts)],
      );
    });
    await this.departureChanges.acknowledgeCancellationFacts(facts.map(fact => fact.event_id));
  }

  private async importDepartureReschedules() {
    const facts = await this.departureReschedules.pendingRescheduleFacts();
    if (!facts.length) {
      return;
    }
    await this.database.transaction(async (client) => {
      await client.query(
        `INSERT INTO notification.notifications
           (kind, departure_change_id, recipient_user_id, trip_id, created_at, departure_title,
            departure_start_date, departure_end_date, departure_new_start_date, departure_new_end_date, departure_explanation)
         SELECT 'trip_departure_rescheduled', operation_id, recipient_user_id, trip_id, date_trunc('milliseconds', occurred_at),
           departure_title, start_date, end_date, new_start_date, new_end_date, explanation
         FROM jsonb_to_recordset($1::jsonb) AS f
           (event_id uuid, operation_id uuid, recipient_user_id uuid, trip_id uuid, occurred_at timestamptz,
            departure_title text, start_date date, end_date date, new_start_date date, new_end_date date, explanation text)
         ORDER BY occurred_at, event_id
         ON CONFLICT (recipient_user_id, departure_change_id) WHERE kind = 'trip_departure_rescheduled' DO NOTHING`,
        [JSON.stringify(facts)],
      );
    });
    await this.departureReschedules.acknowledgeRescheduleFacts(facts.map(fact => fact.event_id));
  }

  private async importApplications() {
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

  private async importParticipationConfirmations() {
    const facts = await this.applications.participationConfirmationFacts();
    if (!facts.length) {
      return;
    }
    await this.database.transaction(async (client) => {
      await client.query(
        `INSERT INTO notification.notifications (kind, participant_entry_id, recipient_user_id, trip_id, created_at)
         SELECT 'trip_participant_confirmed', participant_entry_id, recipient_user_id, trip_id, date_trunc('milliseconds', occurred_at)
         FROM jsonb_to_recordset($1::jsonb) AS f
           (participant_entry_id uuid, recipient_user_id uuid, trip_id uuid, occurred_at timestamptz)
         ORDER BY occurred_at, participant_entry_id
         ON CONFLICT (recipient_user_id, participant_entry_id) WHERE kind = 'trip_participant_confirmed' DO NOTHING`,
        [JSON.stringify(facts)],
      );
    });
    await this.applications.acknowledgeParticipationConfirmationFacts(facts.map(fact => fact.participant_entry_id));
  }

  private async importApplicationDeclines() {
    const facts = await this.applications.applicationDeclineFacts();
    if (!facts.length) {
      return;
    }
    await this.database.transaction(async (client) => {
      await client.query(
        `INSERT INTO notification.notifications (kind, application_id, recipient_user_id, trip_id, created_at)
         SELECT 'trip_application_declined', application_id, recipient_user_id, trip_id, date_trunc('milliseconds', occurred_at)
         FROM jsonb_to_recordset($1::jsonb) AS f
           (application_id uuid, recipient_user_id uuid, trip_id uuid, occurred_at timestamptz)
         ORDER BY occurred_at, application_id
         ON CONFLICT (recipient_user_id, application_id) DO NOTHING`,
        [JSON.stringify(facts)],
      );
    });
    await this.applications.acknowledgeApplicationDeclineFacts(facts.map(fact => fact.application_id));
  }

  private async importParticipantRemovals() {
    const facts = await this.applications.participantRemovalFacts();
    if (!facts.length) {
      return;
    }
    await this.database.transaction(async (client) => {
      await client.query(
        `INSERT INTO notification.notifications (kind, participant_entry_id, recipient_user_id, trip_id, created_at)
         SELECT 'trip_participant_removed', participant_entry_id, recipient_user_id, trip_id, date_trunc('milliseconds', occurred_at)
         FROM jsonb_to_recordset($1::jsonb) AS f
           (participant_entry_id uuid, recipient_user_id uuid, trip_id uuid, occurred_at timestamptz)
         ORDER BY occurred_at, participant_entry_id
         ON CONFLICT (recipient_user_id, participant_entry_id) WHERE kind = 'trip_participant_removed' DO NOTHING`,
        [JSON.stringify(facts)],
      );
    });
    await this.applications.acknowledgeParticipantRemovalFacts(facts.map(fact => fact.participant_entry_id));
  }

  private async importFriendInvitations() {
    const facts = await this.friendInvitations.pendingFacts();
    if (!facts.length) {
      return;
    }
    await this.database.transaction(async (client) => {
      await client.query(
        `INSERT INTO notification.notifications (kind, invitation_id, recipient_user_id, trip_id, organizer_user_id, created_at)
         SELECT 'trip_friend_invitation', invitation_id, recipient_user_id, trip_id, organizer_user_id, date_trunc('milliseconds', occurred_at)
         FROM jsonb_to_recordset($1::jsonb) AS f
           (invitation_id uuid, recipient_user_id uuid, trip_id uuid, organizer_user_id uuid, occurred_at timestamptz)
         ORDER BY occurred_at, invitation_id
         ON CONFLICT (recipient_user_id, invitation_id) WHERE kind = 'trip_friend_invitation' DO NOTHING`,
        [JSON.stringify(facts)],
      );
    });
    await this.friendInvitations.acknowledgeFacts(facts.map(fact => fact.event_id));
  }
}
