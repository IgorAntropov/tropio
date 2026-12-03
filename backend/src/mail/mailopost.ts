import { openAsBlob } from 'node:fs';
import process from 'node:process';
import { emailInput } from '../identity/identity-input.js';
import { brandLogoFile } from './brand-mail.js';

const endpoint = 'https://api.mailopost.ru/v1/email/messages';
export const mailoPostLogoFilename = 'trulala.png';

type Message = { email: string; subject: string; text: string; html: string };
export type MailoPostTransport = (message: Message) => Promise<Response>;

export function configuredMailoPostTransport(origin: URL): MailoPostTransport | undefined {
  const apiToken = process.env.TROPIO_MAILOPOST_API_TOKEN?.trim();
  const sender = process.env.TROPIO_MAILOPOST_FROM_EMAIL?.trim();
  if (!apiToken && !sender) {
    return undefined;
  }
  if (!apiToken || !sender || origin.protocol !== 'https:') {
    throw new Error('Mailo Post requires an API token, sender and HTTPS browser origin');
  }
  const fromEmail = emailInput({ email: sender });
  return async ({ email, subject, text, html }) => {
    const body = new FormData();
    body.set('from_email', fromEmail);
    body.set('from_name', 'Тру-ла-ла');
    body.set('to', email);
    body.set('subject', subject);
    body.set('text', text);
    body.set('html', html);
    body.set('payment', 'subscriber');
    body.set('inline_attachments[]', await openAsBlob(brandLogoFile, { type: 'image/png' }), mailoPostLogoFilename);

    return fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiToken}` },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
  };
}

export function mailoPostAccepted(status: unknown) {
  return status === 'queued' || status === 'sent' || status === 'delivered';
}
