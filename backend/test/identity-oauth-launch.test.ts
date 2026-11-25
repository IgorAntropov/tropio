import {
  describe,
  expect,
  it,
} from 'vitest';
import {
  oauthLaunch,
  oauthReturnPath,
} from '../src/identity/identity-oauth-launch.js';

const origin = 'https://app.tru-la-la.ru';
const config = {
  TROPIO_OAUTH_ENABLED_PROVIDERS: 'yandex,mail,vk',
  TROPIO_OAUTH_YANDEX_CLIENT_ID: 'yandex-client',
  TROPIO_OAUTH_YANDEX_CLIENT_SECRET: 'private-key',
  TROPIO_OAUTH_VK_CLIENT_ID: '123456',
  TROPIO_OAUTH_TERMS_URL: 'https://tru-la-la.ru/terms',
  TROPIO_OAUTH_PRIVACY_URL: 'https://tru-la-la.ru/privacy',
};

describe('OAuth launch settings', () => {
  it('keeps OAuth disabled by default even if a provider key exists', () => {
    expect(oauthLaunch({ TROPIO_OAUTH_VK_CLIENT_ID: '123456' }, origin, 'public-v1')).toBeUndefined();
  });

  it('uses one VK application for both icons and requires the public terms version', () => {
    expect(oauthLaunch(config, origin, 'public-v1')).toMatchObject({
      choices: ['yandex', 'mail', 'vk'],
      providers: { vk: { clientId: '123456' } },
      termsVersion: 'public-v1',
      privacyUrl: 'https://tru-la-la.ru/privacy',
    });
    expect(() => oauthLaunch(config, origin, undefined)).toThrow();
    expect(() => oauthLaunch({ ...config, TROPIO_OAUTH_TERMS_URL: 'https://tru-la-la.ru/landing/conditions-preview-v1.txt' }, origin, 'preview-v1')).toThrow();
  });

  it('rejects unrelated policy sites and incomplete credentials', () => {
    expect(() => oauthLaunch({ ...config, TROPIO_OAUTH_PRIVACY_URL: 'https://other.invalid/privacy' }, origin, 'public-v1')).toThrow();
    expect(() => oauthLaunch({ ...config, TROPIO_OAUTH_YANDEX_CLIENT_SECRET: '' }, origin, 'public-v1')).toThrow();
  });
});

describe('OAuth return path', () => {
  it('retains a workspace path and rejects external and non-workspace destinations', () => {
    expect(oauthReturnPath('/profile/friends?filter=new#recent')).toBe('/profile/friends?filter=new#recent');
    for (const value of ['//bad.invalid', '/\\bad.invalid', 'https://bad.invalid', '/api/v1/auth/logout', '/trips/../../admin', ['/', '/feed']]) {
      expect(oauthReturnPath(value)).toBe('/feed');
    }
  });
});
