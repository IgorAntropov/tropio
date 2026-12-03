import { createHash } from 'node:crypto';
import { BffProblem } from '../http/bff-problem.js';
import { imageType } from '../http/image-format.js';
import { readImageUpload } from '../http/image-upload.js';
import {
  date,
  fields,
  travelUuid,
} from '../travel/travel-input.js';
import type {
  FeedAudience,
  FeedEntry,
  FeedPosition,
} from './feed-queries.js';

export type FeedPhotoInput = { media_id: string; focus_x?: number; focus_y?: number };
export type FeedPostInput = { text: string; audience: FeedAudience; photos: FeedPhotoInput[] };
export type FeedStoryInput = { audience: FeedAudience; caption: string; media_ids: string[] };

export function feedAudience(value: unknown): FeedAudience {
  if (value !== 'friends' && value !== 'world') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value;
}

export function feedText(value: unknown, max: number, empty: boolean) {
  if (typeof value !== 'string' || [...value].length > max || value.includes('\0') || /[\uD800-\uDFFF]/u.test(value)
    || (!empty && !value.trim())) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value.trim();
}

function focus(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value;
}

export function feedPostInput(value: unknown): FeedPostInput {
  const { text, audience, photos } = fields(value, ['text', 'audience', 'photos']);
  if (!Array.isArray(photos) || photos.length > 10) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const entries = photos.map((photo: unknown) => {
    const { media_id, focus_x = 50, focus_y = 50 } = fields(photo, ['media_id', 'focus_x', 'focus_y']);
    return { media_id: travelUuid(media_id), focus_x: focus(focus_x), focus_y: focus(focus_y) };
  });
  if (new Set(entries.map(photo => photo.media_id)).size !== entries.length) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { text: feedText(text, 2000, entries.length > 0), audience: feedAudience(audience), photos: entries };
}

export function feedStoryInput(value: unknown): FeedStoryInput {
  const { audience, caption = '', media_ids } = fields(value, ['audience', 'caption', 'media_ids']);
  if (!Array.isArray(media_ids) || !media_ids.length || media_ids.length > 10) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const ids = media_ids.map(travelUuid);
  if (new Set(ids).size !== ids.length) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { audience: feedAudience(audience), caption: feedText(caption, 180, true), media_ids: ids };
}

export async function feedMediaInput(value: unknown) {
  const { content_type, data_base64 } = fields(value, ['content_type', 'data_base64']);
  const contentType = imageType(content_type);
  if (!contentType || typeof data_base64 !== 'string') {
    throw new BffProblem('INVALID_REQUEST');
  }
  const { bytes } = await readImageUpload({ content_type: contentType, data_base64 }, 8 * 1024 * 1024);
  return { contentType, bytes };
}

export function feedTarget(kind: string, id: string): FeedEntry {
  if (kind !== 'trip' && kind !== 'post' && kind !== 'progress') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { kind, id: travelUuid(id) };
}

export function feedCommentInput(value: unknown) {
  const { text, parent_id } = fields(value, ['text', 'parent_id']);
  return { text: feedText(text, 500, false), parent_id: parent_id == null ? null : travelUuid(parent_id) };
}

export function editFeedCommentInput(value: unknown) {
  const { text } = fields(value, ['text']);
  return feedText(text, 500, false);
}

export function reportFeedInput(value: unknown) {
  const { reason = '' } = fields(value ?? {}, ['reason']);
  return feedText(reason, 500, true);
}

export function feedFingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

const commentTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}Z$/;

export function commentPageInput(value: unknown, viewerId: string, target: FeedEntry) {
  const { limit = '24', cursor } = fields(value, ['limit', 'cursor']);
  if (typeof limit !== 'string' || !/^(?:[1-9]|[1-4]\d|50)$/.test(limit)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const scope = feedFingerprint(['feed-comments', viewerId, target.kind, target.id]);
  const encode = ({ id, published_at }: FeedPosition) => Buffer.from([scope, id, published_at].join('|')).toString('base64url');
  let after: FeedPosition | null = null;
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(cursor)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const [, id, published_at] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    if (!published_at || !commentTime.test(published_at)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    date(published_at.slice(0, 10));
    after = { id: travelUuid(id), published_at };
    if (encode(after) !== cursor) {
      throw new BffProblem('INVALID_REQUEST');
    }
  }
  return { limit: Number(limit), after, encode };
}
