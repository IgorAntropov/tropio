import { createHash } from 'node:crypto';
import {
  afterEach,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  deleteConversationMedia,
  getConversationMedia,
  putConversationMedia,
} from '../src/messaging/conversation-media-storage.js';

const key = 'messaging/conversations/fixture.mp4';
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  request.mockReset();
  vi.stubGlobal('fetch', request);
  vi.stubEnv('TROPIO_S3_URL', 'http://127.0.0.1:8333');
  vi.stubEnv('TROPIO_S3_ACCESS_KEY_ID', 'fixtureKey');
  vi.stubEnv('TROPIO_S3_SECRET_ACCESS_KEY', 'fixtureSecret');
  vi.stubEnv('TROPIO_S3_REGION', 'us-east-1');
  vi.stubEnv('TROPIO_S3_BUCKET', 'tropio-media');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('uploads a private object with a signed payload and signed media type', async () => {
  request.mockResolvedValue(new Response(null));
  const bytes = Buffer.from('recording');
  await putConversationMedia(key, bytes, 'video/mp4');
  const [url, options] = request.mock.calls[0]!;
  expect(String(url)).toBe('http://127.0.0.1:8333/tropio-media/messaging/conversations/fixture.mp4');
  expect(options).toMatchObject({ method: 'PUT', body: bytes, redirect: 'error' });
  const headers = new Headers(options?.headers);
  expect(headers.get('content-type')).toBe('video/mp4');
  expect(headers.get('x-amz-content-sha256')).toBe(createHash('sha256').update(bytes).digest('hex'));
  expect(headers.get('authorization')).toMatch(/AWS4-HMAC-SHA256 Credential=fixtureKey\/\d{8}\/us-east-1\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}/);
});

it('streams range responses and propagates an unsatisfied range with signed Range', async () => {
  const part = new Response('cd', { status: 206, headers: { 'content-range': 'bytes 2-3/7' } });
  const unsatisfied = new Response(null, { status: 416, headers: { 'content-range': 'bytes */7' } });
  request.mockResolvedValueOnce(part).mockResolvedValueOnce(unsatisfied);
  expect(await getConversationMedia(key, 'bytes=2-3')).toBe(part);
  expect(await getConversationMedia(key, 'bytes=20-')).toBe(unsatisfied);
  const headers = new Headers(request.mock.calls[0]?.[1]?.headers);
  expect(headers.get('range')).toBe('bytes=2-3');
  expect(headers.get('authorization')).toContain('SignedHeaders=host;range;x-amz-content-sha256;x-amz-date');
});

it('classifies a missing object and deletes idempotently', async () => {
  request.mockResolvedValueOnce(new Response('Missing', { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(getConversationMedia(key)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(deleteConversationMedia(key)).resolves.toBeUndefined();
  await expect(deleteConversationMedia(key)).resolves.toBeUndefined();
  expect(request.mock.calls[1]?.[1]?.method).toBe('DELETE');
});

it('rejects path traversal and handles unexpected upstream responses as unavailable', async () => {
  await expect(getConversationMedia('messaging/../secret')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(new Response('upstream', { status: 502 }));
  await expect(getConversationMedia(key)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
});

it('rejects missing credentials before sending storage traffic', async () => {
  vi.stubEnv('TROPIO_S3_SECRET_ACCESS_KEY', '');
  await expect(getConversationMedia(key)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  expect(request).not.toHaveBeenCalled();
});
