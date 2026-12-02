import { EventEmitter } from 'node:events';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { uuid } from '../identity/identity-input.js';
import type { GroupChatMetadata } from '../travel/trip-chat-access.js';
import type { ConversationIdentity } from './conversation-access.js';
import { ConversationAccess } from './conversation-access.js';
import {
  attachmentIdsInput,
  locationInput,
} from './conversation-attachment-input.js';
import type {
  ConversationAttachmentsInput,
  ConversationAttachmentUpload,
  ConversationLocation,
} from './conversation-attachment-input.js';
import {
  ConversationAttachments,
  messageAttachmentsColumn,
  publishMessageAttachments,
} from './conversation-attachments.js';
import type { MessageAttachment } from './conversation-attachments.js';
import {
  cursorParts,
  encodeCursor,
  messagePosition,
  scopeFor,
} from './conversation-cursor.js';
import type { ConversationMediaUpload } from './conversation-media-input.js';
import type { MessageMedia } from './conversation-media.js';
import {
  claimUnpublishedMedia,
  ConversationMedia,
  messageMediaColumns,
} from './conversation-media.js';
import type { MessageRow } from './conversation-message.js';
import {
  addMessageListens,
  message,
  messageAuthorIds,
  messageColumns,
  messageForViewer,
  readPosition,
  requireConversationMessage,
  utcTimestamp,
} from './conversation-message.js';
import {
  conversationMessageWindow,
  searchConversationMessages,
} from './conversation-message-search.js';
import {
  canonicalReactionEmoji,
  canonicalReactionIds,
} from './conversation-reaction-input.js';
import {
  changeMessageReaction,
  messageReactions,
  reactionUsers,
} from './conversation-reactions.js';
import {
  acknowledgeMessageDelivery,
  addOwnReceiptStatuses,
  canonicalReceiptIds,
  messageReaderPage,
  messageReceiptStatuses,
  recordMessageReads,
} from './conversation-receipts.js';
import type {
  ListSearch,
  MessageSearch,
} from './conversation-search-input.js';
import { MessagingDatabase } from './messaging-database.js';

type ConversationRow = { id: string } & (
  { kind: 'trip'; trip_id: string; direct_user_low_id: null; direct_user_high_id: null }
  | { kind: 'direct'; trip_id: null; direct_user_low_id: string; direct_user_high_id: string }
);
type ActivityRow = {
  activity_at: string;
  read_position: string | null;
  unread_count: number;
  media: MessageMedia | null;
  attachments: MessageAttachment[] | null;
  location: ConversationLocation | null;
} & (
  { message_id: string; sender_id: string; text: string; message_at: string; position: string }
  | { message_id: null; sender_id: null; text: null; message_at: null; position: null }
);
type ListPosition = { id: string; activity_at: string };
type ListedConversation = ConversationRow & ListPosition;
type VisibleConversation = { conversation: ListedConversation; groupWrite: boolean };
type MessageCommand = {
  body: string;
  replyTo: string | null;
  mediaId: string | null;
  attachmentIds: string[];
  location: ConversationLocation | null;
};
type UploadScope = { id: string; conversationId: string; actor: string };

const pageSize = 50;
const mediaUploadSlots = 2;
const conversationColumns = 'id, kind, trip_id, direct_user_low_id, direct_user_high_id';
const activityTimestamp = 'coalesce(c.last_message_at, c.created_at)';
const activityColumn = `${utcTimestamp(activityTimestamp)} AS activity_at`;
const listCursorScope = 'list-activity-v1';

export { messageForViewer } from './conversation-message.js';

function canonicalId(value: string) {
  return uuid(value).toLowerCase();
}

function peerId(chat: Extract<ConversationRow, { kind: 'direct' }>, actorId: string) {
  return chat.direct_user_low_id === actorId ? chat.direct_user_high_id : chat.direct_user_low_id;
}

function listPosition(cursor: string, actorId: string, scope = listCursorScope): ListPosition {
  const [id, at] = cursorParts(cursor, scope, actorId, 2);
  const millis = at!.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3})\d{3}Z$/u)?.[1];
  const date = new Date(millis + 'Z');
  if (!millis || !Number.isFinite(date.valueOf()) || date.toISOString() !== millis + 'Z') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { id: canonicalId(id!), activity_at: at! };
}

function historyPosition(cursor: string, conversationId: string) {
  return messagePosition(cursorParts(cursor, 'history', conversationId, 1)[0]);
}

function messageText(value: string, hasMedia: boolean) {
  if (typeof value !== 'string') {
    throw new BffProblem('INVALID_REQUEST');
  }
  const text = value.trim();
  if ((!text && !hasMedia) || text.includes('\0') || /[\uD800-\uDFFF]/u.test(text) || [...text].length > 2000) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return text;
}

function writeAllowed(decision: boolean | null) {
  if (decision === null) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return decision;
}

async function ensureTripConversation(client: PoolClient, tripId: string) {
  await client.query(
    'INSERT INTO messaging.conversations (kind, trip_id) VALUES (\'trip\', $1) ON CONFLICT (trip_id) DO NOTHING',
    [tripId],
  );
  const { rows } = await client.query<ConversationRow>(
    `SELECT ${conversationColumns} FROM messaging.conversations WHERE trip_id = $1`,
    [tripId],
  );
  return rows[0]!;
}

async function directConversation(client: PoolClient, actorId: string, peer: string) {
  const { rows } = await client.query<ConversationRow>(
    `SELECT ${conversationColumns} FROM messaging.conversations
     WHERE (direct_user_low_id, direct_user_high_id) = (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))`,
    [actorId, peer],
  );
  return rows[0];
}

function commandMatches(previous: MessageRow, command: MessageCommand) {
  const files = previous.attachments ?? [];
  return previous.text === command.body && previous.reply_to_message_id === command.replyTo && previous.media_id === command.mediaId
    && files.length === command.attachmentIds.length && files.every((file, index) => file.id === command.attachmentIds[index])
    && previous.location?.latitude === command.location?.latitude && previous.location?.longitude === command.location?.longitude;
}

async function committedMessage(client: PoolClient, conversationId: string, senderId: string, command: string, contents: MessageCommand) {
  const { rows: [previous] } = await client.query<MessageRow>(
    `SELECT ${messageColumns} FROM messaging.messages m WHERE (conversation_id, sender_id, client_message_id) = ($1, $2, $3)`,
    [conversationId, senderId, command],
  );
  if (previous && !commandMatches(previous, contents)) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  return previous && message({ ...previous, receipt_status: 'sent' });
}

async function lockConversation(client: PoolClient, id: string) {
  await client.query('SELECT id FROM messaging.conversations WHERE id = $1 FOR NO KEY UPDATE', [id]);
}

async function activity(client: PoolClient, actorId: string, chats: { id: string }[]) {
  const { rows } = await client.query<ActivityRow>(
    `SELECT ${activityColumn}, r.message_position AS read_position, last.position,
         last.id AS message_id, last.sender_id, last.text, ${utcTimestamp('last.created_at')} AS message_at,
         ${messageMediaColumns('last.media_id')} AS media,
         last.location, ${messageAttachmentsColumn('last')} AS attachments,
         (SELECT count(*)::integer FROM messaging.messages m
          WHERE m.conversation_id = chat.id AND m.position > coalesce(r.message_position, 0) AND m.sender_id <> $1) AS unread_count
     FROM unnest($2::uuid[]) WITH ORDINALITY AS chat(id, ordinal)
     JOIN messaging.conversations c ON c.id = chat.id
     LEFT JOIN messaging.read_positions r ON r.conversation_id = chat.id AND r.user_id = $1
     LEFT JOIN LATERAL (
         SELECT id, conversation_id, sender_id, text, created_at, position, media_id, location
         FROM messaging.messages WHERE conversation_id = chat.id
         ORDER BY position DESC LIMIT 1
     ) last ON true
     ORDER BY chat.ordinal`,
    [actorId, chats.map(chat => chat.id)],
  );
  return rows;
}

function summary(
  chat: ConversationRow,
  actorId: string,
  canSend: boolean | null,
  last: ActivityRow,
  identities: ReadonlyMap<string, ConversationIdentity>,
  groups: ReadonlyMap<string, GroupChatMetadata>,
  activityAt = last.activity_at,
) {
  const peer = chat.kind === 'direct' ? peerId(chat, actorId) : null;
  const group = chat.kind === 'trip' ? groups.get(chat.trip_id) : undefined;
  return {
    id: chat.id,
    kind: chat.kind,
    trip_id: chat.trip_id,
    peer_id: peer,
    peer: peer ? identities.get(peer) ?? null : null,
    trip_title: group?.title ?? null,
    trip_cover_id: group?.cover_id ?? null,
    activity_at: activityAt,
    can_send: canSend,
    unread_count: last.unread_count,
    read_position: last.read_position,
    last_message: last.message_id === null
      ? null
      : {
          id: last.message_id,
          sender_id: last.sender_id,
          text: last.text,
          created_at: last.message_at,
          position: last.position,
          ...(last.media && { media: last.media }),
          ...(last.attachments && { attachments: last.attachments }),
          ...(last.location && { location: last.location }),
        },
  };
}

export type ConversationMessageCreated = {
  type: 'message.created';
  conversation_id: string;
  message: ReturnType<typeof message>;
};

export type ConversationReactionChanged = {
  type: 'message.reactions_changed';
  conversation_id: string;
  message_id: string;
};

export type ConversationReceiptsChanged = {
  type: 'conversation.receipts_changed';
  conversation_id: string;
};

@Injectable()
export class Conversations {
  readonly messageCreated = new EventEmitter<{ created: [ConversationMessageCreated] }>();
  readonly reactionChanged = new EventEmitter<{ changed: [ConversationReactionChanged] }>();
  readonly receiptsChanged = new EventEmitter<{ changed: [ConversationReceiptsChanged, ReadonlySet<string>] }>();
  private activeMediaUploads = 0;

  constructor(
    @Inject(MessagingDatabase) private readonly database: MessagingDatabase,
    @Inject(ConversationAccess) private readonly access: ConversationAccess,
    @Inject(ConversationMedia) private readonly media: ConversationMedia,
    @Inject(ConversationAttachments) private readonly attachments: ConversationAttachments,
  ) {}

  async ensureTrip(tripId: string) {
    const trip = canonicalId(tripId);
    return this.database.transaction(async client => (await ensureTripConversation(client, trip)).id);
  }

  async openTrip(actorId: string, tripId: string) {
    const actor = canonicalId(actorId);
    const trip = canonicalId(tripId);
    const canSend = await this.groupWrite(actor, trip);
    const chat = await this.database.transaction(client => ensureTripConversation(client, trip));
    return this.summarize(actor, chat, canSend);
  }

  async directAccess(actorId: string, peerId: string) {
    const actor = canonicalId(actorId);
    const peer = canonicalId(peerId);
    return { can_send: actor === peer ? false : await this.directWrite(actor, peer) };
  }

  async openDirect(actorId: string, peerId: string) {
    const actor = canonicalId(actorId);
    const peer = canonicalId(peerId);
    if (actor === peer) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const canSend = await this.directWrite(actor, peer);
    const chat = await this.database.transaction(async (client) => {
      let chat = await directConversation(client, actor, peer);
      if (!chat) {
        if (!writeAllowed(canSend)) {
          throw new BffProblem('NOT_FOUND');
        }
        await client.query(
          `INSERT INTO messaging.conversations (kind, direct_user_low_id, direct_user_high_id)
           VALUES ('direct', least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))
           ON CONFLICT (direct_user_low_id, direct_user_high_id) DO NOTHING`,
          [actor, peer],
        );
        chat = (await directConversation(client, actor, peer))!;
      }
      return chat;
    });
    return this.summarize(actor, chat, canSend);
  }

  async list(actorId: string, cursor?: string) {
    const actor = canonicalId(actorId);
    const visible: VisibleConversation[] = [];
    let after = cursor === undefined ? null : listPosition(cursor, actor);
    let groupsUnavailable = false;
    while (visible.length <= pageSize) {
      const { rows } = await this.listCandidates(actor, after, groupsUnavailable ? [] : undefined);
      const trips = rows.flatMap(chat => chat.kind === 'trip' ? [chat.trip_id] : []);
      const groups = await this.access.groups(actor, trips).catch((error: unknown) => {
        if (!(error instanceof BffProblem) || error.code !== 'DEPENDENCY_UNAVAILABLE') {
          throw error;
        }
        groupsUnavailable = true;
        return null;
      });
      for (const conversation of rows) {
        const group = conversation.kind === 'trip' ? groups?.get(conversation.trip_id) : undefined;
        if (conversation.kind === 'direct' || group === 'read' || group === 'write') {
          visible.push({ conversation, groupWrite: group === 'write' });
        }
      }
      if (rows.length < pageSize) {
        break;
      }
      after = rows.at(-1)!;
    }
    const page = visible.slice(0, pageSize);
    const peers = page.flatMap(({ conversation }) => conversation.kind === 'direct' ? [peerId(conversation, actor)] : []);
    const chats = page.map(({ conversation }) => conversation);
    const [direct, statistics, identities, metadata] = await Promise.all([
      this.access.directWrites(actor, peers),
      this.database.transaction(client => activity(client, actor, chats)),
      this.access.identities(peers),
      this.access.groupMetadata(actor, chats.flatMap(chat => chat.kind === 'trip' ? [chat.trip_id] : [])),
    ]);
    const items = page.map(({ conversation, groupWrite }, index) => {
      const canSend = conversation.kind === 'trip' ? groupWrite : direct.get(peerId(conversation, actor)) ?? null;
      return summary(conversation, actor, canSend, statistics[index]!, identities, metadata, conversation.activity_at);
    });
    const last = page.at(-1)?.conversation;
    return {
      items,
      next_cursor: last && visible.length > pageSize ? encodeCursor(listCursorScope, actor, last.id, last.activity_at) : null,
      ...(groupsUnavailable ? { groups_unavailable: true as const } : {}),
    };
  }

  async searchList(actorId: string, { q, unreadOnly, cursor }: ListSearch) {
    const actor = canonicalId(actorId);
    const scope = scopeFor('conversation-search', q, unreadOnly);
    let after = cursor === undefined ? null : listPosition(cursor, actor, scope);
    const tripIds = await this.access.readableTripIds(actor);
    const matches: ReturnType<typeof summary>[] = [];
    while (matches.length <= pageSize) {
      const { rows } = await this.listCandidates(actor, after, tripIds);
      const batch = await this.searchListBatch(actor, rows, q, unreadOnly);
      matches.push(...batch);
      if (rows.length < pageSize) {
        break;
      }
      after = rows.at(-1)!;
    }
    const page = matches.slice(0, pageSize);
    const last = page.at(-1);
    return {
      items: page,
      next_cursor: last && matches.length > pageSize ? encodeCursor(scope, actor, last.id, last.activity_at) : null,
    };
  }

  private listCandidates(actor: string, after: ListPosition | null, tripIds?: string[]) {
    return this.database.transaction(client => client.query<ListedConversation>(
      `SELECT ${conversationColumns}, ${activityColumn}
       FROM messaging.conversations c
       WHERE ((kind = 'trip' AND ($5::uuid[] IS NULL OR trip_id = ANY ($5)))
           OR (kind = 'direct' AND $1::uuid IN (direct_user_low_id, direct_user_high_id)))
         AND ($2::timestamptz IS NULL OR (${activityTimestamp}, id) < ($2, $3::uuid))
       ORDER BY ${activityTimestamp} DESC, id DESC LIMIT $4`,
      [actor, after?.activity_at ?? null, after?.id ?? null, pageSize, tripIds ?? null],
    ));
  }

  private async searchListBatch(actor: string, rows: ListedConversation[], q: string, unreadOnly: boolean) {
    const trips = rows.flatMap(chat => chat.kind === 'trip' ? [chat.trip_id] : []);
    const peers = rows.flatMap(chat => chat.kind === 'direct' ? [peerId(chat, actor)] : []);
    const [access, metadata, identities] = await Promise.all([
      this.access.groups(actor, trips),
      this.access.groupMetadata(actor, trips, true),
      this.access.identities(peers, true),
    ]);
    const matching = rows.filter((chat) => {
      if (chat.kind === 'direct') {
        return identities.get(peerId(chat, actor))?.display_name.toLowerCase().includes(q);
      }
      const permission = access.get(chat.trip_id);
      return (permission === 'read' || permission === 'write') && metadata.get(chat.trip_id)?.title?.toLowerCase().includes(q);
    });
    if (!matching.length) {
      return [];
    }
    const statistics = await this.database.transaction(client => activity(client, actor, matching));
    const visible = matching.flatMap((chat, index) => {
      const stat = statistics[index]!;
      return !unreadOnly || stat.unread_count > 0 ? [{ chat, stat }] : [];
    });
    const direct = await this.access.directWrites(actor, visible.flatMap(({ chat }) => chat.kind === 'direct' ? [peerId(chat, actor)] : []));
    return visible.map(({ chat, stat }) => {
      const canSend = chat.kind === 'trip' ? access.get(chat.trip_id) === 'write' : direct.get(peerId(chat, actor)) ?? null;
      return summary(chat, actor, canSend, stat, identities, metadata, chat.activity_at);
    });
  }

  async unreadCount(actorId: string) {
    const actor = canonicalId(actorId);
    const tripIds = await this.access.readableTripIds(actor);
    const { rows: [total] } = await this.database.transaction(client => client.query<{ unread_count: string }>(
      `WITH visible_chats AS (
         SELECT id FROM messaging.conversations WHERE kind = 'direct' AND direct_user_low_id = $1
         UNION ALL
         SELECT id FROM messaging.conversations WHERE kind = 'direct' AND direct_user_high_id = $1
         UNION ALL
         SELECT id FROM messaging.conversations WHERE trip_id = ANY ($2::uuid[])
       )
       SELECT count(*) AS unread_count FROM visible_chats chat
       LEFT JOIN messaging.read_positions r ON r.conversation_id = chat.id AND r.user_id = $1
       JOIN messaging.messages m ON m.conversation_id = chat.id AND m.position > coalesce(r.message_position, 0)
       WHERE m.sender_id <> $1`,
      [actor, tripIds],
    ));
    return { unread_count: Number(total!.unread_count) };
  }

  async get(actorId: string, conversationId: string) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    const { chat, groupWrite } = await this.readable(actor, id);
    const canSend = chat.kind === 'trip' ? groupWrite : await this.directWrite(actor, peerId(chat, actor));
    return this.summarize(actor, chat, canSend);
  }

  async details(actorId: string, conversationId: string) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    const chat = await this.conversationForActor(actor, id);
    if (chat.kind === 'direct') {
      const canSend = await this.directWrite(actor, peerId(chat, actor));
      return { conversation: await this.summarize(actor, chat, canSend), trip: null };
    }
    const group = await this.access.groupDetails(actor, chat.trip_id);
    if (!group) {
      throw new BffProblem('NOT_FOUND');
    }
    const { roster_kind, catalog_available, participants } = group;
    const [stats, identities] = await Promise.all([
      this.database.transaction(client => activity(client, actor, [chat])),
      this.access.identities(participants.map(member => member.user_id)),
    ]);
    return {
      conversation: summary(chat, actor, roster_kind === 'current', stats[0]!, identities, new Map([[chat.trip_id, group]])),
      trip: {
        roster_kind,
        catalog_available,
        participants: participants.map(member => ({ ...member, identity: identities.get(member.user_id) ?? null })),
      },
    };
  }

  async cover(actorId: string, conversationId: string, coverId: string) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    const requestedCover = canonicalId(coverId);
    const { rows: [chat] } = await this.database.transaction(client => client.query<{ trip_id: string }>(
      'SELECT trip_id FROM messaging.conversations WHERE id = $1 AND kind = \'trip\'',
      [id],
    ));
    const image = chat && await this.access.groupCover(actor, chat.trip_id, requestedCover);
    if (!image) {
      throw new BffProblem('NOT_FOUND');
    }
    return image;
  }

  async subscriptionAccess(actorId: string, conversationId: string) {
    const actor = canonicalId(actorId);
    const { chat, groupWrite } = await this.readable(actor, canonicalId(conversationId));
    if (chat.kind === 'trip') {
      return { tripId: chat.trip_id, peerId: null, canSend: groupWrite };
    }
    const peer = peerId(chat, actor);
    return { tripId: null, peerId: peer, canSend: await this.directWrite(actor, peer) };
  }

  async history(actorId: string, conversationId: string, cursor?: string) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    await this.readable(actor, id);
    const position = cursor === undefined ? null : historyPosition(cursor, id);
    const { rows, read_position } = await this.database.transaction(async (client) => {
      const { rows } = await client.query<MessageRow>(
        `SELECT ${messageColumns} FROM messaging.messages m
         WHERE conversation_id = $1 AND ($2::bigint IS NULL OR position < $2)
         ORDER BY position DESC LIMIT $3`,
        [id, position, pageSize + 1],
      );
      await addMessageListens(client, actor, rows);
      await addOwnReceiptStatuses(client, id, actor, rows.slice(0, pageSize));
      return { rows, read_position: await readPosition(client, id, actor) };
    });
    const page = rows.slice(0, pageSize);
    const last = page.at(-1);
    const authors = await this.access.identities(messageAuthorIds(page));
    return {
      items: page.map(row => messageForViewer(message(row), actor)),
      next_cursor: last && rows.length > pageSize ? encodeCursor('history', id, last.position) : null,
      authors: Object.fromEntries(authors),
      read_position,
    };
  }

  async searchMessages(actorId: string, conversationId: string, input: MessageSearch) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    await this.readable(actor, id);
    const result = await this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const results = await searchConversationMessages(client, actor, id, input);
      await addMessageListens(client, actor, results.page);
      await addOwnReceiptStatuses(client, id, actor, results.page);
      return results;
    });
    const { page, ...pagination } = result;
    const authors = await this.access.identities(messageAuthorIds(page));
    return {
      ...pagination,
      items: page.map(row => messageForViewer(message(row), actor)),
      authors: Object.fromEntries(authors),
    };
  }

  async context(actorId: string, conversationId: string, messageId: string, cursor?: string) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    const target = canonicalId(messageId);
    await this.readable(actor, id);
    const { page, ...pagination } = await this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const results = await conversationMessageWindow(client, actor, id, target, cursor);
      await addMessageListens(client, actor, results.page);
      await addOwnReceiptStatuses(client, id, actor, results.page);
      return results;
    });
    const authors = await this.access.identities(messageAuthorIds(page));
    return {
      ...pagination,
      items: page.map(row => messageForViewer(message(row), actor)),
      authors: Object.fromEntries(authors),
    };
  }

  async authors(actorId: string, conversationId: string, cursor?: string) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    await this.readable(actor, id);
    const scope = scopeFor('message-authors', id);
    const after = cursor === undefined ? null : canonicalId(cursorParts(cursor, scope, actor, 1)[0]!);
    const { rows } = await this.database.transaction(client => client.query<{ sender_id: string }>(
      `SELECT DISTINCT sender_id FROM messaging.messages WHERE conversation_id = $1 AND ($2::uuid IS NULL OR sender_id > $2)
       ORDER BY sender_id LIMIT $3`,
      [id, after, pageSize + 1],
    ));
    const ids = rows.slice(0, pageSize).map(row => row.sender_id);
    const identities = await this.access.identities(ids, true);
    return {
      items: ids.map(user_id => ({ user_id, identity: identities.get(user_id) ?? null })),
      next_cursor: rows.length > pageSize ? encodeCursor(scope, actor, ids.at(-1)!) : null,
    };
  }

  async send(
    actorId: string, conversationId: string, clientMessageId: string, text: string, replyToMessageId?: string,
    mediaId?: string, additional?: ConversationAttachmentsInput,
  ) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    const command = canonicalId(clientMessageId);
    const chat = await this.conversationForActor(actor, id);
    const group = chat.kind === 'trip' ? await this.access.groupSendSnapshot(actor, chat.trip_id) : undefined;
    if (group?.access === 'none') {
      throw new BffProblem('NOT_FOUND');
    }
    const recording = mediaId === undefined ? null : canonicalId(mediaId);
    const attachmentIds = attachmentIdsInput(additional?.attachmentIds) ?? [];
    const location = locationInput(additional?.location) ?? null;
    if (attachmentIds.length + Number(location !== null) > 5 || (recording && (attachmentIds.length || location))) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const body = messageText(text, Boolean(recording || attachmentIds.length || location));
    const replyTo = replyToMessageId === undefined ? null : canonicalId(replyToMessageId);
    const contents = {
      body,
      replyTo,
      mediaId: recording,
      attachmentIds,
      location,
    };
    const previous = await this.database.transaction(client => committedMessage(client, id, actor, command, contents));
    if (previous) {
      return previous;
    }
    const peer = chat.kind === 'direct' ? peerId(chat, actor) : null;
    const canSend = peer === null ? group?.access === 'write' : await this.directWrite(actor, peer);
    const recipients = peer === null ? group!.recipients : [{ recipient_user_id: peer, participant_id: null }];
    return this.database.transaction(async (client) => {
      await lockConversation(client, id);
      const concurrent = await committedMessage(client, id, actor, command, contents);
      if (concurrent) {
        return concurrent;
      }
      if (!writeAllowed(canSend)) {
        throw new BffProblem('CONVERSATION_READ_ONLY');
      }
      if (replyTo) {
        await requireConversationMessage(client, id, replyTo);
      }
      if (recording) {
        await claimUnpublishedMedia(client, id, actor, recording);
      }
      const { rows } = await client.query<MessageRow>(
        `WITH advanced AS (
           UPDATE messaging.conversations SET last_message_position = last_message_position + 1
           WHERE id = $1 RETURNING id, last_message_position
         ), saved AS (
           INSERT INTO messaging.messages (conversation_id, position, sender_id, client_message_id, text,
             reply_to_message_id, media_id, attachment_count, location, receipt_recipients_known)
           SELECT id, last_message_position, $2, $3, $4, $6, $7, $8, $9::jsonb, true FROM advanced RETURNING *
         ), recipients AS (
           SELECT * FROM jsonb_to_recordset($5::jsonb) AS recipient(recipient_user_id uuid, participant_id uuid)
         ), facts AS (
           INSERT INTO messaging.chat_notification_facts (conversation_id, message_id, recipient_user_id, participant_id, occurred_at)
           SELECT saved.conversation_id, saved.id, recipient.recipient_user_id, recipient.participant_id, saved.created_at
           FROM saved CROSS JOIN recipients recipient
         ), receipts AS (
           INSERT INTO messaging.message_receipts (conversation_id, message_id, recipient_user_id)
           SELECT saved.conversation_id, saved.id, recipient.recipient_user_id FROM saved CROSS JOIN recipients recipient
         )
         SELECT ${messageColumns} FROM saved m`,
        [id, actor, command, body, JSON.stringify(recipients), replyTo, recording, attachmentIds.length, location],
      );
      const row = rows[0]!;
      if (attachmentIds.length) {
        row.attachments = await publishMessageAttachments(client, id, actor, row.id, attachmentIds);
      }
      const saved = message({ ...row, receipt_status: 'sent' });
      this.database.afterCommit(client, () => {
        this.messageCreated.emit('created', { type: 'message.created', conversation_id: id, message: saved });
      });
      return saved;
    });
  }

  async uploadMedia(actorId: string, conversationId: string, mediaId: string, readUpload: () => Promise<ConversationMediaUpload>) {
    return this.uploadBinary(actorId, conversationId, mediaId, readUpload, (scope, upload, check) => this.media.upload(scope, upload, check));
  }

  async uploadAttachment(actorId: string, conversationId: string, attachmentId: string, readUpload: () => Promise<ConversationAttachmentUpload>) {
    return this.uploadBinary(actorId, conversationId, attachmentId, readUpload, (scope, upload, check) => this.attachments.upload(scope, upload, check));
  }

  private async uploadBinary<Input, Result>(
    actorId: string, conversationId: string, objectId: string, readUpload: () => Promise<Input>,
    store: (scope: UploadScope, input: Input, checkWrite: () => Promise<void>) => Promise<Result>,
  ) {
    const actor = canonicalId(actorId);
    const conversation = canonicalId(conversationId);
    const id = canonicalId(objectId);
    const checkWrite = async () => {
      const { chat, groupWrite } = await this.readable(actor, conversation);
      const canSend = chat.kind === 'trip' ? groupWrite : await this.directWrite(actor, peerId(chat, actor));
      if (!writeAllowed(canSend)) {
        throw new BffProblem('CONVERSATION_READ_ONLY');
      }
    };
    await checkWrite();
    if (this.activeMediaUploads >= mediaUploadSlots) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE', { retryAfter: 1 });
    }
    this.activeMediaUploads++;
    try {
      const upload = await readUpload();
      await checkWrite();
      const saved = await store({ id, conversationId: conversation, actor }, upload, checkWrite);
      await checkWrite();
      return saved;
    }
    finally {
      this.activeMediaUploads--;
    }
  }

  async downloadMedia(actorId: string, conversationId: string, messageId: string, mediaId: string, range?: string, signal?: AbortSignal) {
    return this.downloadBinary(actorId, conversationId, id => this.media.download(id, canonicalId(messageId), canonicalId(mediaId), range, signal));
  }

  async downloadAttachment(actorId: string, conversationId: string, messageId: string, attachmentId: string, asDownload: boolean, range?: string, signal?: AbortSignal) {
    return this.downloadBinary(actorId, conversationId,
      id => this.attachments.download(id, canonicalId(messageId), canonicalId(attachmentId), asDownload, range, signal));
  }

  private async downloadBinary<Result extends { status: 416 } | { stream: ReadableStream }>(
    actorId: string, conversationId: string, load: (conversationId: string) => Promise<Result>,
  ) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    await this.readable(actor, id);
    const download = await load(id);
    try {
      await this.readable(actor, id);
      return download;
    }
    catch (error) {
      if ('stream' in download) {
        await download.stream?.cancel().catch(() => undefined);
      }
      throw error;
    }
  }

  async markListened(actorId: string, conversationId: string, messageId: string) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    await this.readable(actor, id);
    return this.media.markListened(actor, id, canonicalId(messageId));
  }

  async reactions(actorId: string, conversationId: string, messageIds: string[]) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    const ids = canonicalReactionIds(messageIds);
    await this.readable(actor, id);
    return { items: await this.database.transaction(client => messageReactions(client, id, ids, actor)) };
  }

  async reactionPeople(actorId: string, conversationId: string, messageId: string, cursor?: string, emoji?: string) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    const target = canonicalId(messageId);
    const filter = emoji === undefined ? null : canonicalReactionEmoji(emoji);
    await this.readable(actor, id);
    const scope = scopeFor('message-reaction-users', id, target, filter);
    const after = cursor === undefined ? null : canonicalId(cursorParts(cursor, scope, actor, 1)[0]!);
    const rows = await this.database.transaction(client => reactionUsers(client, id, target, after, filter, pageSize + 1));
    const page = rows.slice(0, pageSize);
    const people = await this.access.identities(page.map(row => row.user_id));
    return {
      items: page.map((row) => {
        const identity = people.get(row.user_id);
        return { ...row, ...(identity && { identity }) };
      }),
      next_cursor: rows.length > pageSize ? encodeCursor(scope, actor, page.at(-1)!.user_id) : null,
    };
  }

  async setReaction(actorId: string, conversationId: string, messageId: string, emoji: string | null) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    const target = canonicalId(messageId);
    const value = canonicalReactionEmoji(emoji);
    const { chat, groupWrite } = await this.readable(actor, id);
    const canSend = chat.kind === 'trip' ? groupWrite : await this.directWrite(actor, peerId(chat, actor));
    return this.database.transaction(async (client) => {
      await requireConversationMessage(client, id, target);
      if (!writeAllowed(canSend)) {
        throw new BffProblem('CONVERSATION_READ_ONLY');
      }
      const changed = await changeMessageReaction(client, id, target, actor, value);
      if (changed) {
        this.database.afterCommit(client, () => {
          this.reactionChanged.emit('changed', { type: 'message.reactions_changed', conversation_id: id, message_id: target });
        });
      }
      const [state] = await messageReactions(client, id, [target], actor);
      return state!;
    });
  }

  async markRead(actorId: string, conversationId: string, throughMessageId: string) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    const through = canonicalId(throughMessageId);
    const { chat } = await this.readable(actor, id);
    return this.database.transaction(async (client) => {
      await this.lockReadableConversation(client, actor, chat);
      const previous = await readPosition(client, id, actor);
      const { rows: [read] } = await client.query<{ message_position: string }>(
        `INSERT INTO messaging.read_positions (conversation_id, user_id, message_position)
         SELECT conversation_id, $2, position FROM messaging.messages WHERE conversation_id = $1 AND id = $3
         ON CONFLICT (conversation_id, user_id) DO UPDATE
         SET message_position = greatest(messaging.read_positions.message_position, excluded.message_position)
         RETURNING message_position`,
        [id, actor, through],
      );
      if (!read) {
        throw new BffProblem('NOT_FOUND');
      }
      if (read.message_position !== previous) {
        const authors = await recordMessageReads(client, id, actor, previous, read.message_position);
        this.publishReceiptsChanged(client, id, authors);
      }
      const { rows: [snapshot] } = await client.query<{ unread_count: number; latest_position: string }>(
        `SELECT c.last_message_position AS latest_position,
           (SELECT count(*)::integer FROM messaging.messages m
            WHERE m.conversation_id = c.id AND m.position > $2 AND m.sender_id <> $3) AS unread_count
         FROM messaging.conversations c WHERE c.id = $1`,
        [id, read.message_position, actor],
      );
      return { ...snapshot!, read_position: read.message_position };
    });
  }

  async acknowledgeDelivery(actorId: string, conversationId: string, messageIds: unknown) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    const ids = canonicalReceiptIds(messageIds);
    const { chat } = await this.readable(actor, id);
    await this.database.transaction(async (client) => {
      await this.lockReadableConversation(client, actor, chat);
      const authors = await acknowledgeMessageDelivery(client, id, actor, ids);
      this.publishReceiptsChanged(client, id, authors);
    });
  }

  async receiptStatuses(actorId: string, conversationId: string, messageIds: unknown) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    const ids = canonicalReceiptIds(messageIds);
    await this.readable(actor, id);
    return { items: await this.database.transaction(client => messageReceiptStatuses(client, id, actor, ids)) };
  }

  async messageReaders(actorId: string, conversationId: string, messageId: string, cursor?: string) {
    const actor = canonicalId(actorId);
    const id = canonicalId(conversationId);
    const target = canonicalId(messageId);
    const { chat } = await this.readable(actor, id);
    if (chat.kind !== 'trip') {
      throw new BffProblem('NOT_FOUND');
    }
    const scope = scopeFor('message-readers', id, target);
    const after = cursor === undefined ? null : canonicalId(cursorParts(cursor, scope, actor, 1)[0]!);
    const { counts, readers } = await this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      return messageReaderPage(client, id, actor, target, after, pageSize + 1);
    });
    const page = readers.slice(0, pageSize);
    const identities = await this.access.identities(page.map(row => row.user_id));
    return {
      ...counts,
      items: page.map(({ user_id, read_at }) => ({ user_id, identity: identities.get(user_id) ?? null, read_at })),
      next_cursor: readers.length > pageSize ? encodeCursor(scope, actor, page.at(-1)!.user_id) : null,
    };
  }

  private async lockReadableConversation(client: PoolClient, actor: string, chat: ConversationRow) {
    await lockConversation(client, chat.id);
    if (chat.kind === 'trip') {
      await this.groupWrite(actor, chat.trip_id);
    }
  }

  private publishReceiptsChanged(client: PoolClient, id: string, authors: string[]) {
    if (authors.length) {
      const viewers = new Set(authors);
      this.database.afterCommit(client, () => {
        this.receiptsChanged.emit('changed', { type: 'conversation.receipts_changed', conversation_id: id }, viewers);
      });
    }
  }

  private async summarize(actor: string, chat: ConversationRow, canSend: boolean | null) {
    const [rows, identities, metadata] = await Promise.all([
      this.database.transaction(client => activity(client, actor, [chat])),
      this.access.identities(chat.kind === 'direct' ? [peerId(chat, actor)] : []),
      this.access.groupMetadata(actor, chat.kind === 'trip' ? [chat.trip_id] : []),
    ]);
    return summary(chat, actor, canSend, rows[0]!, identities, metadata);
  }

  private async readable(actor: string, id: string) {
    const chat = await this.conversationForActor(actor, id);
    return { chat, groupWrite: chat.kind === 'trip' && await this.groupWrite(actor, chat.trip_id) };
  }

  private async conversationForActor(actor: string, id: string) {
    const { rows: [chat] } = await this.database.transaction(client => client.query<ConversationRow>(
      `SELECT ${conversationColumns} FROM messaging.conversations
       WHERE id = $1 AND (kind = 'trip' OR $2::uuid IN (direct_user_low_id, direct_user_high_id))`,
      [id, actor],
    ));
    if (!chat) {
      throw new BffProblem('NOT_FOUND');
    }
    return chat;
  }

  private async groupWrite(actorId: string, tripId: string) {
    const access = (await this.access.groups(actorId, [tripId])).get(tripId);
    if (access === 'none') {
      throw new BffProblem('NOT_FOUND');
    }
    return access === 'write';
  }

  private async directWrite(actorId: string, peerId: string) {
    return (await this.access.directWrites(actorId, [peerId])).get(peerId) ?? null;
  }
}
