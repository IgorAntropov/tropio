import { Buffer } from 'node:buffer';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { fields } from '../travel/travel-input.js';

export type ConversationMediaKind = 'voice' | 'video';

export type ConversationMediaUpload = {
  kind: ConversationMediaKind;
  contentType: string;
  bytes: Buffer;
};

export function mediaUploadInput(request: NodeRequest, query: unknown) {
  const { kind } = fields(query, ['kind']);
  if (kind !== 'voice' && kind !== 'video') {
    throw new BffProblem('INVALID_REQUEST');
  }
  const type = request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
  const encoding = request.headers['content-encoding'];
  const requiredType = kind === 'voice' ? 'audio' : 'video';
  if ((type !== `${requiredType}/mp4` && type !== `${requiredType}/webm`) || (encoding && encoding !== 'identity')) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { kind, contentType: type, limit: (kind === 'voice' ? 16 : 48) * 1024 * 1024 } as const;
}

export async function mediaUploadBytes(request: NodeRequest, limit: number) {
  const declared = request.headers['content-length'];
  if (declared !== undefined && (!/^\d+$/u.test(declared) || Number(declared) > limit || Number(declared) < 1)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    length += chunk.length;
    if (length > limit) {
      throw new BffProblem('INVALID_REQUEST');
    }
    chunks.push(chunk);
  }
  if (!length || (declared !== undefined && length !== Number(declared))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return Buffer.concat(chunks, length);
}

export function conversationMediaRange(value: string, size: number) {
  const [, first, last] = /^bytes=(\d{0,30})-(\d{0,30})$/iu.exec(value.trim()) ?? [];
  if (!first && !last) {
    return undefined;
  }
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return start <= end ? { start, end, header: `bytes=${start}-${end}` } : undefined;
}
