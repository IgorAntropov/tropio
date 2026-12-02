import { BffProblem } from '../http/bff-problem.js';
import { uuid } from '../identity/identity-input.js';
import {
  date,
  fields,
  requiredText,
} from '../travel/travel-input.js';

export function cursorValue(value: unknown): string | undefined {
  if (value !== undefined && (typeof value !== 'string' || value.length < 1 || value.length > 256)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value;
}

export function cursorInput(query: unknown) {
  return cursorValue(fields(query, ['cursor']).cursor);
}

function timestamp(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const match = typeof value === 'string'
    ? /^(\d{4}-\d{2}-\d{2})[Tt]((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d{1,6}))?([Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u.exec(value)
    : null;
  if (!match) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const [, day, time, fraction, zone] = match;
  date(day);
  const microseconds = (fraction ?? '').padEnd(6, '0');
  const utc = new Date(`${day}T${time}.${microseconds.slice(0, 3)}${zone!.toUpperCase()}`).toISOString();
  date(utc.slice(0, 10));
  return `${utc.slice(0, -1)}${microseconds.slice(3)}Z`;
}

export function listSearchInput(value: unknown) {
  const body = fields(value, ['q', 'unread_only', 'cursor']);
  if (body.unread_only !== undefined && typeof body.unread_only !== 'boolean') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    q: requiredText(body.q, 2000).toLowerCase(),
    unreadOnly: body.unread_only ?? false,
    cursor: cursorValue(body.cursor),
  };
}

export function messageSearchInput(value: unknown) {
  const body = fields(value, ['q', 'author_id', 'from', 'until', 'cursor', 'attachment_kind']);
  if (typeof body.q !== 'string' || (body.q.trim() === '' && body.q.length > 2000)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const q = body.q.trim() === '' ? '' : requiredText(body.q, 2000);
  const author = body.author_id === undefined ? undefined : uuid(body.author_id).toLowerCase();
  const from = timestamp(body.from);
  const until = timestamp(body.until);
  const attachmentKind = body.attachment_kind;
  if (attachmentKind !== undefined && attachmentKind !== 'photo' && attachmentKind !== 'pdf'
    && attachmentKind !== 'video' && attachmentKind !== 'location') {
    throw new BffProblem('INVALID_REQUEST');
  }
  if ((!q && !author && !from && !until && !attachmentKind) || (from && until && from >= until)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    q,
    author,
    from,
    until,
    ...(attachmentKind && { attachmentKind }),
    cursor: cursorValue(body.cursor),
  };
}

export type ListSearch = ReturnType<typeof listSearchInput>;
export type MessageSearch = ReturnType<typeof messageSearchInput>;
