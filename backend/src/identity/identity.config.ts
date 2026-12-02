import { randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { BffProblem } from '../http/bff-problem.js';
import { emailInput } from './identity-input.js';
import { identityActionUrl } from './identity-link.js';
import {
  oauthLaunch,
  publishedRegistrationDocuments,
} from './identity-oauth-launch.js';
import type {
  OAuthLaunch,
  RegistrationDocuments,
} from './identity-oauth-launch.js';
import { mailopostMailer } from './mailopost-mailer.js';
import { mailpitMailer } from './mailpit-mailer.js';

export interface IdentityMail {
  kind: 'verify-email' | 'reset-password';
  email: string;
  token: string;
}

export interface IdentityMailer {
  send(message: IdentityMail): Promise<void>;
}

export interface IdentityOptions {
  databaseUrl?: string;
  browserOrigin?: string;
  proxySecret?: string;
  secureCookies?: boolean;
  termsVersion?: string;
  registrationDocuments?: RegistrationDocuments;
  mailer?: IdentityMailer;
  rateLimit?: { source: number; email: number };
  oauth?: OAuthLaunch;
  oauthFetch?: typeof fetch;
}

export const IDENTITY_SETTINGS = Symbol('identity settings');

function fileMailer(directory: string, browserOrigin: string): IdentityMailer {
  return {
    async send(message) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const status = await lstat(directory);
      if (!status.isDirectory() || (status.mode & 0o077) !== 0) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }

      const url = identityActionUrl(browserOrigin, message);
      const filename = join(directory, `${Date.now()}-${randomUUID()}.json`);
      await writeFile(filename, JSON.stringify({ ...message, url }) + '\n', {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600,
      });
    },
  };
}

function localMailer(browserOrigin: string) {
  const outbox = process.env.TROPIO_AUTH_OUTBOX_DIR;
  if (outbox) {
    return fileMailer(outbox, browserOrigin);
  }

  const port = process.env.TROPIO_MAILPIT_PORT;
  return port ? mailpitMailer(port, browserOrigin) : undefined;
}

function productionMailer(origin: URL): IdentityMailer | undefined {
  const apiToken = process.env.TROPIO_MAILOPOST_API_TOKEN?.trim();
  const fromEmail = process.env.TROPIO_MAILOPOST_FROM_EMAIL?.trim();
  if (!apiToken && !fromEmail) {
    return undefined;
  }
  if (!apiToken || !fromEmail || origin.protocol !== 'https:') {
    throw new Error('Mailo Post requires an API token, sender and HTTPS browser origin');
  }
  return mailopostMailer(apiToken, emailInput({ email: fromEmail }), origin.origin);
}

export function identitySettings(options: IdentityOptions) {
  const production = process.env.NODE_ENV === 'production';
  const origin = new URL(options.browserOrigin ?? process.env.TROPIO_BROWSER_ORIGIN ?? 'http://127.0.0.1:3000');
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password) {
    throw new Error('Invalid Identity browser origin configuration');
  }
  const configuredTermsVersion = options.termsVersion?.trim() || process.env.TROPIO_TERMS_VERSION?.trim() || undefined;
  const oauth = options.oauth ?? oauthLaunch(process.env, origin.origin, configuredTermsVersion);
  const registrationDocuments = oauth ?? options.registrationDocuments
    ?? publishedRegistrationDocuments(process.env, origin.origin, configuredTermsVersion);

  return {
    browserOrigin: origin.origin,
    proxySecret: options.proxySecret || process.env.TROPIO_BFF_PROXY_SECRET || undefined,
    databaseUrl: options.databaseUrl ?? process.env.TROPIO_IDENTITY_DATABASE_URL,
    secureCookies: production || options.secureCookies === true,
    mailer: options.mailer ?? (production ? productionMailer(origin) : localMailer(origin.origin)),
    termsVersion: registrationDocuments?.termsVersion ?? configuredTermsVersion ?? (production ? undefined : 'local-development'),
    registrationDocuments,
    registrationDocumentsRequired: production && origin.protocol === 'https:',
    oauth,
    oauthFetch: options.oauthFetch,
    rateLimit: options.rateLimit ?? { source: 180, email: 8 },
  };
}

export type IdentitySettings = ReturnType<typeof identitySettings>;
