import { randomUUID } from 'node:crypto';
import process from 'node:process';
import type { NestNodeApplication } from '@nestjs/platform-node';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createApplication } from '../src/create-application.js';
import { IdentityDatabase } from '../src/identity/identity-database.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { SocialFriendships } from '../src/social/friendships.js';
import {
  ProfileSocial,
  SocialDatabase,
} from '../src/social/profile-social.js';

type Session = { id: string; cookie: string; csrf: string; name: string };
type Call = {
  method?: 'GET' | 'POST' | 'PUT';
  session?: Session;
  cookie?: string;
  csrf?: false;
  browserOrigin?: string;
  key?: string | false;
  body?: object;
};
type FriendRow = {
  user: {
    id: string;
    display_name: string;
    avatar: { id: string; url: string } | null;
    presence: 'offline' | 'online';
  };
  request_id: string | null;
  rating: { average: number | null; count: number };
};

const origin = 'http://127.0.0.1:3000';
const password = 'correct-horse-sees-river';
const unrated = { average: null, count: 0 };
const mail = new Map<string, string>();
let app: NestNodeApplication | undefined;
let base: string;
let ana: Session;
let boris: Session;
let lev: Session;

function send(path: string, options: Call = {}) {
  const method = options.method ?? 'GET';
  const headers = new Headers();
  const cookie = options.session?.cookie ?? options.cookie;
  if (cookie) {
    headers.set('cookie', cookie);
  }
  if (options.session && options.csrf !== false) {
    headers.set('x-csrf-token', options.session.csrf);
  }
  if (method !== 'GET') {
    headers.set('origin', options.browserOrigin ?? origin);
  }
  if (method === 'PUT' && options.key !== false) {
    headers.set('idempotency-key', options.key ?? randomUUID());
  }
  if (options.body) {
    headers.set('content-type', 'application/json');
  }
  return fetch(`${base}/api/v1${path}`, {
    method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
}

function cookieValue(response: Response, name: string) {
  const value = response.headers.getSetCookie().find(cookie => cookie.startsWith(`${name}=`))?.split(';', 1)[0];
  if (!value) {
    throw new Error(`Missing ${name} cookie in test registration`);
  }
  return value;
}

async function register() {
  const email = `friend-qa-${randomUUID()}@example.test`;
  const registration = await send('/auth/register', { method: 'POST', body: { email, password, accepted_terms: true } });
  expect(registration.status).toBe(202);
  const token = mail.get(email);
  expect(token).toEqual(expect.any(String));
  const confirmed = await send('/auth/verify-email', {
    method: 'POST',
    cookie: cookieValue(registration, 'tropio_registration'),
    body: { token },
  });
  expect(confirmed.status).toBe(204);
  const login = await send('/auth/login', { method: 'POST', body: { email, password } });
  expect(login.status).toBe(200);
  const user = await login.json() as { id: string; display_name: string; csrf_token: string };
  return {
    id: user.id,
    csrf: user.csrf_token,
    cookie: cookieValue(login, 'tropio_session'),
    name: user.display_name,
  };
}

async function state(session: Session, target: Session, method: 'GET' | 'PUT' = 'GET', key?: string) {
  const response = await send(`/me/friend-requests/with/${target.id}`, { method, session, key });
  expect(response.status).toBe(200);
  const result = await response.json() as { state: string; viewer_id: string };
  expect(result.viewer_id).toBe(session.id);
  return result.state;
}

async function entries(session: Session, kind: 'friends' | 'incoming' | 'sent') {
  const response = await send(`/me/friends?kind=${kind}`, { session });
  expect(response.status).toBe(200);
  const page = await response.json() as { items: FriendRow[]; next_cursor: string | null; viewer_id: string };
  expect(page.next_cursor).toBeNull();
  expect(page.viewer_id).toBe(session.id);
  return page.items;
}

async function count(session: Session) {
  const response = await send('/me/friends/incoming-count', { session });
  expect(response.status).toBe(200);
  const result = await response.json() as { count: number; viewer_id: string };
  expect(result.viewer_id).toBe(session.id);
  return result.count;
}

async function problem(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ code, status });
}

function respond(session: Session, requestId: string, action: 'accept' | 'decline' | 'revoke') {
  return send(`/me/friend-requests/${requestId}/${action}`, { method: 'POST', session });
}

beforeAll(async () => {
  const identityUrl = process.env.TROPIO_IDENTITY_TEST_DATABASE_URL;
  const travelUrl = process.env.TROPIO_TRAVEL_TEST_DATABASE_URL;
  const geoUrl = process.env.TROPIO_GEO_TEST_DATABASE_URL;
  const socialUrl = process.env.TROPIO_SOCIAL_TEST_DATABASE_URL;
  if (!identityUrl || !travelUrl || !geoUrl || !socialUrl) {
    throw new Error('Friendship HTTP tests require migrated Identity, Travel, Geo, and Social test database URLs');
  }
  app = await createApplication({ logger: false }, {
    databaseUrl: identityUrl,
    browserOrigin: origin,
    secureCookies: false,
    mailer: { send: async (message) => {
      mail.set(message.email, message.token);
    } },
  }, {
    databaseUrl: travelUrl,
    publicationWorker: false,
    tripLifecycleWorker: false,
  }, { databaseUrl: geoUrl }, socialUrl, { worker: false });
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
  [ana, boris, lev] = await Promise.all([register(), register(), register()]);
});

afterAll(async () => {
  await app?.close();
});

describe('Friends and requests', () => {
  it('requires a session, validates input and checks mutation origin and CSRF', async () => {
    const path = `/me/friend-requests/with/${boris.id}`;
    await problem(await send('/me/friends?kind=friends'), 401, 'SESSION_REQUIRED');
    await problem(await send('/me/friends/incoming-count'), 401, 'SESSION_REQUIRED');
    await problem(await send(path), 401, 'SESSION_REQUIRED');
    await problem(await send(path, { method: 'PUT', session: ana, browserOrigin: 'https://unrelated.example.test' }), 403, 'CSRF_REJECTED');
    await problem(await send(path, { method: 'PUT', session: ana, csrf: false }), 403, 'CSRF_REJECTED');
    await problem(await send(path, { method: 'PUT', session: ana, key: false }), 400, 'INVALID_REQUEST');
    await problem(await send(path, { method: 'PUT', session: ana, key: 'invalid' }), 400, 'INVALID_REQUEST');
    await problem(await send('/me/friend-requests/with/invalid', { session: ana }), 400, 'INVALID_REQUEST');
    await problem(await send(`/me/friend-requests/with/${ana.id.toUpperCase()}`, { method: 'PUT', session: ana }), 400, 'INVALID_REQUEST');
    await problem(await send(`/me/friend-requests/with/${randomUUID()}`, { method: 'PUT', session: ana }), 404, 'NOT_FOUND');
    await problem(await send(`/me/friend-requests/${randomUUID()}/unknown`, { method: 'POST', session: ana }), 400, 'INVALID_REQUEST');
    await problem(await send('/me/friends?kind=incoming&cursor=broken', { session: ana }), 400, 'INVALID_REQUEST');
    await problem(await send('/me/friends?kind=incoming&kind=friends', { session: ana }), 400, 'INVALID_REQUEST');
  });

  it('serializes opposite sends and creates mutual access only after explicit acceptance', async () => {
    const first = await state(ana, boris);
    expect(first).toBe('none');
    const race = await Promise.all([state(ana, boris, 'PUT'), state(boris, ana, 'PUT')]);
    expect(new Set(race)).toEqual(new Set(['sent', 'incoming']));
    const [sender, recipient] = race[0] === 'sent' ? [ana, boris] : [boris, ana];
    expect(await state(sender, recipient, 'PUT')).toBe('sent');
    expect(await count(recipient)).toBe(1);
    expect(await count(sender)).toBe(0);
    expect(await entries(sender, 'friends')).toEqual([]);
    expect(await app?.get(ProfileSocial).areFriends(sender.id, recipient.id)).toBe(false);
    const sent = await entries(sender, 'sent');
    expect(sent).toEqual([{
      user: {
        id: recipient.id,
        display_name: recipient.name,
        avatar: expect.any(Object),
        presence: 'offline',
      },
      rating: unrated,
      request_id: expect.any(String),
    }]);
    const requestId = sent[0]!.request_id!;
    const received = await entries(recipient, 'incoming');
    expect(received).toEqual([{
      user: {
        id: sender.id,
        display_name: sender.name,
        avatar: expect.any(Object),
        presence: 'online',
      },
      rating: unrated,
      request_id: requestId,
    }]);
    await problem(await respond(lev, requestId, 'accept'), 404, 'NOT_FOUND');
    await problem(await respond(sender, requestId, 'accept'), 404, 'NOT_FOUND');
    await problem(await respond(recipient, requestId, 'revoke'), 404, 'NOT_FOUND');
    expect((await respond(recipient, requestId, 'accept')).status).toBe(204);
    expect((await respond(recipient, requestId, 'accept')).status).toBe(204);
    await problem(await respond(sender, requestId, 'revoke'), 409, 'FRIEND_REQUEST_ALREADY_HANDLED');
    expect(await state(sender, recipient, 'PUT')).toBe('friends');
    expect(await state(recipient, sender)).toBe('friends');
    expect(await app?.get(ProfileSocial).areFriends(sender.id, recipient.id)).toBe(true);
    expect(await count(recipient)).toBe(0);
    expect(await entries(recipient, 'incoming')).toEqual([]);
    expect(await entries(sender, 'sent')).toEqual([]);
    expect(await entries(sender, 'friends')).toEqual([{ user: { ...sent[0]!.user, presence: 'online' }, rating: unrated, request_id: null }]);
  });

  it('retains revocation and rejection history without affecting later requests', async () => {
    const firstKey = randomUUID();
    const pendingKey = randomUUID();
    const secondKey = randomUUID();
    expect(await state(ana, lev, 'PUT', firstKey)).toBe('sent');
    expect(await state(ana, lev, 'PUT', pendingKey)).toBe('sent');
    const first = (await entries(ana, 'sent'))[0]!.request_id!;
    expect((await respond(ana, first, 'revoke')).status).toBe(204);
    expect(await state(ana, lev)).toBe('none');
    expect(await state(ana, lev, 'PUT', firstKey.toUpperCase())).toBe('none');
    expect(await state(ana, lev, 'PUT', pendingKey)).toBe('none');
    expect(await state(ana, lev, 'PUT', secondKey)).toBe('sent');
    const second = (await entries(lev, 'incoming'))[0]!.request_id!;
    expect(second).not.toBe(first);
    expect((await respond(ana, first, 'revoke')).status).toBe(204);
    await problem(await respond(lev, first, 'accept'), 409, 'FRIEND_REQUEST_ALREADY_HANDLED');
    expect(await count(lev)).toBe(1);
    expect((await respond(lev, second, 'decline')).status).toBe(204);
    expect((await respond(lev, second, 'decline')).status).toBe(204);
    expect(await state(ana, lev, 'PUT', secondKey)).toBe('none');
    await problem(await send(`/me/friend-requests/with/${boris.id}`, {
      method: 'PUT',
      session: ana,
      key: firstKey,
    }), 409, 'IDEMPOTENCY_KEY_REUSED');
    expect(await count(lev)).toBe(0);
    expect(await state(lev, ana)).toBe('none');
    expect(await entries(ana, 'sent')).toEqual([]);
    expect(await app?.get(ProfileSocial).areFriends(ana.id, lev.id)).toBe(false);
  });

  it('persists a single decision when acceptance and revocation race', async () => {
    expect(await state(lev, boris, 'PUT')).toBe('sent');
    const requestId = (await entries(lev, 'sent'))[0]!.request_id!;
    const [acceptance, revocation] = await Promise.all([
      respond(boris, requestId, 'accept'),
      respond(lev, requestId, 'revoke'),
    ]);
    expect([acceptance.status, revocation.status].toSorted()).toEqual([204, 409]);
    await problem(acceptance.status === 409 ? acceptance : revocation, 409, 'FRIEND_REQUEST_ALREADY_HANDLED');
    expect(await state(lev, boris)).toBe(acceptance.status === 204 ? 'friends' : 'none');
    expect(await count(boris)).toBe(0);
  });

  it('ends only the authorized friendship period and preserves the restored period on replay', async () => {
    const [sender, recipient] = await Promise.all([register(), register()]);
    const friendships = app!.get(SocialFriendships);
    expect(await friendships.activeFriendshipId(sender.id, recipient.id)).toBeNull();
    expect(await state(sender, recipient, 'PUT')).toBe('sent');
    const firstRequest = (await entries(recipient, 'incoming'))[0]!.request_id!;
    expect((await respond(recipient, firstRequest, 'accept')).status).toBe(204);
    const first = (await friendships.activeFriendshipId(sender.id, recipient.id))!;
    expect(first).toMatch(/^[a-f0-9-]{36}$/u);
    expect(await friendships.activeFriendshipId(recipient.id, sender.id)).toBe(first);
    await expect(friendships.endFriendship(lev.id, first)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(friendships.endFriendship(sender.id, randomUUID())).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await friendships.activeFriendshipId(sender.id, recipient.id)).toBe(first);

    await Promise.all([
      friendships.endFriendship(sender.id, first),
      friendships.endFriendship(recipient.id, first),
    ]);
    expect(await friendships.activeFriendshipId(sender.id, recipient.id)).toBeNull();
    expect(await entries(sender, 'friends')).toEqual([]);
    expect(await app!.get(ProfileSocial).areFriends(sender.id, recipient.id)).toBe(false);

    expect(await state(recipient, sender, 'PUT')).toBe('sent');
    const secondRequest = (await entries(sender, 'incoming'))[0]!.request_id!;
    expect((await respond(sender, secondRequest, 'accept')).status).toBe(204);
    const restored = await friendships.activeFriendshipId(sender.id, recipient.id);
    expect(restored).toMatch(/^[a-f0-9-]{36}$/u);
    expect(restored).not.toBe(first);
    await friendships.endFriendship(sender.id, first);
    expect(await friendships.activeFriendshipId(sender.id, recipient.id)).toBe(restored);
    expect(await state(recipient, sender)).toBe('friends');
    await app!.get(IdentityDatabase).transaction(client => client.query(
      'UPDATE identity.sessions SET last_active_at = now() - interval \'4 minutes\' WHERE user_id = $1', [recipient.id],
    ));
    expect(await entries(sender, 'friends')).toEqual([
      {
        user: {
          id: recipient.id,
          display_name: recipient.name,
          avatar: expect.any(Object),
          presence: 'offline',
        },
        rating: unrated,
        request_id: null,
      },
    ]);
    const identity = app!.get(IdentityService);
    const activeTravelers = identity.activeTravelers.bind(identity);
    const presence = vi.spyOn(identity, 'activeTravelers').mockImplementation(async (ids) => {
      const online = await activeTravelers(ids);
      if (ids.includes(recipient.id)) {
        await friendships.endFriendship(sender.id, restored!);
      }
      return online;
    });
    try {
      expect(await entries(sender, 'friends')).toEqual([]);
    }
    finally {
      presence.mockRestore();
    }
  });

  it('rejects a send when the session is revoked while waiting for the pair', async () => {
    const sender = await register();
    const identity = app!.get(IdentityService);
    const original = identity.authenticate.bind(identity);
    let signalInitialAuthentication = () => {};
    const initialAuthentication = new Promise<void>((resolve) => {
      signalInitialAuthentication = resolve;
    });
    const authentication = vi.spyOn(identity, 'authenticate').mockImplementation(async (token) => {
      const userId = await original(token);
      if (userId === sender.id) {
        signalInitialAuthentication();
      }
      return userId;
    });
    const path = `/me/friend-requests/with/${lev.id}`;
    const pending = { response: undefined as Promise<Response> | undefined };
    try {
      await app!.get(SocialDatabase).transaction(async (client) => {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended(
             'social.friend_requests:' || least($1::uuid, $2::uuid)::text || ':' || greatest($1::uuid, $2::uuid)::text, 0))`,
          [sender.id, lev.id],
        );
        pending.response = send(path, { method: 'PUT', session: sender });
        await Promise.race([initialAuthentication, pending.response.then((response) => {
          throw new Error(`Send completed before the viewer authenticated: ${response.status}`);
        })]);
        expect((await send('/auth/logout', { method: 'POST', session: sender })).status).toBe(204);
      });
      await problem(await pending.response!, 401, 'SESSION_REQUIRED');
      expect(await state(lev, sender)).toBe('none');
    }
    finally {
      authentication.mockRestore();
    }
  });

  it('fills pages across hidden accounts and counts only visible pending senders', async () => {
    const ids = Array.from({ length: 126 }, () => randomUUID()).sort();
    const hidden = 100;
    await app!.get(IdentityDatabase).transaction(client => client.query(
      `INSERT INTO identity.users (id, email_normalized, display_name, email_verified_at, status)
       SELECT id, id::text || '@example.test', 'Fixture traveler', now(),
              CASE WHEN position <= $2 THEN 'blocked' ELSE 'active' END
       FROM unnest($1::uuid[]) WITH ORDINALITY AS people(id, position)`,
      [ids, hidden],
    ));
    const { rows: [sample] } = await app!.get(SocialDatabase).transaction(client => client.query<{ id: string }>(
      `INSERT INTO social.friend_requests (sender_id, recipient_id)
       SELECT unnest($1::uuid[]), $2 RETURNING id`,
      [ids, lev.id],
    ));

    expect(await count(lev)).toBe(26);
    await problem(await respond(lev, sample!.id, 'accept'), 404, 'NOT_FOUND');
    const first = await send('/me/friends?kind=incoming', { session: lev });
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('private, no-store');
    const firstPage = await first.json() as { items: FriendRow[]; next_cursor: string };
    expect(firstPage.items.map(row => row.user.id)).toEqual(ids.slice(hidden, hidden + 24));
    expect(firstPage.next_cursor).toBe(ids[hidden + 23]);
    const second = await send(`/me/friends?kind=incoming&cursor=${firstPage.next_cursor}`, { session: lev });
    expect(second.status).toBe(200);
    const secondPage = await second.json() as { items: FriendRow[]; next_cursor: string | null };
    expect(secondPage.items.map(row => row.user.id)).toEqual(ids.slice(hidden + 24));
    expect(secondPage.next_cursor).toBeNull();

    const identity = app!.get(IdentityService);
    const activeTravelers = identity.activeTravelers.bind(identity);
    const presence = vi.spyOn(identity, 'activeTravelers').mockImplementationOnce(async (pageIds) => {
      expect(pageIds).toEqual(ids.slice(hidden, hidden + 24));
      const online = await activeTravelers(pageIds);
      await app!.get(IdentityDatabase).transaction(client => client.query(
        'UPDATE identity.users SET status = \'blocked\' WHERE id = $1', [firstPage.next_cursor],
      ));
      return online;
    });
    try {
      const reply = await send('/me/friends?kind=incoming', { session: lev });
      expect(reply.status).toBe(200);
      const page = await reply.json() as { items: FriendRow[]; next_cursor: string };
      expect(page.items.map(row => row.user.id)).toEqual(ids.slice(hidden, hidden + 23));
      expect(page.next_cursor).toBe(firstPage.next_cursor);
    }
    finally {
      presence.mockRestore();
    }
  });
});
