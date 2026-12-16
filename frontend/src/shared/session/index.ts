import type { IdentityProfile } from '@fsd/shared/api';
import { friendInvitationReturnPath } from './friend-invitation-return';
import { poiAuthorSubscriptionReturnPath } from './poi-author-subscription-return';

export { friendInvitationReturnPath } from './friend-invitation-return';
export {
  poiAuthorSubscriptionAnchor,
  poiAuthorSubscriptionReturnPath,
  poiAuthorSubscriptionsPath,
} from './poi-author-subscription-return';

export {
  closePushNotifications,
  forgetMeetingPushDevice,
  MeetingPushTimeout,
  readMeetingPushDevice,
  rememberMeetingPushDevice,
  subscribeMeetingPush,
  withMeetingPushLock,
} from './meeting-push-device';

const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const organizationWorkspace = `/trips/organizations(?:/${uuid}/templates/${uuid})?`;
const workspacePaths = new RegExp(
  `^(?:/(?:feed(?:/people)?|chats(?:/${uuid})?|map|pois/(?:${uuid}|manage)|poi-(?:duplicate-)?reports/${uuid}|moderation/poi-(?:duplicates|publications|reports)|notifications|profile(?:/friends)?|trips(?:/${uuid}(?:/days/${uuid}/route)?)?)|${organizationWorkspace})/?$`,
  'i',
);
const localOrigin = 'https://tropio.invalid';
const participationTarget = new RegExp(`^/catalog/${uuid}#participation$`, 'i');
const invitationTarget = new RegExp(`^/invite/${uuid}$`, 'i');
const organizerTarget = new RegExp(`^/organizers/${uuid}$`, 'i');
const savedCollectionId = new RegExp(`^${uuid}$`, 'i');
const sessionCookie = /(?:^|;\s*)tropio_session=[^;\s]+/;

export const guestHome = '/catalog';
export const workspaceHome = '/feed';
export const savedPoisPath = '/pois/manage?section=saved';
export const workspaceConfirmedKey = 'workspace-session-confirmed';
export const workspaceReloadNoticeKey = 'workspace-reload-notice';
export const workspaceMemberKey = 'workspace-member';
export const loginReadyKey = 'workspace-login-ready';
export const invitationFocusKey = 'invitation-focus-after-login';
export const notificationInvitationOriginKey = 'notification-invitation-origin';

export type WorkspaceSession = 'authenticated' | 'guest' | 'unavailable';
export type WorkspaceMember = Pick<IdentityProfile, 'id' | 'avatar' | 'display_name'>;
export type NotificationInvitationOrigin = { viewerId: string; invitationId: string; notificationId: string; path: string; focusPending?: boolean };

export function workspaceMemberOf({ id, avatar, display_name }: WorkspaceMember): WorkspaceMember {
  return { id, avatar, display_name };
}

export function mayCheckWorkspaceSession(cookie: string | undefined) {
  return sessionCookie.test(cookie ?? '');
}

export function getWorkspaceSessionStatus(status: number, data: unknown): WorkspaceSession {
  if (data && typeof data === 'object') {
    if (status === 200 && 'id' in data && typeof data.id === 'string' && data.id) {
      return 'authenticated';
    }
    if (status === 401 && 'code' in data && data.code === 'SESSION_REQUIRED') {
      return 'guest';
    }
  }
  return 'unavailable';
}

export function participationReturnPath(value: unknown): string | undefined {
  if (typeof value === 'string' && participationTarget.test(value)) {
    return value;
  }
  return invitationReturnPath(value) ?? friendInvitationReturnPath(value) ?? poiAuthorSubscriptionReturnPath(value);
}

export function invitationReturnPath(value: unknown): string | undefined {
  if (typeof value === 'string' && invitationTarget.test(value)) {
    return value;
  }
}

export function organizerReturnPath(value: unknown): string | undefined {
  if (typeof value === 'string' && organizerTarget.test(value)) {
    return value;
  }
}

export function savedPoisLocation(collection?: string, view?: 'list' | 'map'): string {
  const query = new URLSearchParams({ section: 'saved' });
  if (collection && savedCollectionId.test(collection)) {
    query.set('collection', collection.toLowerCase());
  }
  if (view === 'map') {
    query.set('view', view);
  }
  return `/pois/manage?${query}`;
}

export function savedPoisReturnPath(value: unknown): string | undefined {
  const path = workspaceReturnPath(value);
  if (!path) {
    return;
  }
  const { pathname, searchParams, hash } = new URL(path, localOrigin);
  const collection = searchParams.get('collection');
  const view = searchParams.get('view');
  if (pathname === '/pois/manage' && !hash && searchParams.get('section') === 'saved'
    && searchParams.size === 1 + Number(collection !== null) + Number(view !== null)
    && (collection === null || savedCollectionId.test(collection))
    && (view === null || view === 'map' || view === 'list')) {
    return savedPoisLocation(collection ?? undefined, view ?? undefined);
  }
}

export function accountTripsReturnPath(value: unknown): string | undefined {
  const path = workspaceReturnPath(value);
  if (path && new URL(path, localOrigin).pathname === '/trips') {
    return path;
  }
}

export function organizationReturnPath(value: unknown): string | undefined {
  const path = workspaceReturnPath(value);
  if (path && new RegExp(`^${organizationWorkspace}/?$`, 'i').test(new URL(path, localOrigin).pathname)) {
    return path;
  }
}

export function tripRosterReturnPath(value: unknown): string | undefined {
  const path = workspaceReturnPath(value);
  if (path) {
    const { pathname, hash } = new URL(path, localOrigin);
    if (new RegExp(`^/trips/${uuid}/?$`, 'i').test(pathname) && (hash === '#members' || hash === '#requests')) {
      return path;
    }
  }
}

export function workspaceReturnPath(value: unknown): string | undefined {
  const direct = participationReturnPath(value) ?? organizerReturnPath(value);
  if (direct) {
    return direct;
  }
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\s]/.test(value)) {
    return;
  }
  const url = new URL(value, localOrigin);
  if (url.origin === localOrigin && workspacePaths.test(url.pathname)) {
    return url.pathname + url.search + url.hash;
  }
}
