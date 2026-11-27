import { Buffer } from 'node:buffer';
import { BffProblem } from '../http/bff-problem.js';
import { uuid } from '../identity/identity-input.js';
import { fields } from '../travel/travel-input.js';

export interface NotificationPosition {
  created_at: string;
  id: string;
}

export function notificationCursor({ created_at, id }: NotificationPosition): string {
  return Buffer.from(JSON.stringify([created_at, id])).toString('base64url');
}

function parseCursor(value: unknown): NotificationPosition {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  try {
    const decoded: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (Array.isArray(decoded) && decoded.length === 2) {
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

export function notificationPageInput(raw: unknown) {
  const query = fields(raw, ['unread_only', 'limit', 'cursor']);
  const { unread_only, limit, cursor } = query;
  if (unread_only !== undefined && unread_only !== 'true' && unread_only !== 'false') {
    throw new BffProblem('INVALID_REQUEST');
  }
  if (limit !== undefined && (typeof limit !== 'string' || !/^(?:[1-9]|[1-4][0-9]|50)$/.test(limit))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { unreadOnly: unread_only === 'true', limit: limit === undefined ? 20 : Number(limit), after: cursor === undefined ? null : parseCursor(cursor) };
}
