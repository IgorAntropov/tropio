import {
  randomBytes,
  randomUUID,
} from 'node:crypto';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import type { NestNodeApplication } from '@nestjs/platform-node';
import sharp from 'sharp';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { parse } from 'yaml';
import demoAccount from '../../fixtures/demo-account.json' with { type: 'json' };
import { ensureLocalDemoAccount } from '../local/demo-account.mjs';
import { createApplication } from '../src/create-application.js';
import { ServiceDatabase } from '../src/database/service-database.js';
import { createOwner } from '../src/identity/create-owner.js';
import type { IdentityOptions } from '../src/identity/identity.config.js';
import { tokenHash } from '../src/identity/identity-crypto.js';

type Method = 'GET' | 'POST' | 'PATCH';
type RequestData = {
  method?: Method;
  body?: object;
  rawBody?: string;
  origin?: string | null;
  cookie?: string;
  csrf?: string;
  proxySecret?: string;
  sourceIp?: string;
};
type Avatar = { id: string; url: string };
type Profile = { id: string; display_name: string; bio: string | null; avatar: Avatar | null };
type Me = Profile & { csrf_token: string };
type Mail = { kind: 'verify-email' | 'reset-password'; email: string; token: string };
type Server = { app: NestNodeApplication; endpoint: string };
type Operation = { path: string; method: Method };
type ErrorResponse = {
  $ref?: string;
  content?: Record<string, { schema: ProblemSchema }>;
};
type ProblemSchema = {
  $ref?: string;
  allOf?: ProblemSchema[];
  oneOf?: ProblemSchema[];
  anyOf?: ProblemSchema[];
  properties?: { code?: { const?: string; enum?: string[] } };
};
type Contract = {
  paths: Record<string, Partial<Record<Lowercase<Method>, { responses: Record<string, ErrorResponse> }>>>;
  components: { responses: Record<string, ErrorResponse>; schemas: Record<string, ProblemSchema> };
};

const origin = 'http://127.0.0.1:3000';
const foreignOrigin = 'https://unrelated.example.test';
const password = 'correct-horse-sees-forest';
const newPassword = 'correct-horse-sees-stream';
const problemType = 'application/problem+json';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const contract = parse(readFileSync(new URL('../../docs/contracts/openapi.yaml', import.meta.url), 'utf8')) as Contract;
const publicProfilePath = Object.keys(contract.paths).find(path => path.startsWith('/users/{')) ?? '/users/{userId}';
const avatarImagePath = '/users/{id}/avatars/{avatarId}';
const operations: Operation[] = [
  ...['register', 'resend-verification', 'verify-email', 'login', 'refresh', 'logout',
    'request-password-reset', 'reset-password'].map(name => ({
    path: `/auth/${name}`,
    method: 'POST' as const,
  })),
  { path: '/me', method: 'GET' },
  { path: '/me', method: 'PATCH' },
  { path: '/me/avatar', method: 'PATCH' },
  { path: '/avatar-assets', method: 'GET' },
  { path: publicProfilePath, method: 'GET' },
  { path: avatarImagePath, method: 'GET' },
];
const verifiedPairs = new Set<string>();
const mail: Mail[] = [];
const servers: Server[] = [];
let server: Server;
let databaseUrl: string;

async function start(
  database: string,
  rateLimit?: { source: number; email: number },
  proxySecret?: string,
  options?: Pick<IdentityOptions, 'browserOrigin' | 'oauth' | 'oauthFetch' | 'termsVersion' | 'registrationDocuments'>,
) {
  const app = await createApplication({ logger: false }, {
    databaseUrl: database,
    browserOrigin: origin,
    secureCookies: false,
    proxySecret,
    rateLimit,
    ...options,
    mailer: { send: async (message: Mail) => {
      mail.push(message);
    } },
  });
  try {
    await app.listen(0, '127.0.0.1');
    const running = { app, endpoint: await app.getUrl() };
    servers.push(running);
    return running;
  }
  catch (error) {
    await app.close();
    throw error;
  }
}

beforeAll(async () => {
  const supplied = process.env.TROPIO_IDENTITY_TEST_DATABASE_URL;
  if (!supplied) {
    throw new Error('TROPIO_IDENTITY_TEST_DATABASE_URL must point to a migrated, isolated Identity database');
  }
  databaseUrl = supplied;
  server = await start(databaseUrl);
});

afterAll(async () => {
  await Promise.all(servers.map(({ app }) => app.close()));
});

function send(path: string, data: RequestData = {}, target = server) {
  const method = data.method ?? 'GET';
  const headers = new Headers();
  const requestOrigin = data.origin === undefined && method !== 'GET' ? origin : data.origin;
  if (requestOrigin) {
    headers.set('origin', requestOrigin);
  }
  if (data.cookie) {
    headers.set('cookie', data.cookie);
  }
  if (data.csrf) {
    headers.set('x-csrf-token', data.csrf);
  }
  if (data.proxySecret) {
    headers.set('x-tropio-proxy-secret', data.proxySecret);
  }
  if (data.sourceIp) {
    headers.set('x-tropio-client-ip', data.sourceIp);
  }
  const body = data.rawBody ?? (data.body ? JSON.stringify(data.body) : undefined);
  if (body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return fetch(`${target.endpoint}/api/v1${path}`, {
    method,
    headers,
    body,
    redirect: 'manual',
  });
}

function responseCookie(response: Response, name: string) {
  const value = response.headers.getSetCookie().find(cookie => cookie.startsWith(`${name}=`));
  expect(value).toBeDefined();
  return value!.split(';', 1)[0]!;
}

describe('Public email registration documents', () => {
  it('keeps production email registration closed until public documents are configured', async () => {
    const browserOrigin = 'https://app.tru-la-la.ru';
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TROPIO_REGISTRATION_TERMS_URL', 'https://tru-la-la.ru/landing/conditions-public-beta-v1.txt');
    vi.stubEnv('TROPIO_REGISTRATION_PRIVACY_URL', '');
    vi.stubEnv('TROPIO_OAUTH_PRIVACY_URL', '');
    let production: Server;
    try {
      production = await start(databaseUrl, undefined, undefined, {
        browserOrigin,
        termsVersion: 'unpublished',
      });
    }
    finally {
      vi.unstubAllEnvs();
    }

    expect((await send('/auth/registration-documents', {}, production)).status).toBe(404);
    const email = testEmail();
    const response = await send('/auth/register', {
      method: 'POST',
      origin: browserOrigin,
      body: {
        email,
        password,
        accepted_terms: true,
        terms_version: 'unpublished',
      },
    }, production);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(mail.find(message => message.email === email)).toBeUndefined();

    const reset = await send('/auth/request-password-reset', {
      method: 'POST',
      origin: browserOrigin,
      body: { email },
    }, production);
    expect(reset.status).toBe(202);
  });

  it('requires the displayed version with OAuth disabled', async () => {
    const registration = await start(databaseUrl, undefined, undefined, {
      registrationDocuments: {
        termsVersion: 'public-beta-v1',
        termsUrl: 'https://tru-la-la.ru/landing/conditions-public-beta-v1.txt',
        privacyUrl: 'https://tru-la-la.ru/landing/privacy-policy-v1.txt',
      },
    });
    const documents = await send('/auth/registration-documents', {}, registration);
    expect(documents.status).toBe(200);
    expect(documents.headers.get('cache-control')).toBe('no-store');
    expect(await documents.json()).toEqual({
      terms_version: 'public-beta-v1',
      terms_url: 'https://tru-la-la.ru/landing/conditions-public-beta-v1.txt',
      privacy_url: 'https://tru-la-la.ru/landing/privacy-policy-v1.txt',
    });
    expect((await send('/auth/oauth/yandex/start', {}, registration)).status).toBe(404);

    const email = testEmail();
    const form = { email, password, accepted_terms: true };
    for (const body of [form, { ...form, terms_version: 'superseded' }]) {
      const rejected = await send('/auth/register', { method: 'POST', body }, registration);
      expect(rejected.status).toBe(400);
      expect(await rejected.json()).toMatchObject({ code: 'INVALID_REQUEST' });
      expect(rejected.headers.getSetCookie()).toEqual([]);
    }
    expect(mail.find(message => message.email === email)).toBeUndefined();

    const accepted = await send('/auth/register', {
      method: 'POST',
      body: { ...form, terms_version: 'public-beta-v1' },
    }, registration);
    expect(accepted.status).toBe(202);
    const cookie = responseCookie(accepted, 'tropio_registration');
    const message = mail.find(item => item.email === email && item.kind === 'verify-email');
    expect(message).toBeDefined();
    const verified = await send('/auth/verify-email', {
      method: 'POST',
      cookie,
      body: { token: message!.token },
    }, registration);
    expect(verified.status).toBe(204);

    const signedIn = await send('/auth/login', {
      method: 'POST',
      body: { email, password },
    }, registration);
    expect(signedIn.status).toBe(200);
    const session = responseCookie(signedIn, 'tropio_session');
    const profile = await send('/me', { cookie: session }, registration);
    expect(profile.status).toBe(200);
    expect(await profile.json()).toMatchObject({ display_name: 'Путешественник' });

    const database = new ServiceDatabase(databaseUrl, 'tropio_identity_runtime');
    try {
      const consent = await database.transaction(async (client) => {
        const { rows } = await client.query(
          `SELECT c.document_version FROM identity.user_consents c
           JOIN identity.users u ON u.id = c.user_id
           WHERE u.email_normalized = $1 AND c.document_code = 'terms'`,
          [email],
        );
        return rows;
      });
      expect(consent).toEqual([{ document_version: 'public-beta-v1' }]);
    }
    finally {
      await database.onModuleDestroy();
    }
  });
});

describe('Identity OAuth HTTP flow', () => {
  it('does not start a disabled provider', async () => {
    expect((await send('/auth/oauth/yandex/start')).status).toBe(404);
  });

  it('binds the callback to the browser and persists one account after consent', async () => {
    const subject = String(randomBytes(6).readUIntBE(0, 6) + 1);
    let exchanges = 0;
    const oauthServer = await start(databaseUrl, undefined, undefined, {
      termsVersion: 'public-v1',
      oauth: {
        choices: ['yandex'],
        providers: { yandex: { clientId: 'identity-test-client', clientSecret: 'test-only-secret' } },
        termsVersion: 'public-v1',
        termsUrl: 'https://tru-la-la.ru/terms',
        privacyUrl: 'https://tru-la-la.ru/privacy',
      },
      oauthFetch: async (url) => {
        if (String(url) === 'https://oauth.yandex.ru/token') {
          exchanges += 1;
          return Response.json({ access_token: 'test-only-access-token' });
        }
        expect(String(url)).toBe('https://login.yandex.ru/info?format=json');
        return Response.json({ id: subject, client_id: 'identity-test-client' });
      },
    });
    const documents = await send('/auth/registration-documents', {}, oauthServer);
    expect(await documents.json()).toMatchObject({ terms_version: 'public-v1' });
    const emailForm = {
      email: testEmail(),
      password,
      accepted_terms: true,
      terms_version: 'superseded',
    };
    expect((await send('/auth/register', { method: 'POST', body: emailForm }, oauthServer)).status).toBe(400);

    async function begin(mode = 'login') {
      const startResponse = await send(`/auth/oauth/yandex/start?returnTo=%2Fprofile&mode=${mode}`, {}, oauthServer);
      expect(startResponse.status).toBe(303);
      const redirect = new URL(startResponse.headers.get('location')!);
      expect(redirect.origin).toBe('https://oauth.yandex.ru');
      expect(redirect.searchParams.get('code_challenge_method')).toBe('S256');
      const state = redirect.searchParams.get('state');
      expect(state).toMatch(/^[\w-]{43}$/);
      const browser = responseCookie(startResponse, 'tropio_oauth');
      expect(browser).not.toContain(state);
      return { callback: `/auth/oauth/yandex/callback?code=test-code&state=${state}`, browser };
    }
    const cancelled = await begin('register');
    const denied = await send(cancelled.callback.replace('code=test-code', 'error=access_denied'), { cookie: cancelled.browser }, oauthServer);
    expect(denied.headers.get('location')).toBe('/register?oauth=failed&returnTo=%2Fprofile');
    const first = await begin();
    const foreignCallback = await send(first.callback, {}, oauthServer);
    expect(foreignCallback.headers.get('location')).toBe('/login?oauth=failed');
    expect(foreignCallback.headers.getSetCookie()).toEqual([]);
    expect(exchanges).toBe(0);
    const validCallback = await send(first.callback, { cookie: first.browser }, oauthServer);
    expect(validCallback.headers.get('location')).toBe('/register?oauth=confirm');
    const proof = responseCookie(validCallback, 'tropio_oauth_registration');
    expect((await send('/me', { cookie: proof }, oauthServer)).status).toBe(401);
    expect((await send(first.callback, { cookie: first.browser }, oauthServer)).headers.get('location')).toBe('/login?oauth=failed');
    expect(exchanges).toBe(1);

    const view = await send('/auth/oauth/registration', { cookie: proof }, oauthServer);
    expect(await view.json()).toEqual({ terms_version: 'public-v1', terms_url: 'https://tru-la-la.ru/terms', privacy_url: 'https://tru-la-la.ru/privacy' });
    const consent = { method: 'POST' as const, cookie: proof, body: { terms_version: 'public-v1', accepted_terms: true } };
    expect((await send('/auth/oauth/registration', { ...consent, origin: foreignOrigin }, oauthServer)).status).toBe(403);
    expect((await send('/auth/oauth/registration', { ...consent, body: { ...consent.body, terms_version: 'old' } }, oauthServer)).status).toBe(400);
    const complete = await send('/auth/oauth/registration', consent, oauthServer);
    expect(complete.status).toBe(200);
    expect(await complete.json()).toEqual({ return_to: '/profile' });
    const originalSession = responseCookie(complete, 'tropio_session');
    const me = await send('/me', { cookie: originalSession }, oauthServer);
    expect(me.status).toBe(200);
    const original = await me.json() as Me;
    expect((await send('/auth/oauth/registration', consent, oauthServer)).status).toBe(422);

    const later = await begin();
    const login = await send(later.callback, { cookie: later.browser }, oauthServer);
    expect(login.headers.get('location')).toBe('/profile');
    const newSession = responseCookie(login, 'tropio_session');
    expect(newSession).not.toBe(originalSession);
    const signedIn = await send('/me', { cookie: newSession }, oauthServer);
    expect(await signedIn.json()).toMatchObject({ id: original.id });
  });
});

function resolveResponse(response: ErrorResponse) {
  return response.$ref
    ? contract.components.responses[response.$ref.slice('#/components/responses/'.length)]
    : response;
}

function schemaCodes(schema: ProblemSchema): string[] {
  const { const: code, enum: codes } = schema.properties?.code ?? {};
  const branches = [...(schema.allOf ?? []), ...(schema.oneOf ?? []), ...(schema.anyOf ?? [])];
  const referenced = schema.$ref && contract.components.schemas[schema.$ref.slice('#/components/schemas/'.length)];
  return [
    ...(code ? [code] : []),
    ...(codes ?? []),
    ...branches.flatMap(schemaCodes),
    ...(referenced ? schemaCodes(referenced) : []),
  ];
}

function declaredPairs(operation: Operation) {
  const method = operation.method.toLowerCase() as Lowercase<Method>;
  const responses = contract.paths[operation.path]?.[method]?.responses;
  expect(responses, `${operation.method} ${operation.path} must exist in OpenAPI`).toBeDefined();
  return Object.entries(responses ?? {}).flatMap(([status, source]) => {
    if (!/^[45][0-9]{2}$/.test(status)) {
      return [];
    }
    const schema = resolveResponse(source)?.content?.[problemType]?.schema;
    expect(schema, `${operation.method} ${operation.path} ${status} must declare ${problemType}`).toBeDefined();
    const codes = schemaCodes(schema ?? {});
    expect(codes, `${operation.method} ${operation.path} ${status} must declare a machine code`).not.toHaveLength(0);
    return codes.map(code => `${status} ${code}`);
  });
}

async function expectProblem(response: Response, operation: Operation, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json(?:;|$)/i);
  expect(response.headers.get('cache-control')).toContain('no-store');
  const requestId = response.headers.get('x-request-id');
  expect(requestId).toMatch(uuid);
  expect(await response.json()).toMatchObject({
    type: expect.any(String),
    title: expect.any(String),
    status,
    code,
    request_id: requestId,
  });
  const pair = `${status} ${code}`;
  expect(declaredPairs(operation)).toContain(pair);
  verifiedPairs.add(`${operation.method} ${operation.path} ${pair}`);
}

function problem(path: string, data: RequestData, status: number, code: string, target = server) {
  const userPath = path.includes('/avatars/') ? avatarImagePath : publicProfilePath;
  const declaredPath = path.startsWith('/users/') ? userPath : path;
  return send(path, data, target).then(response => expectProblem(response, {
    path: declaredPath,
    method: data.method ?? 'GET',
  }, status, code));
}

function testEmail() {
  return `traveler-${randomUUID()}@example.test`;
}

function newToken() {
  return randomBytes(32).toString('base64url');
}

function readToken(email: string, kind: Mail['kind']) {
  const next = mail.findLast(message => message.email === email && message.kind === kind);
  expect(next, `Expected a ${kind} message`).toBeDefined();
  return next!.token;
}

function readCookie(response: Response, name: 'tropio_registration' | 'tropio_session') {
  const raw = response.headers.getSetCookie().find(cookie => cookie.startsWith(`${name}=`));
  expect(raw, `Expected ${name} cookie`).toBeDefined();
  expect(raw).toMatch(/(?:^|;\s*)HttpOnly(?:;|$)/i);
  expect(raw).toMatch(/(?:^|;\s*)SameSite=(?:Lax|Strict)(?:;|$)/i);
  expect(raw).not.toMatch(/(?:^|;\s*)Domain=/i);
  const pair = raw!.split(';', 1)[0]!;
  expect(pair.length).toBeGreaterThan(name.length + 20);
  return pair;
}

async function register(email = testEmail()) {
  const response = await send('/auth/register', { method: 'POST', body: { email, password, accepted_terms: true } });
  expect(response.status).toBe(202);
  expect(await response.text()).toBe('');
  return { email, registration: readCookie(response, 'tropio_registration'), token: readToken(email, 'verify-email') };
}

async function verify(account: Awaited<ReturnType<typeof register>>) {
  const response = await send('/auth/verify-email', {
    method: 'POST',
    body: { token: account.token },
    cookie: account.registration,
  });
  expect(response.status).toBe(204);
  expect(await response.text()).toBe('');
  expect(response.headers.getSetCookie().find(value => value.startsWith('tropio_session='))).toMatch(/Path=\/api\/v1;.*HttpOnly.*SameSite=Lax/i);
  expect(response.headers.getSetCookie().some(value => /^tropio_registration=;/.test(value))).toBe(true);
  const cookie = readCookie(response, 'tropio_session');
  const me = await send('/me', { cookie });
  expect(me.status).toBe(200);
  return { cookie, profile: await me.json() as Me };
}

async function login(email: string, suppliedPassword = password) {
  const response = await send('/auth/login', { method: 'POST', body: { email, password: suppliedPassword } });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  return { cookie: readCookie(response, 'tropio_session'), profile: await response.json() as Me };
}

async function accountSession() {
  const account = await register();
  return { ...account, ...await verify(account) };
}

describe('Owner access', () => {
  const email = testEmail();
  let ordinary: Awaited<ReturnType<typeof accountSession>>;

  beforeAll(async () => {
    ordinary = await accountSession();
    const database = new ServiceDatabase(databaseUrl, 'tropio_identity_runtime');
    try {
      await expect(createOwner(database, { email: ordinary.email, password })).rejects.toThrow('existing application account');
      await createOwner(database, { email, password });
      await expect(createOwner(database, { email: testEmail(), password })).rejects.toThrow('owner account already exists');
    }
    finally {
      await database.onModuleDestroy();
    }
  });

  it('supports exactly one separate account and denies ordinary sessions', async () => {
    expect((await send('/admin/access')).status).toBe(401);
    expect((await send('/admin/access', { cookie: ordinary.cookie })).status).toBe(404);

    const response = await send('/auth/login', { method: 'POST', body: { email, password } });
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie().some(cookie => /^tropio_owner=[\w-]+;.*Path=\/admin;.*HttpOnly/.test(cookie))).toBe(true);
    const owner = responseCookie(response, 'tropio_session');
    expect((await send('/admin/access', { cookie: owner })).status).toBe(204);
    const reset = await send('/auth/request-password-reset', { method: 'POST', body: { email } });
    expect(reset.status).toBe(202);
    expect(mail.some(letter => letter.email === email)).toBe(false);
  });

  it('returns only the requested page of real users to the current owner', async () => {
    const owner = await login(email);
    const prefix = randomUUID();
    const created = '2026-11-01T09:00:00.000Z';
    const database = new ServiceDatabase(databaseUrl, 'tropio_identity_runtime');
    let records: { id: string; display_name: string; email: string | null }[];
    try {
      records = await database.transaction(async (client) => {
        const { rows } = await client.query<typeof records[number]>(
          `INSERT INTO identity.users (display_name, email_normalized, email_verified_at, status, created_at, updated_at)
           SELECT $1 || CASE WHEN position = 1 THEN '_%' ELSE ' ' || position END,
                  CASE WHEN position <> 2 THEN $1 || '+' || position || '@example.test' END,
                  CASE WHEN position NOT IN (2, 3) THEN $2::timestamptz END,
                  CASE position WHEN 1 THEN 'blocked' WHEN 28 THEN 'deleted' ELSE 'active' END,
                  $2::timestamptz, $2::timestamptz
           FROM generate_series(1, 28) AS position
           RETURNING id, display_name, email_normalized AS email`,
          [prefix, created],
        );
        const linked = rows.find(row => row.email === null);
        await client.query(
          `INSERT INTO identity.auth_identities (user_id, provider, provider_subject) VALUES ($1, 'yandex', $2)`,
          [linked!.id, prefix],
        );
        return rows;
      });
    }
    finally {
      await database.onModuleDestroy();
    }

    const cookie = owner.cookie;
    const path = '/admin/users';
    const guest = await send(path);
    expect(guest.status).toBe(401);
    expect(await guest.json()).toMatchObject({ code: 'SESSION_REQUIRED' });
    const forbidden = await send(`${path}?page=0`, { cookie: ordinary.cookie });
    expect(forbidden.status).toBe(404);
    expect(await forbidden.json()).toMatchObject({ code: 'NOT_FOUND' });

    const valid = records.filter(row => row.display_name !== `${prefix} 28`).map(row => row.id).sort().reverse();
    const pageOne = await send(`${path}?q=${prefix.toUpperCase()}`, { cookie });
    expect(pageOne.status).toBe(200);
    expect(pageOne.headers.get('cache-control')).toBe('private, no-store');
    const first = await pageOne.json() as { items: { id: string }[]; has_more: boolean };
    expect(first.items.map(row => row.id)).toEqual(valid.slice(0, 25));
    expect(first.has_more).toBe(true);
    const pageTwo = await send(`${path}?q=${prefix}&page=2`, { cookie });
    expect(pageTwo.status).toBe(200);
    const second = await pageTwo.json() as typeof first;
    expect(second.items.map(row => row.id)).toEqual(valid.slice(25));
    expect(second.has_more).toBe(false);
    const pageThree = await send(`${path}?q=${prefix}&page=3`, { cookie });
    expect(await pageThree.json()).toEqual({ items: [], has_more: false });

    const blocked = await send(`${path}?q=${encodeURIComponent(`${prefix}_%`)}`, { cookie });
    expect(await blocked.json()).toEqual({
      has_more: false,
      items: [{
        ...records.find(row => row.email === `${prefix}+1@example.test`),
        status: 'blocked',
        created_at: created,
      }],
    });
    const linked = await send(`${path}?q=${prefix}%202&status=active`, { cookie });
    expect(await linked.json()).toMatchObject({ items: expect.arrayContaining([{ ...records.find(row => row.email === null), status: 'active', created_at: created }]) });
    const pending = await send(`${path}?q=${encodeURIComponent(`${prefix}+3@`)}&status=unverified`, { cookie });
    expect(await pending.json()).toEqual({
      has_more: false,
      items: [{
        ...records.find(row => row.email === `${prefix}+3@example.test`),
        status: 'unverified',
        created_at: created,
      }],
    });

    for (const query of ['page=0', 'page=2147483648', 'page=1&page=2', 'page=1.5', 'status=archived', `q=${'x'.repeat(121)}`, 'q=%00']) {
      const badRequest = await send(`${path}?${query}`, { cookie });
      expect(badRequest.status, query).toBe(400);
      expect(await badRequest.json()).toMatchObject({ code: 'INVALID_REQUEST' });
    }
    const permissions = new ServiceDatabase(databaseUrl, 'tropio_identity_runtime');
    try {
      await permissions.transaction(client => client.query(
        `DELETE FROM identity.user_roles WHERE user_id = $1 AND role_code = 'super_admin'`,
        [owner.profile.id],
      ));
      try {
        const removed = await send(path, { cookie });
        expect(removed.status).toBe(404);
        expect(await removed.json()).toMatchObject({ code: 'NOT_FOUND' });
      }
      finally {
        await permissions.transaction(client => client.query(
          `INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, 'super_admin')`,
          [owner.profile.id],
        ));
      }
    }
    finally {
      await permissions.onModuleDestroy();
    }
    const logout = await send('/auth/logout', { method: 'POST', cookie, csrf: owner.profile.csrf_token });
    expect(logout.status).toBe(204);
    const expired = await send(path, { cookie });
    expect(expired.status).toBe(401);
    expect(await expired.json()).toMatchObject({ code: 'SESSION_REQUIRED' });
  });
});

async function activeAvatars() {
  const response = await send('/avatar-assets');
  expect(response.status).toBe(200);
  const result = await response.json() as { items: Avatar[] };
  expect(result.items.length).toBeGreaterThan(1);
  expect(new Set(result.items.map(avatar => avatar.id)).size).toBe(result.items.length);
  for (const avatar of result.items) {
    expect(avatar.id).toMatch(uuid);
    expect(avatar.url).toMatch(/^\/avatars\/[^/]+\.png$/);
  }
  return result.items;
}

function requestFor(operation: Operation, session: Awaited<ReturnType<typeof accountSession>>): RequestData {
  const cookie = session.cookie;
  const csrf = session.profile.csrf_token;
  const body: Record<string, object> = {
    '/auth/register': { email: testEmail(), password, accepted_terms: true },
    '/auth/resend-verification': { email: session.email },
    '/auth/verify-email': { token: session.token },
    '/auth/login': { email: session.email, password },
    '/auth/request-password-reset': { email: session.email },
    '/auth/reset-password': { token: newToken(), password: newPassword },
    '/me': { display_name: 'Лесной исследователь', bio: 'Люблю тропы' },
    '/me/avatar': { avatar_id: session.profile.avatar?.id ?? randomUUID() },
  };
  return {
    method: operation.method,
    ...(operation.method === 'GET' ? {} : { body: body[operation.path] }),
    cookie: ['/auth/resend-verification', '/auth/verify-email'].includes(operation.path)
      ? session.registration
      : cookie,
    csrf,
  };
}

function examplePath(operation: Operation, userId: string) {
  return operation.path.replace(/\{[^}]+\}/g, userId);
}

describe('BFF Identity HTTP contract', () => {
  it('opens the next transaction after PostgreSQL disconnects an active client', async () => {
    const database = new ServiceDatabase(databaseUrl, 'tropio_identity_runtime');
    try {
      let connectionClosed = false;
      const interrupted = database.transaction(async (client) => {
        const { rows: [connection] } = await client.query('SELECT pg_backend_pid() AS pid');
        const disconnected = new Promise<void>(resolve => client.once('end', resolve));
        await database.transaction(async (other) => {
          await other.query('RESET ROLE');
          await other.query('SELECT pg_terminate_backend($1)', [connection.pid]);
        });
        await disconnected;
        connectionClosed = true;
      });
      await expect(interrupted).rejects.toThrow();
      expect(connectionClosed).toBe(true);
      const resumed = await database.transaction(client => client.query('SELECT 1 AS value'));
      expect(resumed.rows).toEqual([{ value: 1 }]);
    }
    finally {
      await database.onModuleDestroy();
    }
  });

  it('keeps the same local demo login and profile after repeated provisioning', async () => {
    const provision = () => ensureLocalDemoAccount(databaseUrl, demoAccount);
    await Promise.all([provision(), provision()]);
    const { cookie, profile } = await login(demoAccount.email, demoAccount.password);
    expect(profile).toMatchObject({ id: demoAccount.id, display_name: demoAccount.displayName });
    expect(profile.avatar).toBeTruthy();
    const patch = await send('/me', {
      method: 'PATCH',
      cookie,
      csrf: profile.csrf_token,
      body: { display_name: 'После перезапуска' },
    });
    expect(patch.status).toBe(200);
    await provision();
    const again = await login(demoAccount.email, demoAccount.password);
    expect(again.profile).toMatchObject({ id: profile.id, display_name: 'После перезапуска' });
    expect((await send('/me', { cookie })).status).toBe(200);
  }, 20_000);

  it('preserves an existing account that already owns the requested demo email', async () => {
    const account = await accountSession();
    const fixture = { ...demoAccount, id: randomUUID(), email: account.email };
    await expect(ensureLocalDemoAccount(databaseUrl, fixture)).rejects.toThrow();
    expect((await login(account.email)).profile.id).toBe(account.profile.id);
    await problem('/auth/login', {
      method: 'POST',
      body: { email: account.email, password: fixture.password },
    }, 401, 'INVALID_CREDENTIALS');
  }, 20_000);

  it('supports local site names and limits database access to a loopback host', async () => {
    const remote = new URL(databaseUrl);
    remote.searchParams.set('host', 'identity.example.invalid');
    await expect(ensureLocalDemoAccount(remote.href, demoAccount)).resolves.toBe(false);
    remote.searchParams.set('host', 'identity.localhost');
    await expect(ensureLocalDemoAccount(remote.href, demoAccount)).resolves.toBe(false);
    await expect(ensureLocalDemoAccount(databaseUrl, demoAccount, {
      browserOrigin: 'http://tropio.localhost:3000',
      bffHost: 'bff.localhost',
      bffBaseUrl: 'http://bff.localhost:3001',
    })).resolves.toBe(true);
    await expect(ensureLocalDemoAccount(databaseUrl, demoAccount, {
      browserOrigin: 'https://tropio.example',
      bffHost: '127.0.0.1',
    })).resolves.toBe(false);
    await expect(ensureLocalDemoAccount(databaseUrl, demoAccount, {
      browserOrigin: origin,
      bffHost: '0.0.0.0',
    })).resolves.toBe(false);
    await expect(ensureLocalDemoAccount(databaseUrl, demoAccount, {
      bffBaseUrl: 'https://bff.example',
    })).resolves.toBe(false);
  });

  it('returns the BFF Problem for a missing session', async () => {
    await problem('/me', {}, 401, 'SESSION_REQUIRED');
  });

  it('AT-15 assigns one active system avatar on registration without a photo', async () => {
    const account = await register();
    await problem('/auth/login', { method: 'POST', body: { email: account.email, password } }, 401, 'INVALID_CREDENTIALS');
    await problem('/auth/verify-email', { method: 'POST', body: { token: account.token } }, 422, 'INVALID_AUTH_TOKEN');

    await verify(account);
    await problem('/auth/verify-email', { method: 'POST', body: { token: account.token }, cookie: account.registration }, 422, 'INVALID_AUTH_TOKEN');
    const { cookie, profile } = await login(account.email);
    const options = await activeAvatars();
    expect(profile.id).toMatch(uuid);
    expect(profile.csrf_token.length).toBeGreaterThan(20);
    expect(options).toContainEqual(profile.avatar);
    expect(profile).not.toHaveProperty('password_hash');
    expect(profile).not.toHaveProperty('email');

    const reread = await send('/me', { cookie });
    expect(reread.status).toBe(200);
    expect(await reread.json()).toEqual(profile);
  });

  it('AT-16 changes only the system avatar and validates current session and CSRF', async () => {
    const { cookie, profile } = await accountSession();
    const csrf = profile.csrf_token;
    const bio = 'Собираю необычные места';
    const displayName = 'Картограф';
    const edit = await send('/me', {
      method: 'PATCH',
      cookie,
      csrf,
      body: { display_name: displayName, bio },
    });
    expect(edit.status).toBe(200);
    const previous = await edit.json() as Me;
    expect(previous).toMatchObject({ display_name: displayName, bio });

    const options = await activeAvatars();
    const selected = options.find(({ id }) => id !== previous.avatar?.id);
    expect(selected).toBeDefined();
    const body = { avatar_id: selected!.id };
    await problem('/me/avatar', { method: 'PATCH', cookie, body }, 403, 'CSRF_REJECTED');
    await problem('/me/avatar', {
      method: 'PATCH',
      cookie,
      csrf,
      body: { avatar_id: randomUUID() },
    }, 422, 'AVATAR_UNAVAILABLE');

    const change = await send('/me/avatar', {
      method: 'PATCH',
      cookie,
      csrf,
      body,
    });
    expect(change.status).toBe(200);
    const updated = await change.json() as Me;
    expect(updated).toEqual({ ...previous, avatar: selected });
    const reread = await send('/me', { cookie });
    expect(reread.status).toBe(200);
    expect(await reread.json()).toEqual(updated);

    const summary = await send(`/users/${updated.id}`);
    expect(summary.status).toBe(200);
    expect(await summary.json()).toEqual({
      id: updated.id,
      display_name: displayName,
      bio: null,
      avatar: selected,
    });
    await problem(`/users/${randomUUID()}`, {}, 404, 'NOT_FOUND');

    const cleared = await send('/me', {
      method: 'PATCH',
      cookie,
      csrf,
      body: { bio: null },
    });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ ...updated, bio: null });
  });

  it('saves text and a sanitized personal avatar atomically and revokes superseded images', async () => {
    const { cookie, profile: original } = await accountSession();
    const owner = original.id;
    const options = await activeAvatars();
    const image = await sharp({ create: {
      width: 33,
      height: 16,
      channels: 3,
      background: 'tomato',
    } })
      .jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const upload = { content_type: 'image/jpeg', data_base64: image.toString('base64') };
    const update = (body: object) => send('/me', {
      method: 'PATCH',
      cookie,
      csrf: original.csrf_token,
      body,
    });
    const readPath = (avatar: Avatar) => avatar.url.slice('/api/v1'.length);
    const result = await update({ display_name: 'Фотограф', bio: 'По тропе', avatar: upload });
    expect(result.status).toBe(200);
    const saved = await result.json() as Me;
    expect(saved).toMatchObject({ display_name: 'Фотограф', bio: 'По тропе', avatar: { id: expect.stringMatching(uuid) } });
    const first = saved.avatar!;
    expect(first.url).toBe(`/api/v1/users/${owner}/avatars/${first.id}`);
    expect(await (await send(`/users/${owner}`)).json()).toMatchObject({ avatar: first });
    const media = await send(readPath(first));
    expect(media.status).toBe(200);
    expect(media.headers.get('content-type')).toMatch(/^image\/webp/);
    expect(media.headers.get('cache-control')).toContain('no-store');
    const metadata = await sharp(Buffer.from(await media.arrayBuffer())).metadata();
    expect(metadata).toMatchObject({ width: 256, height: 256, format: 'webp' });
    expect(metadata.exif).toBeUndefined();
    expect(metadata.orientation).toBeUndefined();
    expect(await (await update({ avatar: upload })).json()).toEqual(saved);
    expect(await activeAvatars()).toEqual(options);
    await problem(`/users/${randomUUID()}/avatars/${first.id}`, {}, 404, 'NOT_FOUND');

    for (const avatar of [{ content_type: 'image/png', data_base64: upload.data_base64 }, { ...upload, data_base64: image.subarray(0, -8).toString('base64') },
      { ...upload, avatar_id: options[0]!.id }, { ...upload, data_base64: Buffer.alloc(2097153).toString('base64') }]) {
      await expectProblem(await update({ display_name: 'Ошибка', avatar }), { path: '/me', method: 'PATCH' }, 400, 'INVALID_REQUEST');
    }
    await expectProblem(await update({ bio: null, avatar: { avatar_id: randomUUID() } }), { path: '/me', method: 'PATCH' }, 422, 'AVATAR_UNAVAILABLE');
    expect(await (await send('/me', { cookie })).json()).toEqual(saved);

    const next = await sharp({ create: {
      width: 256,
      height: 256,
      channels: 3,
      background: 'teal',
    } }).png().toBuffer();
    const other = (await (await update({ avatar: { content_type: 'image/png', data_base64: next.toString('base64') } })).json() as Me).avatar!;
    expect(other.id).not.toBe(first.id);
    await problem(readPath(first), {}, 404, 'NOT_FOUND');
    expect((await send(readPath(other))).status).toBe(200);
    expect(await (await update({ avatar: { remove_custom_id: first.id } })).json()).toMatchObject({ avatar: other });
    await expectProblem(await update({ avatar: { remove_custom_id: other.id, avatar_id: options[0]!.id } }), { path: '/me', method: 'PATCH' }, 400, 'INVALID_REQUEST');
    const removed = await update({ display_name: 'В пути', avatar: { remove_custom_id: other.id.toUpperCase() } });
    expect(await removed.json()).toMatchObject({ display_name: 'В пути', avatar: options[0] });
    await problem(readPath(other), {}, 404, 'NOT_FOUND');
    expect(await (await update({ avatar: { remove_custom_id: other.id } })).json()).toMatchObject({ avatar: options[0] });
    const reuploaded = (await (await update({ display_name: 'Фотограф', avatar: upload })).json() as Me).avatar!;
    const restored = await update({ avatar: { avatar_id: options[0]!.id } });
    expect(await restored.json()).toMatchObject({ display_name: 'Фотограф', bio: 'По тропе', avatar: options[0] });
    await problem(readPath(reuploaded), {}, 404, 'NOT_FOUND');
  });

  it('hides the selected avatar when its owner is blocked or unverified', async () => {
    const { cookie, profile } = await accountSession();
    const image = await sharp({ create: {
      width: 16,
      height: 16,
      channels: 3,
      background: 'navy',
    } }).webp().toBuffer();
    const response = await send('/me', {
      method: 'PATCH',
      cookie,
      csrf: profile.csrf_token,
      body: { avatar: { content_type: 'image/webp', data_base64: image.toString('base64') } },
    });
    expect(response.status).toBe(200);
    const { avatar } = await response.json() as Me;
    const path = avatar!.url.slice('/api/v1'.length);
    const database = new ServiceDatabase(databaseUrl, 'tropio_identity_runtime');
    try {
      await database.transaction(client => client.query('UPDATE identity.users SET status = \'blocked\' WHERE id = $1', [profile.id]));
      await problem(path, {}, 404, 'NOT_FOUND');
      await database.transaction(client => client.query('UPDATE identity.users SET status = \'active\', email_verified_at = NULL WHERE id = $1', [profile.id]));
      await problem(path, {}, 404, 'NOT_FOUND');
    }
    finally {
      await database.onModuleDestroy();
    }
  });

  it('returns a neutral response for repeat registration and resends only to the initiating browser', async () => {
    const account = await register();
    const impostor = await send('/auth/register', {
      method: 'POST',
      body: { email: account.email, password: newPassword, accepted_terms: true },
    });
    expect(impostor.status).toBe(202);
    expect(await impostor.text()).toBe('');
    const impostorCookie = readCookie(impostor, 'tropio_registration');
    const impostorToken = readToken(account.email, 'verify-email');
    await problem('/auth/verify-email', {
      method: 'POST',
      body: { token: account.token },
      cookie: impostorCookie,
    }, 422, 'INVALID_AUTH_TOKEN');

    const resend = {
      method: 'POST' as const,
      body: { email: account.email },
      cookie: account.registration,
    };
    const beforeCooldown = mail.length;
    const early = await send('/auth/resend-verification', resend);
    await expectProblem(early, { path: '/auth/resend-verification', method: 'POST' }, 429, 'RATE_LIMITED');
    expect(Number(early.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(early.headers.get('retry-after'))).toBeLessThanOrEqual(60);
    const restart = {
      method: 'POST' as const,
      body: { email: account.email, password, accepted_terms: true },
      cookie: account.registration,
    };
    const restarted = await send('/auth/register', restart);
    await expectProblem(restarted, { path: '/auth/register', method: 'POST' }, 429, 'RATE_LIMITED');
    expect(restarted.headers.getSetCookie()).toEqual([]);
    expect(mail).toHaveLength(beforeCooldown);

    const database = new ServiceDatabase(databaseUrl, 'tropio_identity_runtime');
    try {
      await database.transaction(client => client.query(
        `UPDATE identity.pending_registrations SET accepted_at = accepted_at - interval '60 seconds',
          expires_at = expires_at - interval '60 seconds' WHERE token_hash = $1`,
        [tokenHash(account.token)],
      ));
    }
    finally {
      await database.onModuleDestroy();
    }

    const parallel = await Promise.all([
      send('/auth/resend-verification', resend),
      send('/auth/resend-verification', resend),
      send('/auth/register', restart),
    ]);
    expect(parallel.map(result => result.status).sort()).toEqual([202, 429, 429]);
    expect(mail).toHaveLength(beforeCooldown + 1);
    const known = parallel.find(result => result.status === 202)!;
    const unknown = await send('/auth/resend-verification', { method: 'POST', body: { email: testEmail() } });
    expect([known.status, unknown.status]).toEqual([202, 202]);
    expect(await known.text()).toBe(await unknown.text());

    const resentToken = readToken(account.email, 'verify-email');
    expect(resentToken).not.toBe(account.token);
    await problem('/auth/verify-email', {
      method: 'POST',
      body: { token: account.token },
      cookie: account.registration,
    }, 422, 'INVALID_AUTH_TOKEN');
    await verify({ ...account, token: resentToken });
    const conflicting = await send('/auth/verify-email', {
      method: 'POST',
      body: { token: impostorToken },
      cookie: impostorCookie,
    });
    await expectProblem(conflicting, { path: '/auth/verify-email', method: 'POST' }, 422, 'INVALID_AUTH_TOKEN');
    expect(conflicting.headers.getSetCookie()).toEqual([]);

    const sentBefore = mail.length;
    const registration = await send('/auth/register', {
      method: 'POST',
      body: { email: account.email, password: newPassword, accepted_terms: true },
    });
    expect(registration.status).toBe(202);
    expect(await registration.text()).toBe('');
    readCookie(registration, 'tropio_registration');
    expect(mail).toHaveLength(sentBefore);
    await problem('/auth/login', { method: 'POST', body: { email: account.email, password: newPassword } }, 401, 'INVALID_CREDENTIALS');
    await login(account.email);
  });

  it('rotates a session once, rejects a stale cookie, and revokes the current session on logout', async () => {
    const { cookie, profile } = await accountSession();
    const csrf = profile.csrf_token;
    const refresh = { method: 'POST' as const, cookie, csrf };
    const results = await Promise.all([send('/auth/refresh', refresh), send('/auth/refresh', refresh)]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 401]);
    const good = results.find(({ status }) => status === 200)!;
    const stale = results.find(({ status }) => status === 401)!;
    await expectProblem(stale, { path: '/auth/refresh', method: 'POST' }, 401, 'SESSION_REQUIRED');
    const fresh = readCookie(good, 'tropio_session');
    const refreshed = await good.json() as Me;
    expect(fresh).not.toBe(cookie);
    expect(refreshed.csrf_token).not.toBe(csrf);
    await problem('/me', { cookie }, 401, 'SESSION_REQUIRED');

    const logout = await send('/auth/logout', { method: 'POST', cookie: fresh, csrf: refreshed.csrf_token });
    expect(logout.status).toBe(204);
    expect(logout.headers.getSetCookie().some(value => /^tropio_session=;/.test(value))).toBe(true);
    await problem('/me', { cookie: fresh }, 401, 'SESSION_REQUIRED');
  });

  it('keeps reset requests neutral, consumes the link once, and revokes earlier sessions', async () => {
    const { email, cookie } = await accountSession();
    const requestReset = (value: string) => send('/auth/request-password-reset', { method: 'POST', body: { email: value } });
    const unknown = testEmail();
    const existing = await requestReset(email);
    const absent = await requestReset(unknown);
    expect([existing.status, absent.status]).toEqual([202, 202]);
    expect(await existing.text()).toBe(await absent.text());
    expect(mail.some(message => message.email === unknown)).toBe(false);

    const body = { token: readToken(email, 'reset-password'), password: newPassword };
    const reset = await send('/auth/reset-password', { method: 'POST', body });
    expect(reset.status).toBe(204);
    await problem('/auth/reset-password', { method: 'POST', body }, 422, 'INVALID_AUTH_TOKEN');
    await problem('/me', { cookie }, 401, 'SESSION_REQUIRED');
    await problem('/auth/login', { method: 'POST', body: { email, password } }, 401, 'INVALID_CREDENTIALS');
    await login(email, newPassword);
  });

  it('matches declared input, Origin and session errors on every applicable operation', async () => {
    const session = await accountSession();
    await problem('/auth/register', { method: 'POST', rawBody: '{"email":' }, 400, 'INVALID_REQUEST');
    await problem('/auth/login', {
      method: 'POST',
      body: { email: session.email, password },
      origin: null,
    }, 403, 'CSRF_REJECTED');
    for (const operation of operations) {
      const expected = declaredPairs(operation);
      const path = examplePath(operation, session.profile.id);
      const input = requestFor(operation, session);
      if (expected.includes('400 INVALID_REQUEST')) {
        if (operation.method === 'GET') {
          await problem(examplePath(operation, 'invalid-id'), input, 400, 'INVALID_REQUEST');
        }
        else {
          await problem(path, { ...input, body: { unexpected: true } }, 400, 'INVALID_REQUEST');
        }
      }
      if (expected.includes('403 CSRF_REJECTED')) {
        await problem(path, { ...input, origin: foreignOrigin }, 403, 'CSRF_REJECTED');
      }
      if (expected.includes('401 SESSION_REQUIRED')) {
        await problem(path, { ...input, cookie: undefined }, 401, 'SESSION_REQUIRED');
      }
    }
  });

  it('maps database failures to the declared transient BFF error on every dependent operation', async () => {
    const session = await accountSession();
    const unavailableDatabase = new URL(databaseUrl);
    unavailableDatabase.pathname = `/missing_${randomUUID().replaceAll('-', '')}`;
    const unavailable = await start(unavailableDatabase.href);
    for (const operation of operations) {
      if (!declaredPairs(operation).includes('503 DEPENDENCY_UNAVAILABLE')) {
        continue;
      }
      const path = examplePath(operation, session.profile.id);
      await problem(path, requestFor(operation, session), 503, 'DEPENDENCY_UNAVAILABLE', unavailable);
    }
  });

  it('enforces each declared rate limit', async () => {
    const session = await accountSession();
    const limited = await start(databaseUrl, { source: 2, email: 2 });
    for (const operation of operations) {
      if (!declaredPairs(operation).includes('429 RATE_LIMITED')) {
        continue;
      }
      const path = examplePath(operation, session.profile.id);
      const input = requestFor(operation, session);
      let throttled = false;
      for (let hit = 0; hit < 3; hit += 1) {
        const response = await send(path, input, limited);
        if (response.status === 429) {
          await expectProblem(response, operation, 429, 'RATE_LIMITED');
          const retryAfter = response.headers.get('retry-after');
          if (retryAfter !== null) {
            expect(Number(retryAfter)).toBeGreaterThan(0);
          }
          throttled = true;
          break;
        }
        await response.text();
      }
      expect(throttled, `${operation.path} accepted more than the configured burst`).toBe(true);
    }
  });

  it('uses the client IP only from an authenticated proxy for the rate limit', async () => {
    const proxySecret = randomBytes(32).toString('hex');
    const limited = await start(databaseUrl, { source: 1, email: 50 }, proxySecret);
    const path = '/auth/verify-email';
    const operation = { method: 'POST', path } as const;
    const request = { method: 'POST', body: { token: 'invalid-token' } } as const;
    const firstClient = { ...request, sourceIp: '192.0.2.12', proxySecret };
    const secondClient = { ...request, sourceIp: '192.0.2.13', proxySecret };

    await expectProblem(await send(path, firstClient, limited), operation, 422, 'INVALID_AUTH_TOKEN');
    await expectProblem(await send(path, firstClient, limited), operation, 429, 'RATE_LIMITED');
    await expectProblem(await send(path, secondClient, limited), operation, 422, 'INVALID_AUTH_TOKEN');

    await send(path, request, limited);
    const forged = { ...request, sourceIp: '192.0.2.14', proxySecret: 'unsigned' };
    await expectProblem(await send(path, forged, limited), operation, 429, 'RATE_LIMITED');
  });

  it('exercises every status and machine-code pair declared on GIS-02 operations', () => {
    const expected = operations.flatMap(operation => declaredPairs(operation)
      .map(pair => `${operation.method} ${operation.path} ${pair}`));
    expect([...verifiedPairs].sort()).toEqual([...new Set(expected)].sort());
  });
});
