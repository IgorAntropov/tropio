import type { PoiView } from '../geo/pois/poi.service.js';
import { BffProblem } from '../http/bff-problem.js';
import { feedFingerprint } from '../social/feed-content-input.js';
import {
  date,
  fields,
  travelUuid,
} from '../travel/travel-input.js';

type Position = { id: string; time: string };
const timestamp = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}Z$/u;

export function poiBookmarkPageInput(query: unknown, context: readonly string[]) {
  const { limit = '20', cursor } = fields(query, ['limit', 'cursor']);
  if (typeof limit !== 'string' || !/^(?:[1-9]\d?|100)$/u.test(limit)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const scope = feedFingerprint(context);
  const encode = ({ id, time }: Position) => Buffer.from(`${scope}|${id}|${time}`).toString('base64url');
  if (cursor === undefined) {
    return { limit: Number(limit), after: null, encode };
  }
  if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/u.test(cursor)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const [, id, time] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (!time || !timestamp.test(time)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  date(time.slice(0, 10));
  const after = { id: travelUuid(id), time };
  if (encode(after) !== cursor) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { limit: Number(limit), after, encode };
}

export async function visiblePoiBookmarkPage(
  page: ReturnType<typeof poiBookmarkPageInput>,
  read: (after: Position | null, limit: number) => Promise<Position[]>,
  resolve: (ids: string[]) => Promise<Map<string, PoiView>>,
) {
  const batchSize = Math.max(page.limit + 1, 50);
  const visible: { position: Position; poi: PoiView }[] = [];
  let after = page.after;
  while (visible.length <= page.limit) {
    const bookmarks = await read(after, batchSize);
    const pois = await resolve(bookmarks.map(row => row.id));
    for (const position of bookmarks) {
      const poi = pois.get(position.id);
      if (poi) {
        visible.push({ position, poi });
      }
    }
    if (bookmarks.length < batchSize) {
      break;
    }
    after = bookmarks.at(-1)!;
  }
  return {
    items: visible.slice(0, page.limit).map(({ poi }) => poi),
    next_cursor: visible.length > page.limit ? page.encode(visible[page.limit - 1]!.position) : null,
  };
}
