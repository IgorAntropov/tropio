import type {
  OAuthChoice,
  OAuthProviderConfig,
} from './identity-oauth-providers.js';

export interface RegistrationDocuments {
  termsVersion: string;
  termsUrl: string;
  privacyUrl: string;
}

export interface OAuthLaunch extends RegistrationDocuments {
  choices: OAuthChoice[];
  providers: OAuthProviderConfig;
}

export function isOAuthChoice(value: string): value is OAuthChoice {
  return value === 'yandex' || value === 'mail' || value === 'vk';
}

function documentUrl(value: string, origin: URL): URL | undefined {
  if (!URL.canParse(value)) {
    return;
  }
  const url = new URL(value);
  if (url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.search && !url.hash
    && (url.hostname === origin.hostname || `app.${url.hostname}` === origin.hostname)) {
    return url;
  }
}

export function publishedRegistrationDocuments(
  env: Record<string, string | undefined>,
  browserOrigin: string,
  termsVersion?: string,
): RegistrationDocuments | undefined {
  const terms = env.TROPIO_REGISTRATION_TERMS_URL?.trim() || env.TROPIO_OAUTH_TERMS_URL?.trim();
  const privacy = env.TROPIO_REGISTRATION_PRIVACY_URL?.trim() || env.TROPIO_OAUTH_PRIVACY_URL?.trim();
  if (!terms || !privacy || !termsVersion || termsVersion.length > 128 || termsVersion === 'preview-v1') {
    return;
  }

  const origin = new URL(browserOrigin);
  const termsUrl = documentUrl(terms, origin);
  const privacyUrl = documentUrl(privacy, origin);
  if (termsUrl && privacyUrl && termsUrl.href !== privacyUrl.href && !termsUrl.pathname.endsWith('/conditions-preview-v1.txt')) {
    return { termsVersion, termsUrl: termsUrl.href, privacyUrl: privacyUrl.href };
  }
}

export function registrationDocumentsView({ termsVersion, termsUrl, privacyUrl }: RegistrationDocuments) {
  return { terms_version: termsVersion, terms_url: termsUrl, privacy_url: privacyUrl };
}

export function oauthLaunch(env: Record<string, string | undefined>, browserOrigin: string, termsVersion?: string): OAuthLaunch | undefined {
  const enabled = env.TROPIO_OAUTH_ENABLED_PROVIDERS?.trim();
  if (!enabled) {
    return;
  }

  const choices = [...new Set(enabled.split(',').map(value => value.trim()))];
  if (!choices.every(isOAuthChoice)) {
    throw new Error('OAuth requires known providers');
  }

  const origin = new URL(browserOrigin);
  if (origin.protocol !== 'https:') {
    throw new Error('OAuth requires an HTTPS browser origin');
  }

  const documents = publishedRegistrationDocuments(env, browserOrigin, termsVersion);
  if (!documents) {
    throw new Error('OAuth requires public registration documents');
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

  return { ...documents, choices, providers };
}

const localOrigin = 'https://tropio.invalid';
const workspacePage = /^\/(?:feed|chats|map|profile|trips|catalog|invite|notifications)(?:\/|$)/;
const uuid = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
const friendInvitationPage = new RegExp(`^/trip-friend-invitations/${uuid}(?:\\?notificationId=${uuid})?$`, 'u');
const organizerPage = new RegExp(`^/organizers/${uuid}$`, 'u');
const placeSubscriptionPage = new RegExp(`^/(?:pois|organizers)/${uuid}#poi-author-subscription$`, 'u');
const placeReportPage = new RegExp(`^/(?:pois/${uuid}#report-(?:place|photo-${uuid})|poi-reports/${uuid})$`, 'u');

export function oauthReturnPath(value: unknown): string {
  if (typeof value === 'string' && value.length <= 2048 && value.startsWith('/')
    && !value.startsWith('//') && !/[\\\s]/.test(value)) {
    if (friendInvitationPage.test(value) || organizerPage.test(value) || placeSubscriptionPage.test(value) || placeReportPage.test(value)) {
      return value;
    }
    const url = new URL(value, localOrigin);
    if (url.origin === localOrigin && workspacePage.test(url.pathname)) {
      return url.pathname + url.search + url.hash;
    }
  }
  return '/feed';
}
