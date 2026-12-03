import {
  applyDecorators,
  Header,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import type { IdentityService } from '../identity/identity.service.js';
import {
  feedFingerprint,
  feedText,
} from '../social/feed-content-input.js';
import {
  date,
  fields,
  travelUuid,
} from '../travel/travel-input.js';

type ReportPosition = { id: string; reported_at: string };

const reportTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}Z$/;

export function privateFeedReports() {
  return applyDecorators(
    Header('Cache-Control', 'private, no-store'), Header('Vary', 'Cookie'), Header('Referrer-Policy', 'no-referrer'),
  );
}

export function feedReportDecisionInput(body: unknown) {
  const { action, basis } = fields(body, ['action', 'basis']);
  if (action !== 'hide' && action !== 'reject' && action !== 'close') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { action, basis: feedText(basis, 500, false) } as const;
}

export function feedReportListInput(query: unknown, ownerId: string, kind: 'entry' | 'comment' | 'review') {
  const { status = 'pending', q = '', limit = '25', cursor } = fields(query, ['status', 'q', 'limit', 'cursor']);
  if ((status !== 'pending' && status !== 'resolved') || typeof limit !== 'string' || !/^(?:[1-9]|[1-4]\d|50)$/.test(limit)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const search = feedText(q, 120, true).toLocaleLowerCase('ru');
  const scope = feedFingerprint([kind === 'review' ? 'trip-review-reports' : `feed-${kind}-reports`, ownerId, status, search]);
  const encode = ({ id, reported_at }: ReportPosition) =>
    Buffer.from([scope, id, reported_at].join('|')).toString('base64url');
  let after: ReportPosition | null = null;
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(cursor)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const [, id, reported_at] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    if (!reported_at || !reportTime.test(reported_at)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    date(reported_at.slice(0, 10));
    after = { id: travelUuid(id), reported_at };
    if (encode(after) !== cursor) {
      throw new BffProblem('INVALID_REQUEST');
    }
  }
  return {
    resolved: status === 'resolved',
    search,
    limit: Number(limit),
    after,
    encode,
  };
}

export async function feedReportOwner(identity: IdentityService, token: string) {
  const id = await identity.requireOwner(token);
  return {
    id,
    confirm: async () => {
      if (await identity.requireOwner(token) !== id) {
        throw new BffProblem('SESSION_REQUIRED');
      }
    },
  };
}
