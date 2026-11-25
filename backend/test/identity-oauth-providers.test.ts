import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  oauthAuthorizationUrl,
  oauthExchangeIdentity,
} from '../src/identity/identity-oauth-providers.js';

const origin = 'https://app.example.test';
const providers = {
  yandex: { clientId: 'yandex-client', clientSecret: 'yandex-secret' },
  vk: { clientId: '12345' },
};
const flow = {
  verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
  state: 'server-state',
  code: 'provider-code',
  deviceId: 'provider-device',
};
const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

describe('Identity OAuth providers', () => {
  it('builds a Yandex ID authorization request with the basic profile scope and PKCE', () => {
    const request = oauthAuthorizationUrl('yandex', providers, origin, flow);

    expect(request.origin + request.pathname).toBe('https://oauth.yandex.ru/authorize');
    expect(Object.fromEntries(request.searchParams)).toEqual({
      client_id: providers.yandex.clientId,
      response_type: 'code',
      redirect_uri: `${origin}/api/v1/auth/oauth/yandex/callback`,
      state: flow.state,
      scope: 'login:info',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
  });

  it.each([
    ['mail', 'mail_ru', 'login'],
    ['vk', 'vkid', null],
  ] as const)('builds a VK ID authorization request for %s with its provider hint', (choice, provider, prompt) => {
    const request = oauthAuthorizationUrl(choice, providers, origin, flow);

    expect(request.origin + request.pathname).toBe('https://id.vk.ru/authorize');
    expect(Object.fromEntries(request.searchParams)).toEqual({
      client_id: providers.vk.clientId,
      response_type: 'code',
      redirect_uri: `${origin}/api/v1/auth/oauth/${choice}/callback`,
      state: flow.state,
      provider,
      code_challenge: challenge,
      code_challenge_method: 's256',
      ...(prompt ? { prompt } : {}),
    });
  });

  it('exchanges a Yandex authorization code for a stable identity and a normalized display name', async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: 'yandex-token' }))
      .mockResolvedValueOnce(Response.json({
        client_id: providers.yandex.clientId,
        id: '1000034426',
        display_name: '  Аня \u0000\u202e  Иванова ',
        default_email: 'private@example.test',
      }));

    await expect(oauthExchangeIdentity('yandex', providers, origin, flow, send)).resolves.toEqual({
      issuer: 'yandex',
      subject: '1000034426',
      displayName: 'Аня Иванова',
    });
    expect(send).toHaveBeenNthCalledWith(1, 'https://oauth.yandex.ru/token', expect.objectContaining({
      method: 'POST',
      redirect: 'error',
      signal: expect.any(AbortSignal),
    }));
    expect(Object.fromEntries(send.mock.calls[0]?.[1]?.body as URLSearchParams)).toEqual({
      grant_type: 'authorization_code',
      code: flow.code,
      client_id: providers.yandex.clientId,
      client_secret: providers.yandex.clientSecret,
      code_verifier: flow.verifier,
    });
    expect(send).toHaveBeenNthCalledWith(2, 'https://login.yandex.ru/info?format=json', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'OAuth yandex-token' }),
      redirect: 'error',
      signal: expect.any(AbortSignal),
    }));
  });

  it.each(['mail', 'vk'] as const)('exchanges %s codes for identities in the same VK ID namespace', async (choice) => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: 'vk-token', user_id: 721, state: flow.state }))
      .mockResolvedValueOnce(Response.json({
        user: {
          user_id: '721',
          first_name: ' Ева ',
          last_name: 'Частная',
          email: 'private@example.test',
        },
      }));

    await expect(oauthExchangeIdentity(choice, providers, origin, flow, send)).resolves.toEqual({
      issuer: 'vk',
      subject: '721',
      displayName: 'Ева',
    });
    const exchange = new URL(String(send.mock.calls[0]?.[0]));
    expect(exchange.origin + exchange.pathname).toBe('https://id.vk.ru/oauth2/auth');
    expect(Object.fromEntries(exchange.searchParams)).toEqual({
      grant_type: 'authorization_code',
      client_id: providers.vk.clientId,
      redirect_uri: `${origin}/api/v1/auth/oauth/${choice}/callback`,
      code_verifier: flow.verifier,
      device_id: flow.deviceId,
      state: flow.state,
    });
    expect(send.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      redirect: 'error',
      signal: expect.any(AbortSignal),
      body: new URLSearchParams({ code: flow.code }),
    });
    expect(send).toHaveBeenNthCalledWith(2, 'https://id.vk.ru/oauth2/user_info?client_id=12345', expect.objectContaining({
      method: 'POST',
      redirect: 'error',
      signal: expect.any(AbortSignal),
      body: new URLSearchParams({ access_token: 'vk-token' }),
    }));
  });

  it('requires a VK device identifier before contacting the provider', async () => {
    const send = vi.fn<typeof fetch>();

    await expect(oauthExchangeIdentity('vk', providers, origin, { ...flow, deviceId: undefined }, send))
      .rejects.toMatchObject({ code: 'INVALID_AUTH_TOKEN' });
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects an unexpected VK token state before fetching the profile', async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValue(Response.json({ access_token: 'vk-token', user_id: 721, state: 'unexpected' }));

    await expect(oauthExchangeIdentity('vk', providers, origin, flow, send))
      .rejects.toMatchObject({ code: 'INVALID_AUTH_TOKEN' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('rejects a VK profile for a different subject than the token exchange', async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: 'vk-token', user_id: 721, state: flow.state }))
      .mockResolvedValueOnce(Response.json({ user: { user_id: '722', first_name: 'Ева' } }));

    await expect(oauthExchangeIdentity('mail', providers, origin, flow, send))
      .rejects.toMatchObject({ code: 'INVALID_AUTH_TOKEN' });
  });

  it('rejects a Yandex token issued to a different client', async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: 'yandex-token' }))
      .mockResolvedValueOnce(Response.json({ client_id: 'another-client', id: '1000034426' }));

    await expect(oauthExchangeIdentity('yandex', providers, origin, flow, send))
      .rejects.toMatchObject({ code: 'INVALID_AUTH_TOKEN' });
  });

  it.each(['0', '01', '12 3', [], 9_007_199_254_740_992])('rejects invalid provider subject %j', async (id) => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: 'yandex-token' }))
      .mockResolvedValueOnce(Response.json({ client_id: providers.yandex.clientId, id }));

    await expect(oauthExchangeIdentity('yandex', providers, origin, flow, send))
      .rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  });

  it.each([
    ['', 'Путешественник'],
    ['😀'.repeat(81), '😀'.repeat(80)],
  ])('returns a display name that fits the profile constraints', async (displayName, expectedName) => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: 'yandex-token' }))
      .mockResolvedValueOnce(Response.json({ client_id: providers.yandex.clientId, id: '1000034426', display_name: displayName }));

    await expect(oauthExchangeIdentity('yandex', providers, origin, flow, send))
      .resolves.toMatchObject({ displayName: expectedName });
  });

  it('maps failures without exposing response details or raw exceptions', async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('private-response', { status: 400 }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://unexpected.example.test' } }))
      .mockResolvedValueOnce(new Response('private-response'))
      .mockResolvedValueOnce(Response.json({ access_token: 'invalid\r\ntoken' }))
      .mockRejectedValueOnce(new Error('private-error'));

    for (const code of [
      'INVALID_AUTH_TOKEN',
      'DEPENDENCY_UNAVAILABLE',
      'DEPENDENCY_UNAVAILABLE',
      'DEPENDENCY_UNAVAILABLE',
      'DEPENDENCY_UNAVAILABLE',
    ]) {
      await expect(oauthExchangeIdentity('yandex', providers, origin, flow, send))
        .rejects.toMatchObject({ code, message: code });
    }
    expect(send).toHaveBeenCalledTimes(5);
  });
});
