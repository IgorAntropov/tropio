import {
  identityRequest,
  IdentityResponseError,
} from './identity';
import type { components } from './openapi';
import {
  browserSession,
  reportSessionFailure,
} from './session-store';

type Schemas = components['schemas'];

export type ConversationSummary = Schemas['ConversationSummary'];
export type ConversationPage = Schemas['ConversationPage'];
export type ConversationMessage = Schemas['ConversationMessage'];
export type ConversationMessagePage = Schemas['ConversationMessagePage'];
export type ConversationReadResult = Schemas['ConversationReadResult'];
export type ConversationReceiptStatus = Schemas['ConversationReceiptStatus'];
export type ConversationReceiptSummary = Schemas['ConversationReceiptSummary'];
export type ConversationReadersPage = Schemas['ConversationReadersPage'];
export type ConversationListSearchRequest = Schemas['ConversationListSearchRequest'];
export type ConversationMessageSearchRequest = Schemas['ConversationMessageSearchRequest'];
export type ConversationMessageSearchPage = Schemas['ConversationMessageSearchPage'];
export type ConversationHistoryWindow = Schemas['ConversationHistoryWindow'];
export type ConversationAuthor = Schemas['ConversationAuthor'];
export type ConversationDetails = Schemas['ConversationDetails'];
export type ConversationMedia = Schemas['ConversationMedia'];
export type ConversationMediaKind = Schemas['ConversationMediaKind'];
export type ConversationAttachment = Schemas['ConversationAttachment'];
export type ConversationAttachmentKind = Schemas['ConversationAttachmentKind'];
export type ConversationAttachmentFilterKind = Schemas['ConversationAttachmentFilterKind'];
export type ConversationLocation = Schemas['ConversationLocation'];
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

function uploadAttachment(
  id: string, attachmentId: string, kind: ConversationAttachmentKind, file: File,
  csrf: string, signal: AbortSignal, onProgress?: (loaded: number, total: number) => void,
): Promise<ConversationAttachment> {
  const path = conversationPath(id) + '/attachments/' + encodeURIComponent(attachmentId) + '?' + new URLSearchParams({ kind });
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    const revision = browserSession?.revision();
    const abort = () => request.abort();
    request.open('PUT', '/api/v1' + path);
    request.responseType = 'json';
    request.setRequestHeader('accept', 'application/json, application/problem+json');
    request.setRequestHeader('content-type', file.type);
    request.setRequestHeader('x-csrf-token', csrf);
    request.setRequestHeader('x-attachment-name', encodeURIComponent(file.name));
    request.upload.onprogress = event => onProgress?.(event.loaded, event.lengthComputable ? event.total : file.size);
    request.onload = () => {
      if (request.status === 200 && request.response !== null) {
        resolve(request.response as ConversationAttachment);
        return;
      }
      const code = typeof request.response?.code === 'string' ? request.response.code : '';
      reportSessionFailure(request.status, code, revision);
      reject(new IdentityResponseError(request.status, code));
    };
    request.onerror = () => reject(new TypeError('Attachment upload failed'));
    request.onabort = () => reject(signal.reason ?? new DOMException('Attachment upload cancelled', 'AbortError'));
    request.onloadend = () => signal.removeEventListener('abort', abort);
    signal.addEventListener('abort', abort, { once: true });
    try {
      request.send(file);
    }
    catch (error) {
      signal.removeEventListener('abort', abort);
      reject(error);
    }
  });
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
  directAccess(peerId: string, signal: AbortSignal) {
    return identityRequest<Schemas['DirectConversationAccess']>('/conversations/direct/' + encodeURIComponent(peerId) + '/access', { signal });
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
  uploadAttachment,
  attachmentUrl(id: string, messageId: string, attachmentId: string, download = false) {
    const path = '/api/v1' + messagePath(id, messageId) + '/attachments/' + encodeURIComponent(attachmentId);
    return download ? path + '?download=1' : path;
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
  acknowledgeDelivery(id: string, messageIds: readonly string[], csrf: string, signal: AbortSignal) {
    const body: Schemas['AcknowledgeConversationDeliveryRequest'] = { message_ids: [...messageIds] };
    return identityRequest<undefined>(conversationPath(id) + '/delivered', {
      method: 'POST',
      body,
      csrf,
      signal,
    });
  },
  receiptStatuses(id: string, messageIds: readonly string[], signal: AbortSignal) {
    const query = new URLSearchParams({ message_ids: messageIds.join(',') });
    return identityRequest<Schemas['ConversationReceiptPage']>(conversationPath(id) + '/receipts?' + query, { signal });
  },
  messageReaders(id: string, messageId: string, cursor: string | undefined, signal: AbortSignal) {
    return identityRequest<ConversationReadersPage>(pagePath(messagePath(id, messageId) + '/readers', cursor), { signal });
  },
};
