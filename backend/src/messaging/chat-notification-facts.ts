import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import type { TripChatRecipientCheck } from '../travel/trip-chat-access.js';
import { TripChatAccess } from '../travel/trip-chat-access.js';
import type { ConversationMediaKind } from './conversation-media-input.js';
import { MessagingDatabase } from './messaging-database.js';

export type ChatNotificationFact = {
  id: string;
  conversation_id: string;
  message_id: string;
  recipient_user_id: string;
  participant_id: string | null;
  occurred_at: string;
};

type MediaFact = { id: string; media_kind: ConversationMediaKind | null; attachment_kind: 'attachments' | 'location' | null };
type UnreadRecipient = Omit<TripChatRecipientCheck, 'trip_id'> & MediaFact & { trip_id: string | null };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const factTimestampSql = `to_char(f.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const previewKindsSql = `cm.kind AS media_kind,
  CASE WHEN m.attachment_count > 0 THEN 'attachments' WHEN m.location IS NOT NULL THEN 'location' END AS attachment_kind`;
const unreadFactsSql = `
  JOIN messaging.messages m ON (m.conversation_id, m.id) = (f.conversation_id, f.message_id)
  JOIN messaging.conversations c ON c.id = f.conversation_id
  LEFT JOIN messaging.conversation_media cm ON cm.id = m.media_id
  LEFT JOIN messaging.read_positions r ON (r.conversation_id, r.user_id) = (f.conversation_id, f.recipient_user_id)
  WHERE m.sender_id <> f.recipient_user_id AND m.position > coalesce(r.message_position, 0)
    AND (c.kind = 'trip' OR (f.participant_id IS NULL AND f.recipient_user_id IN (c.direct_user_low_id, c.direct_user_high_id)))`;

@Injectable()
export class ChatNotificationFacts {
  constructor(
    @Inject(MessagingDatabase) private readonly database: MessagingDatabase,
    @Inject(TripChatAccess) private readonly travel: TripChatAccess,
  ) {}

  async pending(): Promise<ChatNotificationFact[]> {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<ChatNotificationFact>(
        `SELECT f.id, f.conversation_id, f.message_id, f.recipient_user_id, f.participant_id, ${factTimestampSql} AS occurred_at
         FROM messaging.chat_notification_facts f WHERE f.acknowledged_at IS NULL
         ORDER BY f.occurred_at, f.id LIMIT 100`,
      );
      return rows;
    });
  }

  async acknowledge(ids: string[]): Promise<void> {
    if (!ids.length) {
      return;
    }
    await this.database.transaction(client => client.query(
      `UPDATE messaging.chat_notification_facts SET acknowledged_at = statement_timestamp()
       WHERE id = ANY ($1::uuid[]) AND acknowledged_at IS NULL`,
      [ids],
    ));
  }

  async eligible(facts: readonly ChatNotificationFact[]): Promise<Set<string>> {
    return new Set((await this.eligibleWithMedia(facts)).map(fact => fact.id));
  }

  async destination(fact: ChatNotificationFact) {
    const [available] = await this.eligibleWithMedia([fact]);
    return available && { media_kind: available.media_kind, ...(available.attachment_kind && { attachment_kind: available.attachment_kind }) };
  }

  private async eligibleWithMedia(facts: readonly ChatNotificationFact[]): Promise<MediaFact[]> {
    const requested = facts.filter(fact => uuidPattern.test(fact.id));
    if (!requested.length) {
      return [];
    }
    const { rows: unread } = await this.database.transaction(client => client.query<UnreadRecipient>(
      `SELECT f.id, c.trip_id, f.recipient_user_id, f.participant_id, ${previewKindsSql} FROM jsonb_to_recordset($1::jsonb)
         AS requested(id uuid, conversation_id text, message_id text, recipient_user_id text, participant_id text, occurred_at text)
       JOIN messaging.chat_notification_facts f ON f.id = requested.id
         AND (f.conversation_id::text, f.message_id::text, f.recipient_user_id::text) =
             (requested.conversation_id, requested.message_id, requested.recipient_user_id)
         AND f.participant_id::text IS NOT DISTINCT FROM requested.participant_id
         AND ${factTimestampSql} = requested.occurred_at
       ${unreadFactsSql}`,
      [JSON.stringify(requested)],
    ));
    const groups = unread.flatMap(({ trip_id, id, recipient_user_id, participant_id }) =>
      trip_id === null
        ? []
        : [{
            id,
            trip_id,
            recipient_user_id,
            participant_id,
          }]);
    if (!groups.length) {
      return unread;
    }
    const acceptedGroups = await this.travel.notificationRecipients(groups).catch(() => {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    });
    const accepted = unread.filter(fact => fact.trip_id === null || acceptedGroups.has(fact.id)).map(fact => fact.id);
    if (!accepted.length) {
      return [];
    }
    const { rows } = await this.database.transaction(client => client.query<MediaFact>(
      `SELECT f.id, ${previewKindsSql} FROM messaging.chat_notification_facts f ${unreadFactsSql}
       AND f.id = ANY ($1::uuid[])`,
      [accepted],
    ));
    return rows;
  }
}
