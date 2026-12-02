import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { BffProblem } from '../http/bff-problem.js';

export function encodeCursor(...parts: string[]) {
  return Buffer.from(parts.join('|')).toString('base64url');
}

export function cursorParts(cursor: string, scope: string, id: string, size: number) {
  if (!/^[\w-]{1,256}$/u.test(cursor)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const bytes = Buffer.from(cursor, 'base64url');
  const [kind, owner, ...parts] = bytes.toString().split('|');
  if (bytes.toString('base64url') !== cursor || kind !== scope || owner !== id || parts.length !== size) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return parts;
}

export function scopeFor(...parts: unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('base64url');
}

export function messagePosition(position: string | undefined) {
  if (!position || !/^[1-9]\d{0,18}$/u.test(position) || BigInt(position) > 9223372036854775807n) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return position;
}
