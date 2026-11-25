import { openAsBlob } from 'node:fs';
import {
  identityLogoFile,
  renderIdentityMail,
} from './identity-mail.js';
import type { IdentityMailer } from './identity.config.js';

const endpoint = 'https://api.mailopost.ru/v1/email/messages';
const logoFilename = 'trulala.png';

export function mailopostMailer(apiToken: string, fromEmail: string, browserOrigin: string): IdentityMailer {
  return {
    async send(message) {
      const { subject, text, html } = renderIdentityMail(message, browserOrigin, logoFilename);
      const body = new FormData();
      body.set('from_email', fromEmail);
      body.set('from_name', 'Тру-ла-ла');
      body.set('to', message.email);
      body.set('subject', subject);
      body.set('text', text);
      body.set('html', html);
      body.set('payment', 'subscriber');
      body.set('inline_attachments[]', await openAsBlob(identityLogoFile, { type: 'image/png' }), logoFilename);

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiToken}` },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Mailo Post rejected the message (${response.status})`);
      }
      const delivery = await response.json() as { status?: unknown } | null;
      if (delivery?.status !== 'queued' && delivery?.status !== 'sent' && delivery?.status !== 'delivered') {
        throw new Error('Mailo Post did not queue the message');
      }
    },
  };
}
