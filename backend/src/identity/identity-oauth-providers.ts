import { createHash } from 'node:crypto';
import { BffProblem } from '../http/bff-problem.js';

export type OAuthChoice = 'yandex' | 'mail' | 'vk';
export type OAuthProviderConfig = {
  yandex?: { clientId: string; clientSecret: string };
  vk?: { clientId: string };
};

type OAuthFlow = { state: string; verifier: string };
type OAuthCallback = OAuthFlow & { code: string; deviceId?: string };
type OAuthIdentity = { issuer: 'yandex' | 'vk'; subject: string; displayName: string };

function callbackUrl(choice: OAuthChoice, origin: string): string {
  return new URL(`/api/v1/auth/oauth/${choice}/callback`, origin).href;
}

export function oauthAuthorizationUrl(
  choice: OAuthChoice,
  providers: OAuthProviderConfig,
  origin: string,
  flow: OAuthFlow,
): URL {
  const provider = choice === 'yandex' ? providers.yandex : providers.vk;
  if (!provider) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  const url = new URL(choice === 'yandex' ? 'https://oauth.yandex.ru/authorize' : 'https://id.vk.ru/authorize');
  url.search = new URLSearchParams({
    client_id: provider.clientId,
    response_type: 'code',
    redirect_uri: callbackUrl(choice, origin),
    state: flow.state,
    code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'),
    code_challenge_method: choice === 'yandex' ? 'S256' : 's256',
  }).toString();

  if (choice === 'yandex') {
    url.searchParams.set('scope', 'login:info');
  }
  else {
    // Match the VK ID OAuthList provider hints. Use the default basic profile scope.
    url.searchParams.set('provider', choice === 'mail' ? 'mail_ru' : 'vkid');
    if (choice === 'mail') {
      url.searchParams.set('prompt', 'login');
    }
  }
  return url;
}

function jsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return value as Record<string, unknown>;
}

async function providerJson(send: typeof fetch, url: string, init: RequestInit): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await send(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
  }
  catch {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    const credentialsRejected = [400, 401, 403].includes(response.status);
    throw new BffProblem(credentialsRejected ? 'INVALID_AUTH_TOKEN' : 'DEPENDENCY_UNAVAILABLE');
  }

  let value: unknown;
  try {
    value = await response.json();
  }
  catch {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  const body = jsonObject(value);
  if (Object.hasOwn(body, 'error')) {
    throw new BffProblem('INVALID_AUTH_TOKEN');
  }
  return body;
}

function accessToken(value: unknown): string {
  if (typeof value !== 'string' || !/^[!-~]{1,8192}$/u.test(value)) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return value;
}

function subjectId(value: unknown): string {
  const subject = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof subject !== 'string' || !/^[1-9][0-9]{0,19}$/u.test(subject)) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return subject;
}

function profileName(value: unknown): string {
  const cleaned = typeof value === 'string'
    ? value.replace(/[\p{Cc}\p{Cs}\p{Bidi_Control}\s]+/gu, ' ').trim().normalize('NFC')
    : '';
  return Array.from(cleaned).slice(0, 80).join('').trimEnd() || 'Путешественник';
}

async function yandexIdentity(
  config: NonNullable<OAuthProviderConfig['yandex']>,
  flow: OAuthCallback,
  send: typeof fetch,
): Promise<OAuthIdentity> {
  const exchange = await providerJson(send, 'https://oauth.yandex.ru/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code: flow.code,
      code_verifier: flow.verifier,
    }),
  });
  const profile = await providerJson(send, 'https://login.yandex.ru/info?format=json', {
    headers: { Authorization: `OAuth ${accessToken(exchange.access_token)}` },
  });
  if (profile.client_id !== config.clientId) {
    throw new BffProblem('INVALID_AUTH_TOKEN');
  }
  return { issuer: 'yandex', subject: subjectId(profile.id), displayName: profileName(profile.display_name) };
}

async function vkIdentity(
  choice: 'mail' | 'vk',
  config: NonNullable<OAuthProviderConfig['vk']>,
  origin: string,
  flow: OAuthCallback,
  send: typeof fetch,
): Promise<OAuthIdentity> {
  if (!flow.deviceId || !/^[!-~]{1,512}$/u.test(flow.deviceId)) {
    throw new BffProblem('INVALID_AUTH_TOKEN');
  }

  // VK ID Web SDK puts the exchange parameters in the query and the code in the form.
  const query = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: config.clientId,
    redirect_uri: callbackUrl(choice, origin),
    code_verifier: flow.verifier,
    state: flow.state,
    device_id: flow.deviceId,
  });
  const exchange = await providerJson(send, `https://id.vk.ru/oauth2/auth?${query}`, {
    method: 'POST',
    body: new URLSearchParams({ code: flow.code }),
  });
  if (exchange.state !== flow.state) {
    throw new BffProblem('INVALID_AUTH_TOKEN');
  }
  const subject = subjectId(exchange.user_id);
  const profileQuery = new URLSearchParams({ client_id: config.clientId });
  const result = await providerJson(send, `https://id.vk.ru/oauth2/user_info?${profileQuery}`, {
    method: 'POST',
    body: new URLSearchParams({ access_token: accessToken(exchange.access_token) }),
  });
  const profile = jsonObject(result.user);
  if (subjectId(profile.user_id) !== subject) {
    throw new BffProblem('INVALID_AUTH_TOKEN');
  }
  return { issuer: 'vk', subject, displayName: profileName(profile.first_name) };
}

export async function oauthExchangeIdentity(
  choice: OAuthChoice,
  providers: OAuthProviderConfig,
  origin: string,
  flow: OAuthCallback,
  send: typeof fetch = fetch,
): Promise<OAuthIdentity> {
  if (choice === 'yandex' && providers.yandex) {
    return yandexIdentity(providers.yandex, flow, send);
  }
  if (choice !== 'yandex' && providers.vk) {
    return vkIdentity(choice, providers.vk, origin, flow, send);
  }
  throw new BffProblem('DEPENDENCY_UNAVAILABLE');
}
