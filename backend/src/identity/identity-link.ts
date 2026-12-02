import {
  URL,
  URLSearchParams,
} from 'node:url';
import type { IdentityMail } from './identity.config.js';

export const registrationLifetimeSeconds = 60 * 60;
export const registrationResendCooldownSeconds = 60;
export const passwordResetLifetimeSeconds = 30 * 60;

export function identityActionUrl(browserOrigin: string, { kind, token }: IdentityMail) {
  const url = new URL(`/${kind}`, browserOrigin);
  url.hash = new URLSearchParams({ token }).toString();
  return url.href;
}
