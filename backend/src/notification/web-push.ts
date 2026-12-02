import { Buffer } from 'node:buffer';
import {
  createECDH,
  createHash,
  ECDH,
} from 'node:crypto';
import webPush from 'web-push';
import { BffProblem } from '../http/bff-problem.js';
import { fields } from '../travel/travel-input.js';

export interface WebPushConfiguration {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface PushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushPayload {
  kind: 'trip_meeting_reminder' | 'chat_message';
  id: string;
  subscription_id: string;
}

export interface PushResponse {
  statusCode: number;
  retryAfter?: number;
}

export type PushSender = (subscription: PushSubscription, payload: PushPayload, ttl: number) => Promise<PushResponse>;

function keyBytes(value: unknown, size: number): Buffer {
  if (typeof value !== 'string' || value.length !== Math.ceil(size * 4 / 3) || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length !== size || bytes.toString('base64url') !== value) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return bytes;
}

function pushEndpoint(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('https://') || value.length > 4096 || /[\s\\]/.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const url = URL.parse(value);
  if (!url || value !== url.href || url.username || url.password || url.port || value.includes('#')) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const { hostname, pathname, search } = url;
  const approved = (hostname === 'fcm.googleapis.com' && /^\/(?:fcm\/send|wp)\/[\w:-]+$/.test(pathname) && !search)
    || (hostname === 'updates.push.services.mozilla.com' && /^\/wpush\/v[12]\/[\w-]+$/.test(pathname) && !search)
    || (/^(?:[a-z0-9-]+\.)+push\.apple\.com$/.test(hostname) && /^\/[\w-]+$/.test(pathname) && !search)
    || (/^(?:[a-z0-9-]+\.)+notify\.windows\.com$/.test(hostname) && pathname === '/w/' && !!url.searchParams.get('token'));
  if (!approved) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return url.href;
}

export function pushSubscriptionInput(input: unknown): PushSubscription {
  const subscription = fields(input, ['endpoint', 'keys']);
  const endpoint = pushEndpoint(subscription.endpoint);
  const keys = fields(subscription.keys, ['p256dh', 'auth']);
  const p256dh = keyBytes(keys.p256dh, 65);
  try {
    if (p256dh[0] !== 4) {
      throw new BffProblem('INVALID_REQUEST');
    }
    ECDH.convertKey(p256dh, 'prime256v1');
  }
  catch {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { endpoint, keys: { p256dh: p256dh.toString('base64url'), auth: keyBytes(keys.auth, 16).toString('base64url') } };
}

export function pushConfiguration(options?: Partial<WebPushConfiguration>): WebPushConfiguration | undefined {
  const { publicKey, privateKey, subject } = options ?? {};
  if (!publicKey || !privateKey || !subject) {
    return;
  }
  try {
    const contact = new URL(subject);
    if (contact.protocol !== 'https:' && !(contact.protocol === 'mailto:' && /^[^\s@]+@[^\s@]+$/.test(contact.pathname))) {
      return;
    }
    const pair = createECDH('prime256v1');
    pair.setPrivateKey(keyBytes(privateKey, 32));
    return pair.getPublicKey().equals(keyBytes(publicKey, 65)) ? { publicKey, privateKey, subject } : undefined;
  }
  catch {
    return;
  }
}

function retryDelay(value: string | null) {
  if (value && /^\d{1,8}$/.test(value)) {
    return Number(value);
  }
  const date = value ? Date.parse(value) : NaN;
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - Date.now()) / 1000)) : undefined;
}

export function createPushSender(configuration: WebPushConfiguration, request = fetch): PushSender {
  return async (subscription, payload, ttl) => {
    const topic = createHash('sha256').update(payload.id).digest('base64url').slice(0, 32);
    const message = webPush.generateRequestDetails(subscription, JSON.stringify(payload), {
      vapidDetails: configuration,
      contentEncoding: 'aes128gcm',
      urgency: 'high',
      TTL: ttl,
      topic,
    });
    const response = await request(pushEndpoint(message.endpoint), {
      method: 'POST',
      headers: message.headers,
      body: new Uint8Array(message.body),
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    });
    const retryAfter = retryDelay(response.headers.get('retry-after'));
    await response.body?.cancel().catch(() => undefined);
    return { statusCode: response.status, ...(retryAfter === undefined ? {} : { retryAfter }) };
  };
}
