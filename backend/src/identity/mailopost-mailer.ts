import {
  mailoPostAccepted,
  mailoPostLogoFilename,
} from '../mail/mailopost.js';
import type { MailoPostTransport } from '../mail/mailopost.js';
import { renderIdentityMail } from './identity-mail.js';
import type { IdentityMailer } from './identity.config.js';

export function mailopostMailer(deliver: MailoPostTransport, browserOrigin: string): IdentityMailer {
  return {
    async send(message) {
      const body = renderIdentityMail(message, browserOrigin, mailoPostLogoFilename);
      const response = await deliver({ email: message.email, ...body });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Mailo Post rejected the message (${response.status})`);
      }
      const delivery = await response.json() as { status?: unknown } | null;
      if (!mailoPostAccepted(delivery?.status)) {
        throw new Error('Mailo Post did not queue the message');
      }
    },
  };
}
