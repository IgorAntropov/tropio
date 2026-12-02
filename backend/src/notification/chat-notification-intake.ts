import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { ChatNotificationFacts } from '../messaging/chat-notification-facts.js';
import { NotificationDatabase } from './notification-database.js';
import { NotificationPush } from './notification-push.js';

export const chatFactColumns = `f.id, f.conversation_id, f.message_id, f.recipient_user_id, f.participant_id,
  to_char(f.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at`;

@Injectable()
export class ChatNotificationIntake {
  constructor(
    @Inject(NotificationDatabase) private readonly database: NotificationDatabase,
    @Inject(ChatNotificationFacts) private readonly source: ChatNotificationFacts,
    @Inject(NotificationPush) private readonly push: NotificationPush,
  ) {}

  async run() {
    for (let batch = 0; batch < 10; batch++) {
      const facts = await this.source.pending();
      if (!facts.length) {
        return;
      }
      await this.database.transaction(client => client.query(
        `WITH imported AS (
           INSERT INTO notification.chat_message_facts (id, conversation_id, message_id, recipient_user_id, participant_id, occurred_at)
           SELECT id, conversation_id, message_id, recipient_user_id, participant_id, occurred_at
           FROM jsonb_to_recordset($1::jsonb) AS fact(
             id uuid, conversation_id uuid, message_id uuid, recipient_user_id uuid, participant_id uuid, occurred_at timestamptz
           ) ORDER BY id ON CONFLICT (id) DO NOTHING RETURNING id, recipient_user_id, occurred_at
         ), push AS (
           INSERT INTO notification.chat_push_deliveries (fact_id, subscription_id, next_attempt_at, expires_at)
           SELECT f.id, s.id, f.occurred_at, statement_timestamp() + interval '1 hour'
           FROM imported f JOIN notification.push_subscriptions s USING (recipient_user_id)
           WHERE s.vapid_public_key = $2 AND s.chat_enabled_at <= f.occurred_at
           FOR KEY SHARE OF s
         )
         INSERT INTO notification.chat_email_candidates (fact_id, generation)
         SELECT f.id, p.generation FROM imported f JOIN notification.chat_email_preferences p USING (recipient_user_id)
         WHERE p.enabled_at <= f.occurred_at`,
        [JSON.stringify(facts), this.push.publicKey],
      ));
      await this.source.acknowledge(facts.map(fact => fact.id));
    }
  }
}
