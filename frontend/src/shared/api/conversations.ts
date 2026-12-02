import { identityRequest } from './identity';
import type { components } from './openapi';

type Schemas = components['schemas'];

export type ConversationSummary = Schemas['ConversationSummary'];
export type ConversationPage = Schemas['ConversationPage'];
export type ConversationMessage = Schemas['ConversationMessage'];
export type ConversationMessagePage = Schemas['ConversationMessagePage'];
export type ConversationReadResult = Schemas['ConversationReadResult'];
export const conversationUnreadChanges = new EventTarget();

function conversationPath(id: string) {
  return '/conversations/' + encodeURIComponent(id);
}

function pagePath(path: string, cursor?: string) {
  return cursor ? path + '?' + new URLSearchParams({ cursor }).toString() : path;
}

export const conversationsApi = {
  list(cursor: string | undefined, signal: AbortSignal) {
    return identityRequest<ConversationPage>(pagePath('/conversations', cursor), { signal });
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
  send(id: string, body: Schemas['SendConversationMessageRequest'], csrf: string, signal: AbortSignal) {
    return identityRequest<ConversationMessage>(conversationPath(id) + '/messages', {
      method: 'POST',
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
