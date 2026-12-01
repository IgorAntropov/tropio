import type {
  EditorCommand,
  EditorRequest,
} from './editor';
import { identityRequest } from './identity';
import type { components } from './openapi';
import {
  browserSession,
  sessionEvents,
} from './session-store';

type Schemas = components['schemas'];
type CandidateQuery = { q?: string; cursor?: string; limit?: number };

export type TripFriendInvitationCandidate = Schemas['TripFriendInvitationCandidatesPage']['items'][number];
export type TripFriendInvitation = Schemas['TripFriendInvitation'];
export type TripFriendInvitationAction = Schemas['TripFriendInvitationAction'];
export type TripFriendInvitationResponseResult = Schemas['TripFriendInvitationResponseResult'];

function tripPath(tripId: string) {
  return `/trips/${encodeURIComponent(tripId)}`;
}

function invitationPath(invitationId: string) {
  return `/trip-friend-invitations/${encodeURIComponent(invitationId)}`;
}

export const friendInvitationsApi = {
  candidates(tripId: string, { q, cursor, limit }: CandidateQuery, signal: AbortSignal) {
    const query = new URLSearchParams();
    if (q) {
      query.set('q', q);
    }
    if (cursor) {
      query.set('cursor', cursor);
    }
    if (limit !== undefined) {
      query.set('limit', String(limit));
    }
    const suffix = query.size ? '?' + query.toString() : '';
    return identityRequest<Schemas['TripFriendInvitationCandidatesPage']>(tripPath(tripId) + '/friend-invitation-candidates' + suffix, { signal });
  },
  send: (tripId: string, body: Schemas['SendTripFriendInvitationRequest'], options: EditorCommand) =>
    identityRequest<Schemas['TripFriendInvitationSendResult']>(tripPath(tripId) + '/friend-invitations', { ...options, method: 'POST', body }),
  revoke: (tripId: string, invitationId: string, options: EditorRequest) =>
    identityRequest<undefined>(tripPath(tripId) + '/friend-invitations/' + encodeURIComponent(invitationId), { ...options, method: 'DELETE' }),
  get: (invitationId: string, signal: AbortSignal) => identityRequest<TripFriendInvitation>(invitationPath(invitationId), { signal }),
  async respond(invitationId: string, body: Schemas['RespondToTripFriendInvitationRequest'], options: EditorCommand) {
    const revision = browserSession?.revision();
    const result = await identityRequest<TripFriendInvitationResponseResult>(invitationPath(invitationId) + '/response', { ...options, method: 'POST', body });
    if (result.result_status === 'joined' && browserSession?.revision() === revision) {
      sessionEvents.dispatchEvent(new Event('overview-changed'));
    }
    return result;
  },
};
