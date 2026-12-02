import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import type { NestNodeApplication } from '@nestjs/platform-node';
import {
  afterAll,
  beforeAll,
  expect,
  it,
  vi,
} from 'vitest';
import { createApplication } from '../src/create-application.js';
import { BffProblem } from '../src/http/bff-problem.js';
import type { IdentityMail } from '../src/identity/identity.config.js';
import {
  putConversationMedia,
} from '../src/messaging/conversation-media-storage.js';
import { Conversations } from '../src/messaging/conversations.js';
import { MessagingDatabase } from '../src/messaging/messaging-database.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import { ChatNotificationFacts } from '../src/messaging/chat-notification-facts.js';
import { ConversationAttachments } from '../src/messaging/conversation-attachments.js';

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

vi.mock('../src/messaging/conversation-attachment-processing.js', () => ({
  processConversationAttachment: vi.fn(async (kind: 'photo' | 'pdf' | 'video', bytes: Buffer, contentType: string) => ({
    bytes,
    contentType,
    ...(kind === 'video' && { durationMs: 1200 }),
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

const contentTypes = { photo: 'image/png', pdf: 'application/pdf', video: 'video/mp4' };
const filenames = { photo: 'Озеро.png', pdf: 'Схема.pdf', video: 'Переход.mp4' };
const location = { latitude: 56.5021, longitude: 84.9456 };

function upload(path: string, actor: Actor, id: string, kind: keyof typeof contentTypes, name = filenames[kind], headers?: Record<string, string>) {
  return request('PUT', `${path}/attachments/${id}?kind=${kind}`, actor, Uint8Array.of(12, 24, 36, 48), {
    'content-type': contentTypes[kind],
    'x-attachment-name': encodeURIComponent(name),
    ...headers,
  });
}

it('publishes a private ordered bundle and location once and exposes only a safe notification type', async () => {
  const [sender, viewer, outsider] = await Promise.all([actor(), actor(), actor()]);
  const friendship = await friend(sender.id, viewer.id);
  const chat = await conversations.openDirect(sender.id, viewer.id);
  const path = `/conversations/${chat.id}`;
  const [photo, pdf, video] = [randomUUID(), randomUUID(), randomUUID()];
  expect(await privateJson(await upload(path, outsider, photo!, 'photo'), 404)).toMatchObject({ code: 'NOT_FOUND' });
  expect(await privateJson(await upload(path, sender, photo!, 'photo', '../Озеро.png'), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
  expect(await privateJson(await upload(path, sender, photo!, 'photo', undefined, { 'x-csrf-token': '' }), 403))
    .toMatchObject({ code: 'CSRF_REJECTED' });
  const attachments = [];
  for (const [id, kind] of [[photo, 'photo'], [pdf, 'pdf'], [video, 'video']] as const) {
    attachments.push(await privateJson(await upload(path, sender, id, kind), 200));
  }
  expect(attachments).toEqual([
    {
      id: photo,
      kind: 'photo',
      name: filenames.photo,
      size_bytes: 4,
      content_type: 'image/png',
    },
    {
      id: pdf,
      kind: 'pdf',
      name: filenames.pdf,
      size_bytes: 4,
      content_type: 'application/pdf',
    },
    {
      id: video,
      kind: 'video',
      name: filenames.video,
      size_bytes: 4,
      content_type: 'video/mp4',
      duration_ms: 1200,
    },
  ]);
  expect(await privateJson(await upload(path, sender, pdf!, 'pdf', 'Другое.pdf'), 409)).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  const send = (body: object) => request('POST', `${path}/messages`, sender, body);
  const command = { client_message_id: randomUUID(), attachment_ids: [video, photo, pdf], location };
  expect(await privateJson(await send({ ...command, attachment_ids: [photo, randomUUID()] }), 404)).toMatchObject({ code: 'NOT_FOUND' });
  expect(await privateJson(await request('GET', `${path}/messages`, viewer), 200)).toMatchObject({ items: [] });
  const sent = await privateJson<{ id: string }>(await send(command), 200);
  expect(sent).toMatchObject({ text: '', attachments: [attachments[2], attachments[0], attachments[1]], location });
  expect(await privateJson(await send(command), 200)).toEqual(sent);
  expect(await privateJson(await send({ ...command, attachment_ids: [photo, video, pdf] }), 409)).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  expect(await privateJson(await send({ ...command, location: { ...location, latitude: 55 } }), 409)).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  expect(await privateJson(await upload(path, sender, photo!, 'photo'), 200)).toEqual(attachments[0]);
  expect(await privateJson(await request('GET', `${path}/messages`, viewer), 200)).toMatchObject({ items: [expect.objectContaining({ id: sent.id, location })] });
  expect(await privateJson(await request('GET', path, viewer), 200)).toMatchObject({ last_message: { location, attachments: [attachments[2], attachments[0], attachments[1]] } });
  expect((await request('GET', `${path}/messages`, outsider)).status).toBe(404);

  const object = (id: string) => `${path}/messages/${sent.id}/attachments/${id}`;
  const pdfResponse = await request('GET', object(pdf!), viewer);
  expect(pdfResponse.status).toBe(200);
  expect(pdfResponse.headers.get('content-disposition')).toContain(`filename*=UTF-8''${encodeURIComponent(filenames.pdf)}`);
  expect(pdfResponse.headers.get('content-type')).toBe('application/pdf');
  expect(pdfResponse.headers.get('cache-control')).toBe('private, no-store');
  expect(pdfResponse.headers.get('x-content-type-options')).toBe('nosniff');
  const range = await request('GET', object(video!), viewer, undefined, { range: 'bytes=1-2' });
  expect(range.status).toBe(206);
  expect(range.headers.get('content-range')).toBe('bytes 1-2/4');
  expect(await range.bytes()).toEqual(Uint8Array.of(24, 36));
  const badRange = await request('GET', object(video!), viewer, undefined, { range: 'bytes=4-' });
  expect(badRange.status).toBe(416);
  expect(badRange.headers.get('content-range')).toBe('bytes */4');
  expect((await request('GET', `${object(photo!)}?download=1`, viewer)).headers.get('content-disposition')).toMatch(/^attachment;/u);
  expect((await request('GET', object(photo!), outsider)).status).toBe(404);
  expect((await request('GET', `${path}/messages/${randomUUID()}/attachments/${photo}`, viewer)).status).toBe(404);
  await social.transaction(client => client.query('UPDATE social.friendships SET ended_at = clock_timestamp() WHERE id = $1', [friendship]));
  expect((await request('GET', object(photo!), viewer)).status).toBe(200);
  expect((await upload(path, sender, randomUUID(), 'photo')).status).toBe(403);

  const notifications = app!.get(ChatNotificationFacts);
  const facts = (await notifications.pending()).filter(fact => fact.message_id === sent.id);
  expect(facts).toHaveLength(1);
  expect(facts[0]).not.toHaveProperty('location');
  expect(await notifications.destination(facts[0]!)).toEqual({ media_kind: null, attachment_kind: 'attachments' });
}, 15_000);

it('enforces input bounds and shares a standalone static point', async () => {
  const [sender, viewer] = await Promise.all([actor(), actor()]);
  await friend(sender.id, viewer.id);
  const chat = await conversations.openDirect(sender.id, viewer.id);
  const path = `/conversations/${chat.id}`;
  const send = (body: object) => request('POST', `${path}/messages`, sender, { client_message_id: randomUUID(), ...body });
  for (const body of [
    { location: { ...location, latitude: 91 } },
    { location: { ...location, longitude: '50' } },
    { location: { ...location, accuracy: 10 } },
    { location, attachment_ids: Array.from({ length: 5 }, () => randomUUID()) },
    { location, media_id: randomUUID() },
    { attachment_ids: [chat.id, chat.id] },
    { attachment_ids: [] },
  ]) {
    expect(await privateJson(await send(body), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
  }
  const sent = await privateJson<{ id: string }>(await send({ location }), 200);
  expect(sent).toMatchObject({ location, text: '' });
  expect(sent).not.toHaveProperty('attachments');
  const quoted = await privateJson(await request('POST', `${path}/messages`, viewer, {
    client_message_id: randomUUID(),
    text: 'Вижу',
    reply_to_message_id: sent.id,
  }), 200);
  expect(quoted).toMatchObject({ reply_to: { text: 'Геопозиция' } });
  const notificationFacts = app!.get(ChatNotificationFacts);
  const fact = (await notificationFacts.pending()).find(item => item.message_id === sent.id)!;
  expect(await notificationFacts.destination(fact)).toEqual({ media_kind: null, attachment_kind: 'location' });
}, 15_000);

it('uses a download extension matching the verified MIME and preserves the original name for replay', async () => {
  const [sender, viewer] = await Promise.all([actor(), actor()]);
  await friend(sender.id, viewer.id);
  const chat = await conversations.openDirect(sender.id, viewer.id);
  const path = `/conversations/${chat.id}`;
  const cases = [
    { kind: 'pdf', name: 'План.html', downloadName: 'План.pdf' },
    { kind: 'pdf', name: 'Маршрут.PDF', downloadName: 'Маршрут.PDF' },
    {
      kind: 'photo',
      name: 'Фото.JpEg',
      downloadName: 'Фото.JpEg',
      headers: { 'content-type': 'image/jpeg' },
    },
    { kind: 'video', name: 'экран'.repeat(51), downloadName: 'экран'.repeat(50) + 'э.mp4' },
  ] as const;
  const ids = [];
  for (const item of cases) {
    const id = randomUUID();
    const headers = 'headers' in item ? item.headers : undefined;
    ids.push(id);
    const original = await privateJson(await upload(path, sender, id, item.kind, item.name, headers), 200);
    expect(original).toMatchObject({ name: item.name });
    expect(await privateJson(await upload(path, sender, id, item.kind, item.name, headers), 200)).toEqual(original);
  }
  expect(await privateJson(await upload(path, sender, ids[0]!, 'pdf', 'План.pdf'), 409))
    .toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  const sent = await privateJson<{ id: string }>(await request('POST', `${path}/messages`, sender, {
    client_message_id: randomUUID(),
    attachment_ids: ids,
  }), 200);
  for (const [index, item] of cases.entries()) {
    const received = await request('GET', `${path}/messages/${sent.id}/attachments/${ids[index]}?download=1`, viewer);
    expect(received.status).toBe(200);
    expect(received.headers.get('content-disposition')).toBe(`attachment; filename*=UTF-8''${encodeURIComponent(item.downloadName)}`);
    await received.arrayBuffer();
  }
}, 15_000);

it('rolls back publication and preserves all drafts when their original sizes exceed the bundle limit', async () => {
  const [sender, viewer] = await Promise.all([actor(), actor()]);
  await friend(sender.id, viewer.id);
  const chat = await conversations.openDirect(sender.id, viewer.id);
  const path = `/conversations/${chat.id}`;
  const ids = await messaging.transaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO messaging.conversation_attachments (id, conversation_id, owner_id, kind, name, input_size, input_digest,
         content_type, byte_length, duration_ms, expires_at)
       SELECT gen_random_uuid(), $1, $2, file.kind, file.name, file.input_size, sha256(file.name::bytea),
          file.content_type, 4, file.duration_ms, clock_timestamp() + interval '1 day'
       FROM (VALUES
         ('video', 'Первое.mp4', 50000000, 'video/mp4', 120000),
         ('video', 'Второе.mp4', 50000000, 'video/mp4', 120000),
         ('photo', 'Третье.png', 1, 'image/png', NULL)
       ) AS file(kind, name, input_size, content_type, duration_ms)
       RETURNING id`,
      [chat.id, sender.id],
    );
    return rows.map(({ id }) => id);
  });
  const submit = (attachment_ids: string[]) => request('POST', `${path}/messages`, sender, { client_message_id: randomUUID(), attachment_ids });
  expect(await privateJson(await submit(ids), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
  expect(await privateJson(await request('GET', `${path}/messages`, viewer), 200)).toMatchObject({ items: [] });
  expect((await messaging.transaction(client => client.query(
    'SELECT 1 FROM messaging.conversation_attachments WHERE conversation_id = $1 AND expires_at IS NOT NULL',
    [chat.id],
  ))).rowCount).toBe(3);
  expect(await privateJson(await submit(ids.slice(0, 2)), 200)).toMatchObject({ position: '1' });
}, 15_000);

it('retries an interrupted object generation and reaps only abandoned files', async () => {
  const [sender, viewer] = await Promise.all([actor(), actor()]);
  await friend(sender.id, viewer.id);
  const chat = await conversations.openDirect(sender.id, viewer.id);
  const path = `/conversations/${chat.id}`;
  const attachmentId = randomUUID();
  const expiredId = randomUUID();
  vi.mocked(putConversationMedia).mockImplementationOnce(async (key, bytes) => {
    storage.set(key, Uint8Array.from(bytes));
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  });
  expect(await privateJson(await upload(path, sender, attachmentId, 'photo'), 503)).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  const firstKey = [...storage.keys()].find(key => key.includes(attachmentId))!;
  expect(firstKey).toBeDefined();
  expect((await upload(path, sender, attachmentId, 'photo')).status).toBe(200);
  expect((await upload(path, sender, expiredId, 'photo')).status).toBe(200);
  const publishedKey = [...storage.keys()].find(key => key !== firstKey && key.includes(attachmentId))!;
  expect(publishedKey).toBeDefined();
  const sent = await privateJson<{ id: string }>(await request('POST', `${path}/messages`, sender, {
    client_message_id: randomUUID(),
    attachment_ids: [attachmentId],
  }), 200);
  expect((await request('POST', `${path}/messages`, sender, {
    client_message_id: randomUUID(),
    attachment_ids: [attachmentId],
  })).status).toBe(404);
  await messaging.transaction(async (client) => {
    await client.query(`UPDATE messaging.conversation_attachments SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1`, [expiredId]);
    const { rows: [old] } = await client.query<{ object_generation: string }>(
      'DELETE FROM messaging.conversation_attachment_retired_objects WHERE attachment_id = $1 RETURNING object_generation',
      [attachmentId],
    );
    await client.query(
      'INSERT INTO messaging.conversation_attachment_retired_objects (object_generation, conversation_id, attachment_id, delete_after) VALUES ($1, $2, $3, now())',
      [old!.object_generation, chat.id, attachmentId],
    );
  });
  await app!.get(ConversationAttachments).cleanupExpired();
  expect([...storage.keys()].filter(key => key.includes(attachmentId))).toEqual([publishedKey]);
  expect([...storage.keys()].some(key => key.includes(expiredId))).toBe(false);
  const response = await request('GET', `${path}/messages/${sent.id}/attachments/${attachmentId}`, viewer);
  expect(response.status).toBe(200);
  expect(await response.bytes()).toEqual(Uint8Array.of(12, 24, 36, 48));
}, 15_000);
