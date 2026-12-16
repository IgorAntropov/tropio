import {
  describe,
  expect,
  it,
} from 'vitest';
import {
  oauthLaunch,
  oauthReturnPath,
  publishedRegistrationDocuments,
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

describe('Public registration documents', () => {
  const registration = {
    TROPIO_REGISTRATION_TERMS_URL: 'https://tru-la-la.ru/landing/conditions-public-beta-v1.txt',
    TROPIO_REGISTRATION_PRIVACY_URL: 'https://app.tru-la-la.ru/landing/privacy-policy-v1.txt',
  };

  it('uses the public email settings independently of OAuth', () => {
    expect(oauthLaunch(registration, origin, 'public-beta-v1')).toBeUndefined();
    expect(publishedRegistrationDocuments(registration, origin, 'public-beta-v1')).toEqual({
      termsVersion: 'public-beta-v1',
      termsUrl: registration.TROPIO_REGISTRATION_TERMS_URL,
      privacyUrl: registration.TROPIO_REGISTRATION_PRIVACY_URL,
    });
  });

  it('keeps unpublished, incomplete, and unsafe documents unavailable', () => {
    expect(publishedRegistrationDocuments(registration, origin, 'preview-v1')).toBeUndefined();
    expect(publishedRegistrationDocuments(registration, origin)).toBeUndefined();
    for (const privacy of ['', 'https://unrelated.invalid/privacy', registration.TROPIO_REGISTRATION_TERMS_URL]) {
      expect(publishedRegistrationDocuments({
        ...registration,
        TROPIO_REGISTRATION_PRIVACY_URL: privacy,
      }, origin, 'public-beta-v1')).toBeUndefined();
    }
  });
});

describe('OAuth return path', () => {
  it('retains the exact place report, photo report and private status destinations', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const photo = '00000000-0000-4000-8000-000000000002';
    for (const path of [`/pois/${id}#report-place`, `/pois/${id}#report-photo-${photo}`, `/poi-reports/${id}`]) {
      expect(oauthReturnPath(path)).toBe(path);
      expect(oauthReturnPath(`//other.test${path}`)).toBe('/feed');
      expect(oauthReturnPath(path + '/extra')).toBe('/feed');
    }
    expect(oauthReturnPath(`/pois/${id}#report-photo-not-a-uuid`)).toBe('/feed');
  });

  it('retains the exact subscription action in the public place or author profile', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    for (const resource of ['pois', 'organizers']) {
      const path = `/${resource}/${id}`;
      expect(oauthReturnPath(`${path}#poi-author-subscription`)).toBe(`${path}#poi-author-subscription`);
      expect(oauthReturnPath(`//other.test${path}#poi-author-subscription`)).toBe('/feed');
      expect(oauthReturnPath(`${path}?next=//other.test#poi-author-subscription`)).toBe('/feed');
    }
  });

  it('retains the invitation and notification pair through OAuth sign-in', () => {
    const invitation = '/trip-friend-invitations/00000000-0000-4000-8000-000000000001';
    const notification = '00000000-0000-4000-8000-000000000002';
    expect(oauthReturnPath(invitation)).toBe(invitation);
    expect(oauthReturnPath(`${invitation}?notificationId=${notification}`)).toBe(`${invitation}?notificationId=${notification}`);
    expect(oauthReturnPath(`${invitation}?notificationId=${notification}&notificationId=${notification}`)).toBe('/feed');
    expect(oauthReturnPath(`${invitation}?next=//bad.invalid`)).toBe('/feed');
  });

  it('retains a workspace path and rejects external and non-workspace destinations', () => {
    expect(oauthReturnPath('/profile/friends?filter=new#recent')).toBe('/profile/friends?filter=new#recent');
    const organizer = '/organizers/00000000-0000-4000-8000-000000000001';
    expect(oauthReturnPath(organizer)).toBe(organizer);
    expect(oauthReturnPath(organizer + '/extra')).toBe('/feed');
    expect(oauthReturnPath(organizer + '?next=/login')).toBe('/feed');
    for (const value of ['//bad.invalid', '/\\bad.invalid', 'https://bad.invalid', '/api/v1/auth/logout', '/trips/../../admin', ['/', '/feed']]) {
      expect(oauthReturnPath(value)).toBe('/feed');
    }
  });
});
