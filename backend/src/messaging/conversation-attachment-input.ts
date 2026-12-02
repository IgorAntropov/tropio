import type { Buffer } from 'node:buffer';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { uuid } from '../identity/identity-input.js';
import { fields } from '../travel/travel-input.js';
import {
  conversationAttachmentContentTypes,
  conversationAttachmentLimits,
} from './conversation-attachment-policy.js';
import type { ConversationAttachmentKind } from './conversation-attachment-policy.js';

export type ConversationLocation = { latitude: number; longitude: number };
export type ConversationAttachmentUpload = {
  kind: ConversationAttachmentKind;
  name: string;
  contentType: string;
  bytes: Buffer;
};
export type ConversationAttachmentsInput = { attachmentIds?: string[]; location?: ConversationLocation };

const maxAttachmentNameLength = 255;
const downloadExtensions = new Map<string, readonly [string, ...string[]]>([
  ['image/jpeg', ['.jpg', '.jpeg']],
  ['image/png', ['.png']],
  ['image/webp', ['.webp']],
  ['application/pdf', ['.pdf']],
  ['video/mp4', ['.mp4']],
]);

export function attachmentName(value: unknown) {
  if (typeof value !== 'string') {
    throw new BffProblem('INVALID_REQUEST');
  }
  const name = value.normalize('NFC').trim();
  if (!name || [...name].length > maxAttachmentNameLength || name === '.' || name === '..' || /[/\\\p{Cc}\p{Cf}\p{Cs}]/u.test(name)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return name;
}

export function attachmentDownloadName(name: string, contentType: string) {
  const allowed = downloadExtensions.get(contentType);
  if (!allowed) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  const position = name.lastIndexOf('.');
  if (position > 0 && allowed.includes(name.slice(position).toLowerCase())) {
    return name;
  }
  const extension = allowed[0];
  const stem = position > 0 ? name.slice(0, position) : name;
  return [...stem].slice(0, maxAttachmentNameLength - extension.length).join('') + extension;
}

function attachmentNameHeader(value: unknown) {
  if (typeof value !== 'string' || value.length > maxAttachmentNameLength * 12) {
    throw new BffProblem('INVALID_REQUEST');
  }
  try {
    return attachmentName(decodeURIComponent(value));
  }
  catch {
    throw new BffProblem('INVALID_REQUEST');
  }
}

export function attachmentUploadInput(request: NodeRequest, query: unknown) {
  const { kind } = fields(query, ['kind']);
  const contentType = request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
  const encoding = request.headers['content-encoding'];
  if ((kind !== 'photo' && kind !== 'pdf' && kind !== 'video') || !contentType || (encoding && encoding !== 'identity')
    || !(conversationAttachmentContentTypes[kind] as readonly string[]).includes(contentType)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const name = attachmentNameHeader(request.headers['x-attachment-name']);
  return {
    kind,
    name,
    contentType,
    limit: conversationAttachmentLimits[kind],
  } as const;
}

export function attachmentDownloadInput(query: unknown) {
  const { download } = fields(query, ['download']);
  if (download !== undefined && download !== '1') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return download === '1';
}

export function attachmentIdsInput(value: unknown) {
  if (value === undefined) {
    return;
  }
  if (!Array.isArray(value) || !value.length || value.length > 5) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const ids = value.map(id => uuid(id).toLowerCase());
  if (new Set(ids).size !== ids.length) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return ids;
}

export function locationInput(value: unknown) {
  if (value === undefined) {
    return;
  }
  const { latitude, longitude } = fields(value, ['latitude', 'longitude']);
  if (typeof latitude !== 'number' || typeof longitude !== 'number'
    || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { latitude, longitude };
}
