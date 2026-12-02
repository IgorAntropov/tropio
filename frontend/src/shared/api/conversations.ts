import { identityRequest } from './identity';
import type { components } from './openapi';

type Schemas = components['schemas'];

export type ConversationSummary = Schemas['ConversationSummary'];
export type ConversationPage = Schemas['ConversationPage'];
export type ConversationMessage = Schemas['ConversationMessage'];
export type ConversationMessagePage = Schemas['ConversationMessagePage'];
export type ConversationReadResult = Schemas['ConversationReadResult'];
export type ConversationListSearchRequest = Schemas['ConversationListSearchRequest'];
export type ConversationMessageSearchRequest = Schemas['ConversationMessageSearchRequest'];
export type ConversationMessageSearchPage = Schemas['ConversationMessageSearchPage'];
export type ConversationHistoryWindow = Schemas['ConversationHistoryWindow'];
export type ConversationAuthor = Schemas['ConversationAuthor'];
export type ConversationDetails = Schemas['ConversationDetails'];
export type ConversationMedia = Schemas['ConversationMedia'];
export type ConversationMediaKind = Schemas['ConversationMediaKind'];
export type ConversationReply = Schemas['ConversationReply'];
export type ConversationReactions = Schemas['ConversationReactions'];
export type ConversationReactionPeoplePage = Schemas['ConversationReactionPeoplePage'];
export const conversationUnreadChanges = new EventTarget();

function conversationPath(id: string) {
  return '/conversations/' + encodeURIComponent(id);
}

function messagePath(id: string, messageId: string) {
  return conversationPath(id) + '/messages/' + encodeURIComponent(messageId);
}

function pagePath(path: string, cursor?: string) {
  return cursor ? path + '?' + new URLSearchParams({ cursor }).toString() : path;
}

export const conversationsApi = {
  list(cursor: string | undefined, signal: AbortSignal) {
    return identityRequest<ConversationPage>(pagePath('/conversations', cursor), { signal });
  },
  searchList(body: ConversationListSearchRequest, csrf: string, signal: AbortSignal) {
    return identityRequest<ConversationPage>('/conversations/search', {
      method: 'POST',
      body,
      csrf,
      signal,
    });
  },
  unreadCount(signal: AbortSignal) {
    return identityRequest<Schemas['ConversationUnreadCount']>('/conversations/unread-count', { signal });
  },
  openDirect(peerId: string, csrf: string, signal: AbortSignal) {
    const body: Schemas['OpenDirectConversationRequest'] = { peer_id: peerId };
    return identityRequest<ConversationSummary>('/conversations/direct', {
      method: 'POST',
      body,
      csrf,
      signal,
    });
  },
  openTrip(tripId: string, csrf: string, signal: AbortSignal) {
    const body: Schemas['OpenTripConversationRequest'] = { trip_id: tripId };
    return identityRequest<ConversationSummary>('/conversations/trip', {
      method: 'POST',
      body,
      csrf,
      signal,
    });
  },
  get(id: string, signal: AbortSignal) {
    return identityRequest<ConversationSummary>(conversationPath(id), { signal });
  },
  history(id: string, cursor: string | undefined, signal: AbortSignal) {
    return identityRequest<ConversationMessagePage>(pagePath(conversationPath(id) + '/messages', cursor), { signal });
  },
  searchMessages(id: string, body: ConversationMessageSearchRequest, csrf: string, signal: AbortSignal) {
    return identityRequest<ConversationMessageSearchPage>(conversationPath(id) + '/messages/search', {
      method: 'POST',
      body,
      csrf,
      signal,
    });
  },
  context(id: string, messageId: string, cursor: string | undefined, signal: AbortSignal) {
    const path = conversationPath(id) + '/messages/around/' + encodeURIComponent(messageId);
    return identityRequest<ConversationHistoryWindow>(pagePath(path, cursor), { signal });
  },
  authors(id: string, cursor: string | undefined, signal: AbortSignal) {
    return identityRequest<Schemas['ConversationAuthorsPage']>(pagePath(conversationPath(id) + '/message-authors', cursor), { signal });
  },
  details(id: string, signal: AbortSignal) {
    return identityRequest<ConversationDetails>(conversationPath(id) + '/details', { signal });
  },
  send(id: string, body: Schemas['SendConversationMessageRequest'], csrf: string, signal: AbortSignal) {
    return identityRequest<ConversationMessage>(conversationPath(id) + '/messages', {
      method: 'POST',
      body,
      csrf,
      signal,
    });
  },
  uploadMedia(id: string, mediaId: string, kind: ConversationMediaKind, body: Blob, csrf: string, signal: AbortSignal) {
    const path = conversationPath(id) + '/media/' + encodeURIComponent(mediaId) + '?' + new URLSearchParams({ kind });
    return identityRequest<ConversationMedia>(path, {
      method: 'PUT',
      body,
      csrf,
      signal,
    });
  },
  mediaUrl(id: string, messageId: string, mediaId: string) {
    return '/api/v1' + messagePath(id, messageId) + '/media/' + encodeURIComponent(mediaId);
  },
  markMediaListened(id: string, messageId: string, csrf: string, signal: AbortSignal) {
    return identityRequest<Schemas['ConversationMediaListened']>(messagePath(id, messageId) + '/listened', {
      method: 'PUT',
      body: {},
      csrf,
      signal,
    });
  },
  reactions(id: string, messageIds: readonly string[], signal: AbortSignal) {
    const query = new URLSearchParams({ message_ids: messageIds.join(',') });
    return identityRequest<Schemas['ConversationReactionsPage']>(conversationPath(id) + '/reactions?' + query, { signal });
  },
  reactionPeople(id: string, messageId: string, { emoji, cursor }: { emoji?: string; cursor?: string }, signal: AbortSignal) {
    const query = new URLSearchParams();
    if (emoji !== undefined) {
      query.set('emoji', emoji);
    }
    if (cursor) {
      query.set('cursor', cursor);
    }
    const path = messagePath(id, messageId) + '/reactions';
    return identityRequest<ConversationReactionPeoplePage>(query.size ? path + '?' + query : path, { signal });
  },
  updateReaction(id: string, messageId: string, emoji: string | null, csrf: string, signal: AbortSignal) {
    const body: Schemas['SetConversationReactionRequest'] = { emoji };
    return identityRequest<ConversationReactions>(messagePath(id, messageId) + '/reaction', {
      method: 'PUT',
      body,
      csrf,
      signal,
    });
  },
  markRead(id: string, throughMessageId: string, csrf: string, signal: AbortSignal) {
    const body: Schemas['MarkConversationReadRequest'] = { through_message_id: throughMessageId };
    return identityRequest<ConversationReadResult>(conversationPath(id) + '/read', {
      method: 'PUT',
      body,
      csrf,
      signal,
    });
  },
};
