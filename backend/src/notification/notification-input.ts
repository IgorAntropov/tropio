import { Buffer } from 'node:buffer';
import { BffProblem } from '../http/bff-problem.js';
import { uuid } from '../identity/identity-input.js';
import { fields } from '../travel/travel-input.js';

export interface NotificationPosition {
  created_at: string;
  id: string;
}

function cursorScope({ includePoiActivity, includePoiAuthorSubscriptions, includeDepartureCancellations, includeDepartureReschedules }: NotificationScope) {
  if (includeDepartureReschedules) {
    return [includePoiActivity, includePoiAuthorSubscriptions, includeDepartureCancellations, true];
  }
  if (includeDepartureCancellations) {
    return [includePoiActivity, includePoiAuthorSubscriptions, true];
  }
  if (includePoiAuthorSubscriptions) {
    return [includePoiActivity, true];
  }
  return includePoiActivity ? [true] : [];
}

export function notificationCursor({ created_at, id }: NotificationPosition, scope: NotificationScope): string {
  return Buffer.from(JSON.stringify([created_at, id,
    ...cursorScope(scope)])).toString('base64url');
}

function parseCursor(value: unknown, scope: NotificationScope): NotificationPosition {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  try {
    const decoded: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    const flags = cursorScope(scope);
    if (Array.isArray(decoded) && decoded.length === 2 + flags.length && flags.every((flag, index) => decoded[index + 2] === flag)) {
      const [created_at, rawId] = decoded as [unknown, unknown];
      if (typeof created_at === 'string' && /^\d{4}-/.test(created_at) && !created_at.startsWith('0000-')
        && new Date(created_at).toISOString() === created_at) {
        return { created_at, id: uuid(rawId) };
      }
    }
  }
  catch {
    throw new BffProblem('INVALID_REQUEST');
  }
  throw new BffProblem('INVALID_REQUEST');
}

function queryFlag(value: unknown) {
  if (value !== undefined && value !== 'true' && value !== 'false') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value === 'true';
}

export interface NotificationScope {
  includeApplications: boolean;
  includeConfirmations: boolean;
  includeDeclines: boolean;
  includeRemovals: boolean;
  includeFriendInvitations: boolean;
  includeDepartureCancellations: boolean;
  includeDepartureReschedules: boolean;
  includePoiActivity: boolean;
  includePoiAuthorSubscriptions: boolean;
}

const notificationScopeFields = ['include_applications', 'include_confirmations', 'include_declines', 'include_removals',
  'include_friend_invitations', 'include_departure_cancellations', 'include_departure_reschedules', 'include_poi_activity', 'include_poi_author_subscriptions'];

function notificationScope({ include_applications, include_confirmations, include_declines, include_removals, include_friend_invitations,
  include_departure_cancellations, include_departure_reschedules, include_poi_activity, include_poi_author_subscriptions }: Record<string, unknown>): NotificationScope {
  return {
    includeApplications: queryFlag(include_applications),
    includeConfirmations: queryFlag(include_confirmations),
    includeDeclines: queryFlag(include_declines),
    includeRemovals: queryFlag(include_removals),
    includeFriendInvitations: queryFlag(include_friend_invitations),
    includeDepartureCancellations: queryFlag(include_departure_cancellations),
    includeDepartureReschedules: queryFlag(include_departure_reschedules),
    includePoiActivity: queryFlag(include_poi_activity),
    includePoiAuthorSubscriptions: queryFlag(include_poi_author_subscriptions),
  };
}

export function notificationPageInput(raw: unknown) {
  const query = fields(raw, ['unread_only', 'limit', 'cursor', ...notificationScopeFields]);
  const { unread_only, limit, cursor } = query;
  const scope = notificationScope(query);
  if (limit !== undefined && (typeof limit !== 'string' || !/^(?:[1-9]|[1-4][0-9]|50)$/.test(limit))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    unreadOnly: queryFlag(unread_only),
    limit: limit === undefined ? 20 : Number(limit),
    after: cursor === undefined ? null : parseCursor(cursor, scope),
    ...scope,
  };
}

export function notificationReadInput(raw: unknown, single: boolean) {
  const query = fields(raw, single ? [...notificationScopeFields, 'expected_invitation_id'] : notificationScopeFields);
  const { expected_invitation_id } = query;
  return {
    ...notificationScope(query),
    expectedInvitationId: expected_invitation_id === undefined ? null : uuid(expected_invitation_id),
  };
}

export function pushCategoryInput(raw: unknown) {
  const { category } = fields(raw, ['category']);
  if (category !== undefined && category !== 'chat') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return category === 'chat' ? 'chat' : 'reminders';
}
