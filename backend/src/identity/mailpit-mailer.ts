import { mailpitTransport } from '../mail/mailpit.js';
import { renderIdentityMail } from './identity-mail.js';
import type { IdentityMailer } from './identity.config.js';

export function mailpitMailer(port: string, browserOrigin: string): IdentityMailer {
  const deliver = mailpitTransport(port);
  return {
    async send(message) {
      const status = await deliver({ email: message.email, ...renderIdentityMail(message, browserOrigin) });
      if (status < 200 || status >= 300) {
        throw new Error(`Mailpit rejected the message (${status})`);
      }
    },
  };
}
