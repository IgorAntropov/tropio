import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import type { NestNodeApplication } from '@nestjs/platform-node';
import {
  afterAll,
  beforeAll,
  expect,
  it,
  vi,
} from 'vitest';
import { createApplication } from '../src/create-application.js';
import type { IdentityMail } from '../src/identity/identity.config.js';
import {
  getConversationMedia,
  putConversationMedia,
} from '../src/messaging/conversation-media-storage.js';
import { ConversationMedia } from '../src/messaging/conversation-media.js';
import { Conversations } from '../src/messaging/conversations.js';
import { MessagingDatabase } from '../src/messaging/messaging-database.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import { TripChatAccess } from '../src/travel/trip-chat-access.js';

let app: NestNodeApplication | undefined;
let conversations: Conversations;
let messaging: MessagingDatabase;
let social: SocialDatabase;
let origin: string;

const browserOrigin = 'http://127.0.0.1:3000';
const password = 'Test-password-535!';
const mail: IdentityMail[] = [];

type Actor = { id: string; csrf: string; cookie: string };

function request(method: string, path: string, actor?: Actor, body?: object | string | Uint8Array<ArrayBuffer>, overrides: Record<string, string> = {}) {
  const headers = new Headers();
  if (actor) {
    headers.set('cookie', actor.cookie);
    headers.set('x-csrf-token', actor.csrf);
  }
  if (method !== 'GET') {
    headers.set('origin', browserOrigin);
  }
  if (body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  for (const [name, value] of Object.entries(overrides)) {
    headers.set(name, value);
  }
  return fetch(origin + '/api/v1' + path, { method, headers, body: typeof body === 'string' || body instanceof Uint8Array ? body : body && JSON.stringify(body) });
}

async function privateJson<T>(response: Response, status: number) {
  expect(response.status, await response.clone().text()).toBe(status);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Cookie');
  return response.json() as Promise<T>;
}

function sessionCookie(response: Response, name: string) {
  return response.headers.getSetCookie().find(value => value.startsWith(name + '='))!.split(';')[0]!;
}

async function actor(): Promise<Actor> {
  const email = 'messaging-' + randomUUID() + '@example.test';
  const registration = await request('POST', '/auth/register', undefined, { email, password, accepted_terms: true });
  expect(registration.status).toBe(202);
  const verified = await request('POST', '/auth/verify-email', undefined, { token: mail.find(item => item.email === email)?.token }, {
    cookie: sessionCookie(registration, 'tropio_registration'),
  });
  expect(verified.status).toBe(204);
  const login = await request('POST', '/auth/login', undefined, { email, password });
  expect(login.status).toBe(200);
  const profile = await login.json() as { id: string; csrf_token: string };
  return { id: profile.id, csrf: profile.csrf_token, cookie: sessionCookie(login, 'tropio_session') };
}

function testDatabase(service: string) {
  const url = process.env[`TROPIO_${service}_TEST_DATABASE_URL`];
  if (!url) {
    throw new Error(`Messaging tests require a migrated ${service} test database URL`);
  }
  return url;
}

function friend(first: string, second: string) {
  return social.transaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO social.friendships (first_user_id, second_user_id)
       VALUES (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid)) RETURNING id`,
      [first, second],
    );
    return rows[0]!.id;
  });
}

beforeAll(async () => {
  app = await createApplication({ logger: false }, {
    databaseUrl: testDatabase('IDENTITY'),
    browserOrigin,
    secureCookies: false,
    mailer: { send: async (message) => {
      mail.push(message);
    } },
  }, {
    databaseUrl: testDatabase('TRAVEL'),
    publicationWorker: false,
    tripLifecycleWorker: false,
  }, { databaseUrl: testDatabase('GEO') }, testDatabase('SOCIAL'), { worker: false }, {
    databaseUrl: testDatabase('MESSAGING'),
    tripConversationIntakeWorker: false,
  });
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  conversations = app.get(Conversations);
  messaging = app.get(MessagingDatabase);
  social = app.get(SocialDatabase);
});

afterAll(async () => {
  await app?.close();
});

const storage = vi.hoisted(() => new Map<string, Uint8Array<ArrayBuffer>>());

vi.mock('../src/messaging/conversation-media-processing.js', () => ({
  processConversationMedia: vi.fn(async (kind: 'voice' | 'video', bytes: Buffer) => ({
    bytes,
    contentType: kind === 'voice' ? 'audio/mp4' : 'video/mp4',
    durationMs: 1200,
    ...(kind === 'voice' && { waveform: [0, 0.5, 1] }),
  })),
}));

vi.mock('../src/messaging/conversation-media-storage.js', () => ({
  putConversationMedia: vi.fn(async (key: string, bytes: Uint8Array) => storage.set(key, Uint8Array.from(bytes))),
  getConversationMedia: vi.fn(async (key: string, range?: string) => {
    const bytes = storage.get(key)!;
    if (!range) {
      return new Response(bytes, { headers: { 'content-length': String(bytes.length) } });
    }
    const [, startText, endText] = /^bytes=(\d+)-(\d+)$/u.exec(range)!;
    const start = Number(startText);
    const end = Number(endText);
    return new Response(bytes.slice(start, end + 1), {
      status: 206,
      headers: { 'content-range': `bytes ${start}-${end}/${bytes.length}`, 'content-length': String(end - start + 1) },
    });
  }),
  deleteConversationMedia: vi.fn(async (key: string) => storage.delete(key)),
}));

function upload(path: string, viewer: Actor, id: string, bytes = Uint8Array.of(12, 24, 36, 48), overrides?: Record<string, string>) {
  return request('PUT', `${path}/media/${id}?kind=voice`, viewer, bytes, { 'content-type': 'audio/webm', ...overrides });
}

it('publishes a private recording once, streams byte ranges, and isolates listening by viewer', async () => {
  const [sender, viewer, outsider] = await Promise.all([actor(), actor(), actor()]);
  const friendship = await friend(sender.id, viewer.id);
  const chat = await conversations.openDirect(sender.id, viewer.id);
  const path = `/conversations/${chat.id}`;
  const mediaId = randomUUID();
  expect(await privateJson(await upload(path, sender, mediaId, undefined, { 'x-csrf-token': '' }), 403)).toMatchObject({ code: 'CSRF_REJECTED' });
  expect(await privateJson(await upload(path, outsider, mediaId), 404)).toMatchObject({ code: 'NOT_FOUND' });
  vi.mocked(putConversationMedia).mockImplementationOnce(async (key, bytes) => {
    await delay(250);
    storage.set(key, Uint8Array.from(bytes));
  });
  const uploads = await Promise.all([upload(path, sender, mediaId), upload(path, sender, mediaId)]);
  const media = {
    id: mediaId,
    kind: 'voice',
    duration_ms: 1200,
    waveform: [0, 0.5, 1],
  };
  for (const response of uploads) {
    expect(await privateJson(response, 200)).toEqual(media);
  }
  expect(await privateJson(await upload(path, sender, mediaId, Uint8Array.of(2)), 409)).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  expect((await request('GET', `${path}/messages/${randomUUID()}/media/${mediaId}`, viewer)).status).toBe(404);

  const clientMessageId = randomUUID();
  const send = (body: object) => request('POST', `${path}/messages`, sender, body);
  const command = { client_message_id: clientMessageId, text: '', media_id: mediaId };
  const sent = await privateJson<{ id: string }>(await send(command), 200);
  expect(sent).toMatchObject({ media, text: '' });
  expect(await privateJson(await send(command), 200)).toEqual(sent);
  expect(await privateJson(await upload(path, sender, mediaId), 200)).toEqual(media);
  expect(vi.mocked(putConversationMedia).mock.calls.filter(([key]) => key.includes(mediaId))).toHaveLength(1);
  expect(await privateJson(await send({ ...command, media_id: randomUUID() }), 409)).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  expect(await privateJson(await send({ ...command, client_message_id: randomUUID() }), 404)).toMatchObject({ code: 'NOT_FOUND' });
  expect(await privateJson(await request('GET', path, viewer), 200)).toMatchObject({ last_message: { media } });
  const binaryPath = `${path}/messages/${sent.id}/media/${mediaId}`;
  const bytes = await request('GET', binaryPath, viewer);
  expect(bytes.status).toBe(200);
  expect(bytes.headers.get('content-type')).toBe('audio/mp4');
  expect(bytes.headers.get('accept-ranges')).toBe('bytes');
  expect(bytes.headers.get('cache-control')).toBe('private, no-store');
  expect(bytes.headers.get('x-content-type-options')).toBe('nosniff');
  expect([...new Uint8Array(await bytes.arrayBuffer())]).toEqual([12, 24, 36, 48]);
  const range = await request('GET', binaryPath, viewer, undefined, { range: 'bytes=1-2' });
  expect(range.status).toBe(206);
  expect(range.headers.get('content-range')).toBe('bytes 1-2/4');
  expect([...new Uint8Array(await range.arrayBuffer())]).toEqual([24, 36]);
  const invalidRange = await request('GET', binaryPath, viewer, undefined, { range: 'bytes=4-' });
  expect(invalidRange.status).toBe(416);
  expect(invalidRange.headers.get('content-range')).toBe('bytes */4');
  expect((await request('GET', binaryPath, outsider, undefined, { range: 'bytes=0-' })).status).toBe(404);
  await social.transaction(client => client.query('UPDATE social.friendships SET ended_at = clock_timestamp() WHERE id = $1', [friendship]));
  expect(await privateJson(await upload(path, sender, mediaId), 403)).toMatchObject({ code: 'CONVERSATION_READ_ONLY' });
  expect(await privateJson(await request('PUT', `${path}/messages/${sent.id}/listened`, viewer, {}), 200)).toEqual({ listened: true });
  expect(await privateJson(await request('PUT', `${path}/messages/${sent.id}/listened`, viewer, {}), 200)).toEqual({ listened: true });
  expect(await privateJson(await request('GET', `${path}/messages`, viewer), 200)).toMatchObject({ items: [{ media: { ...media, listened: true } }] });
  expect(await privateJson(await request('GET', `${path}/messages`, sender), 200)).toMatchObject({ items: [{ media: { ...media, listened: false } }] });
  expect((await request('PUT', `${path}/messages/${sent.id}/listened`, outsider, {})).status).toBe(404);
  expect(await messaging.transaction(async client => (await client.query('SELECT 1 FROM messaging.chat_notification_facts WHERE message_id = $1', [sent.id])).rowCount)).toBe(1);
}, 15_000);

it('cleans up expired unsent recordings while preserving published history and media replies', async () => {
  const [sender, viewer] = await Promise.all([actor(), actor()]);
  await friend(sender.id, viewer.id);
  const chat = await conversations.openDirect(sender.id, viewer.id);
  const path = `/conversations/${chat.id}`;
  const expired = randomUUID();
  const published = randomUUID();
  expect((await upload(path, sender, expired, undefined, { 'content-type': 'application/octet-stream' })).status).toBe(400);
  expect((await upload(path, sender, expired)).status).toBe(200);
  expect((await upload(path, sender, published)).status).toBe(200);
  const send = (who: Actor, body: object) => request('POST', `${path}/messages`, who, { client_message_id: randomUUID(), ...body });
  expect((await send(viewer, { media_id: published })).status).toBe(404);
  const sent = await privateJson<{ id: string }>(await send(sender, { media_id: published }), 200);
  expect(await messaging.transaction(async client => (await client.query<{ expires_at: Date | null }>(
    'SELECT expires_at FROM messaging.conversation_media WHERE id = $1', [published],
  )).rows[0]?.expires_at)).toBeNull();
  expect(await privateJson(await send(viewer, { text: 'Спасибо', reply_to_message_id: sent.id }), 200)).toMatchObject({
    reply_to: { message_id: sent.id, text: 'Голосовое сообщение' },
  });
  const expire = (ids: string[]) => messaging.transaction(client => client.query(
    `UPDATE messaging.conversation_media SET expires_at = now() - interval '1 minute' WHERE id = ANY($1::uuid[])`,
    [ids],
  ));
  await expire([expired, published]);
  expect((await send(sender, { media_id: expired })).status).toBe(404);
  expect((await upload(path, sender, expired, Uint8Array.of(1, 2, 3))).status).toBe(409);
  const firstKey = [...storage.keys()].find(key => key.includes(expired));
  expect(firstKey).toBeDefined();
  expect((await upload(path, sender, expired)).status).toBe(200);
  const renewedKey = [...storage.keys()].find(key => key.includes(expired));
  expect(renewedKey).toBeDefined();
  expect(renewedKey).not.toBe(firstKey);
  expect(storage.has(firstKey!)).toBe(false);
  expect((await upload(path, sender, published)).status).toBe(200);
  expect(vi.mocked(putConversationMedia).mock.calls.filter(([key]) => key.includes(published))).toHaveLength(1);
  await expire([expired]);
  await app!.get(ConversationMedia).cleanupExpired();
  expect(storage.has(renewedKey!)).toBe(false);
  expect([...storage.keys()].some(key => key.includes(published))).toBe(true);
  expect(await messaging.transaction(async client => (await client.query(
    'SELECT 1 FROM messaging.conversation_media WHERE id = $1', [expired],
  )).rowCount)).toBe(0);
  expect((await upload(path, sender, expired)).status).toBe(200);
  expect([...storage.keys()].find(key => key.includes(expired))).not.toBe(renewedKey);
  const recreated = await privateJson<{ id: string }>(await send(sender, { media_id: expired }), 200);
  storage.delete(renewedKey!);
  expect((await request('GET', `${path}/messages/${recreated.id}/media/${expired}`, viewer)).status).toBe(200);
  const response = await request('GET', `${path}/messages/${sent.id}/media/${published}`, viewer, undefined, { range: 'bytes=-2' });
  expect(response.status).toBe(206);
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([36, 48]);
}, 15_000);

it('uses a fresh object after an uncertain storage write and reaps only the abandoned generation', async () => {
  const [sender, viewer] = await Promise.all([actor(), actor()]);
  await friend(sender.id, viewer.id);
  const chat = await conversations.openDirect(sender.id, viewer.id);
  const path = `/conversations/${chat.id}`;
  const mediaId = randomUUID();
  let delayedKey = '';
  vi.mocked(putConversationMedia).mockImplementationOnce(async (key) => {
    delayedKey = key;
    throw new Error('Storage response interrupted');
  });
  expect((await upload(path, sender, mediaId)).status).toBe(503);
  expect(delayedKey).toContain(mediaId);
  expect((await upload(path, sender, mediaId)).status).toBe(200);
  const newKey = [...storage.keys()].find(key => key.includes(mediaId));
  expect(newKey).toBeDefined();
  expect(newKey).not.toBe(delayedKey);
  const sent = await privateJson<{ id: string }>(await request('POST', `${path}/messages`, sender, {
    client_message_id: randomUUID(),
    media_id: mediaId,
  }), 200);
  storage.set(delayedKey, Uint8Array.of(9, 8, 7, 6));
  const binaryPath = `${path}/messages/${sent.id}/media/${mediaId}`;
  const before = await request('GET', binaryPath, viewer);
  expect(before.status).toBe(200);
  expect([...new Uint8Array(await before.arrayBuffer())]).toEqual([12, 24, 36, 48]);
  await messaging.transaction(client => client.query(
    `UPDATE messaging.conversation_media_retired_objects SET delete_after = now() - interval '1 minute' WHERE media_id = $1`,
    [mediaId],
  ));
  await app!.get(ConversationMedia).cleanupExpired();
  expect(storage.has(delayedKey)).toBe(false);
  expect(storage.has(newKey!)).toBe(true);
  expect((await request('GET', binaryPath, viewer)).status).toBe(200);
}, 15_000);

it('rechecks group access after opening storage and rejects a saved range URL after access is revoked', async () => {
  const [sender, viewer] = await Promise.all([actor(), actor()]);
  const tripId = randomUUID();
  const conversationId = await conversations.ensureTrip(tripId);
  const path = `/conversations/${conversationId}`;
  const tripAccess = app!.get(TripChatAccess);
  let canRead = true;
  const group = vi.spyOn(tripAccess, 'groupAccess').mockImplementation(async (userId, tripIds) => new Map(
    tripIds.map(id => [id, userId === sender.id ? 'write' : canRead ? 'read' : 'none']),
  ));
  const snapshot = vi.spyOn(tripAccess, 'groupSendSnapshot').mockResolvedValue({ access: 'write', recipients: [] });
  try {
    const mediaId = randomUUID();
    expect((await upload(path, sender, mediaId)).status).toBe(200);
    const sent = await privateJson<{ id: string }>(await request('POST', `${path}/messages`, sender, {
      client_message_id: randomUUID(),
      media_id: mediaId,
    }), 200);
    const binaryPath = `${path}/messages/${sent.id}/media/${mediaId}`;
    const cancelled = vi.fn();
    vi.mocked(getConversationMedia).mockImplementationOnce(async () => {
      canRead = false;
      return new Response(new ReadableStream({ cancel: cancelled }), {
        status: 206,
        headers: { 'content-length': '2', 'content-range': 'bytes 0-1/4' },
      });
    });
    const fetchRange = () => request('GET', binaryPath, viewer, undefined, { range: 'bytes=0-1' });
    expect((await fetchRange()).status).toBe(404);
    expect(cancelled).toHaveBeenCalledOnce();
    expect((await fetchRange()).status).toBe(404);
    expect((await request('PUT', `${path}/messages/${sent.id}/listened`, viewer, {})).status).toBe(404);
  }
  finally {
    group.mockRestore();
    snapshot.mockRestore();
  }
}, 15_000);

it('checks write access and upload capacity before reading another recording body', async () => {
  const [sender, viewer, outsider] = await Promise.all([actor(), actor(), actor()]);
  await friend(sender.id, viewer.id);
  const chat = await conversations.openDirect(sender.id, viewer.id);
  let finish!: () => void;
  const hold = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const started = vi.fn();
  const read = vi.fn(async () => ({ kind: 'voice' as const, contentType: 'audio/webm', bytes: Buffer.of(1, 2) }));
  const pending = [randomUUID(), randomUUID()].map(id => conversations.uploadMedia(sender.id, chat.id, id, async () => {
    started();
    await hold;
    return read();
  }));
  try {
    await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(2));
    await expect(conversations.uploadMedia(outsider.id, chat.id, randomUUID(), read)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(conversations.uploadMedia(sender.id, chat.id, randomUUID(), read)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(read).not.toHaveBeenCalled();
  }
  finally {
    finish();
    await Promise.all(pending);
  }
  await expect(conversations.uploadMedia(sender.id, chat.id, randomUUID(), read)).resolves.toMatchObject({ kind: 'voice' });
}, 15_000);
