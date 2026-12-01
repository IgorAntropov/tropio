import type {
  OAuthChoice,
  OAuthProviderConfig,
} from './identity-oauth-providers.js';

export interface OAuthLaunch {
  choices: OAuthChoice[];
  providers: OAuthProviderConfig;
  termsVersion: string;
  termsUrl: string;
  privacyUrl: string;
}

export function isOAuthChoice(value: string): value is OAuthChoice {
  return value === 'yandex' || value === 'mail' || value === 'vk';
}

function documentUrl(value: string | undefined, origin: URL): string {
  const url = new URL(value ?? '');
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash
    || (url.hostname !== origin.hostname && `app.${url.hostname}` !== origin.hostname)) {
    throw new Error('OAuth documents must use HTTPS on the application or landing domain');
  }
  return url.href;
}

export function oauthLaunch(env: Record<string, string | undefined>, browserOrigin: string, termsVersion?: string): OAuthLaunch | undefined {
  const enabled = env.TROPIO_OAUTH_ENABLED_PROVIDERS?.trim();
  if (!enabled) {
    return;
  }

  const choices = [...new Set(enabled.split(',').map(value => value.trim()))];
  if (!choices.every(isOAuthChoice) || !termsVersion || termsVersion === 'preview-v1') {
    throw new Error('OAuth requires known providers and a public terms version');
  }

  const origin = new URL(browserOrigin);
  if (origin.protocol !== 'https:') {
    throw new Error('OAuth requires an HTTPS browser origin');
  }

  const providers: OAuthProviderConfig = {};
  if (choices.includes('yandex')) {
    const clientId = env.TROPIO_OAUTH_YANDEX_CLIENT_ID?.trim();
    const clientSecret = env.TROPIO_OAUTH_YANDEX_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      throw new Error('Yandex ID OAuth credentials are incomplete');
    }
    providers.yandex = { clientId, clientSecret };
  }
  if (choices.includes('mail') || choices.includes('vk')) {
    const clientId = env.TROPIO_OAUTH_VK_CLIENT_ID?.trim();
    if (!clientId || !/^[0-9]+$/.test(clientId)) {
      throw new Error('VK ID OAuth requires a numeric application ID');
    }
    providers.vk = { clientId };
  }

  const termsUrl = documentUrl(env.TROPIO_OAUTH_TERMS_URL, origin);
  const privacyUrl = documentUrl(env.TROPIO_OAUTH_PRIVACY_URL, origin);
  if (termsUrl === privacyUrl || new URL(termsUrl).pathname.endsWith('/conditions-preview-v1.txt')) {
    throw new Error('OAuth requires separate public terms and privacy documents');
  }
  return {
    choices,
    providers,
    termsVersion,
    termsUrl,
    privacyUrl,
  };
}

const localOrigin = 'https://tropio.invalid';
const workspacePage = /^\/(?:feed|chats|map|profile|trips|catalog|invite|notifications)(?:\/|$)/;
const uuid = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
const friendInvitationPage = new RegExp(`^/trip-friend-invitations/${uuid}(?:\\?notificationId=${uuid})?$`, 'u');
const organizerPage = new RegExp(`^/organizers/${uuid}$`, 'u');

export function oauthReturnPath(value: unknown): string {
  if (typeof value === 'string' && value.length <= 2048 && value.startsWith('/')
    && !value.startsWith('//') && !/[\\\s]/.test(value)) {
    if (friendInvitationPage.test(value) || organizerPage.test(value)) {
      return value;
    }
    const url = new URL(value, localOrigin);
    if (url.origin === localOrigin && workspacePage.test(url.pathname)) {
      return url.pathname + url.search + url.hash;
    }
  }
  return '/feed';
}
