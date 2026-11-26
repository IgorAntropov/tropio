import { BffProblem } from '../http/bff-problem.js';
import type { FeedPosition } from '../travel/public-catalog.js';
import {
  date,
  fields,
  travelUuid,
} from '../travel/travel-input.js';
import { fingerprint } from './publication-input.js';

const publicationTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}Z$/;

export function feedInput(value: unknown, viewerId: string) {
  const { audience, author, cursor, limit = '24' } = fields(value, ['audience', 'author', 'cursor', 'limit']);
  if ((audience !== 'friends' && audience !== 'world')
    || typeof limit !== 'string' || !/^(?:[1-9]|[1-4]\d|50)$/.test(limit)) {
    throw new BffProblem('INVALID_REQUEST');
  }

  const authorId = author === undefined ? undefined : travelUuid(author).toLowerCase();
  const scope = fingerprint(['feed', viewerId, audience, authorId ?? null]);
  const encode = ({ id, published_at }: FeedPosition, snapshot?: string, asOf?: string) =>
    Buffer.from([scope, id, published_at, snapshot ?? '', asOf ?? ''].join('|')).toString('base64url');
  let after: FeedPosition | undefined;
  let snapshot: string | undefined;
  let asOf: string | undefined;
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(cursor)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const [, id, published_at, ranking, horizon] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    if (!published_at || !publicationTime.test(published_at) || (horizon && !publicationTime.test(horizon))) {
      throw new BffProblem('INVALID_REQUEST');
    }
    date(published_at.slice(0, 10));
    if (horizon) {
      date(horizon.slice(0, 10));
      asOf = horizon;
    }
    after = { id: travelUuid(id), published_at };
    snapshot = ranking ? travelUuid(ranking) : undefined;
    if (encode(after, snapshot, asOf) !== cursor) {
      throw new BffProblem('INVALID_REQUEST');
    }
  }
  return {
    audience,
    authorId,
    after,
    snapshot,
    asOf,
    limit: Number(limit),
    encode,
  } as const;
}
