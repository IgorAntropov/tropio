import {
  browserSession,
  friendInvitationsApi,
  identityApi,
  IdentityResponseError,
  isResourceId,
  notificationsApi,
} from '@fsd/shared/api';

export function ensureInvitationViewer(viewerId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (browserSession?.profile.value?.id !== viewerId) {
    throw new IdentityResponseError(404, 'NOT_FOUND');
  }
}

export async function readTripFriendInvitation(invitationId: string, notificationId: unknown, signal: AbortSignal) {
  if (!isResourceId(invitationId) || (notificationId !== undefined && !isResourceId(notificationId))) {
    throw new IdentityResponseError(404, 'NOT_FOUND');
  }

  const card = await friendInvitationsApi.get(invitationId, signal);
  signal.throwIfAborted();
  if (card.invitation_id !== invitationId.toLowerCase()) {
    throw new IdentityResponseError(404, 'NOT_FOUND');
  }
  const session = await identityApi.me(signal);
  if (session.id !== card.viewer_id) {
    throw new IdentityResponseError(404, 'NOT_FOUND');
  }
  ensureInvitationViewer(card.viewer_id, signal);

  if (notificationId !== undefined) {
    await notificationsApi.readInvitation(notificationId, card.invitation_id, session.csrf_token, signal);
    ensureInvitationViewer(card.viewer_id, signal);
  }
  return card;
}
