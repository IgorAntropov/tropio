const uuid = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
const friendInvitationTarget = new RegExp(`^/trip-friend-invitations/${uuid}(?:\\?notificationId=${uuid})?$`, 'u');

export function friendInvitationReturnPath(value: unknown): string | undefined {
  if (typeof value === 'string' && !/\s/u.test(value) && friendInvitationTarget.test(value)) {
    return value;
  }
}
