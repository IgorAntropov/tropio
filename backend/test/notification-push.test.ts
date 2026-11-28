import { Buffer } from 'node:buffer';
import { createECDH } from 'node:crypto';
import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  createPushSender,
  pushConfiguration,
  pushSubscriptionInput,
} from '../src/notification/web-push.js';

const keyPair = createECDH('prime256v1');
const p256dh = keyPair.generateKeys().toString('base64url');
const auth = Buffer.alloc(16, 3).toString('base64url');
const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh, auth } };
const configuration = {
  publicKey: p256dh,
  privateKey: Buffer.from(keyPair.getPrivateKey().toString('hex').padStart(64, '0'), 'hex').toString('base64url'),
  subject: 'mailto:admin@example.org',
};
const payload = {
  kind: 'trip_meeting_reminder' as const,
  id: '0b9c1921-b47d-4ef7-9c3e-48d28fc185ab',
  subscription_id: '74335a01-5a5a-4295-9de3-b97a6cbec83b',
};

describe('Web Push transport', () => {
  it('accepts standard browser endpoints and uncompressed P-256 keys', () => {
    for (const endpoint of [subscription.endpoint, 'https://fcm.googleapis.com/wp/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://web.push.apple.com/abc', 'https://wns2-par02p.notify.windows.com/w/?token=abc']) {
      expect(pushSubscriptionInput({ ...subscription, endpoint })).toEqual({ ...subscription, endpoint });
    }
  });

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:444/fcm/send/abc',
    'https://fcm.googleapis.com.example.org/fcm/send/abc',
    'https://fcm.googleapis.com/fcm/send/abc#fragment',
    'https://fcm.googleapis.com/fcm/send/../abc',
    'https://user@fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com/other/abc',
    'https://127.0.0.1/fcm/send/abc',
  ])('rejects unexpected push endpoint %s', (endpoint) => {
    expect(() => pushSubscriptionInput({ ...subscription, endpoint })).toThrow('INVALID_REQUEST');
  });

  it('rejects wrong curve points, wrong auth lengths and extra fields', () => {
    expect(() => pushSubscriptionInput({ ...subscription, keys: { ...subscription.keys, p256dh: Buffer.alloc(65, 4).toString('base64url') } })).toThrow('INVALID_REQUEST');
    expect(() => pushSubscriptionInput({ ...subscription, keys: { ...subscription.keys, auth: `${auth}x` } })).toThrow('INVALID_REQUEST');
    expect(() => pushSubscriptionInput({ ...subscription, expirationTime: null })).toThrow('INVALID_REQUEST');
  });

  it('only advertises complete, matching VAPID key pairs', () => {
    expect(pushConfiguration(configuration)).toEqual(configuration);
    const other = createECDH('prime256v1');
    other.generateKeys();
    expect(pushConfiguration({ ...configuration, publicKey: other.getPublicKey().toString('base64url') })).toBeUndefined();
    expect(pushConfiguration({ ...configuration, subject: 'http://example.org' })).toBeUndefined();
    expect(pushConfiguration()).toBeUndefined();
  });

  it('sends encrypted VAPID requests with a bounded TTL and parses provider cooldowns', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 429, headers: { 'retry-after': '60' } }));
    await expect(createPushSender(configuration, request)(subscription, payload, 30)).resolves.toEqual({ statusCode: 429, retryAfter: 60 });
    const [endpoint, init] = request.mock.calls[0]!;
    const headers = new Headers(init?.headers);
    expect(endpoint).toBe(subscription.endpoint);
    expect(init?.redirect).toBe('error');
    expect(headers.get('ttl')).toBe('30');
    expect(headers.get('topic')).toHaveLength(32);
    expect(headers.get('content-encoding')).toBe('aes128gcm');
    expect(headers.get('authorization')).toMatch(/^vapid t=/);
    expect(Buffer.from(init?.body as Uint8Array).includes(payload.id)).toBe(false);
  });
});
