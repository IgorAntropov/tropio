import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import process from 'node:process';
import { URL } from 'node:url';
import {
  brandLogoContentId,
  brandLogoFile,
} from './brand-mail.js';

interface MailpitMessage {
  email: string;
  subject: string;
  text: string;
  html: string;
}

export type NotificationEmailDeliveryOutcome = 'accepted' | 'retry' | 'failed' | 'unknown';

export function mailpitDeliveryOutcome(result: unknown): NotificationEmailDeliveryOutcome {
  if (typeof result === 'number') {
    if (result >= 200 && result < 300) {
      return 'accepted';
    }
    if (result === 429 || result === 503) {
      return 'retry';
    }
    if (result >= 400 && result < 500 && result !== 408) {
      return 'failed';
    }
  }
  if (result instanceof Error && 'code' in result && result.code === 'ECONNREFUSED') {
    return 'retry';
  }
  return 'unknown';
}

export function localMailpitSender(browserOrigin?: string) {
  const port = process.env.TROPIO_MAILPIT_PORT;
  if (process.env.NODE_ENV === 'production' || process.env.TROPIO_AUTH_OUTBOX_DIR || !port) {
    return;
  }
  const origin = new URL(browserOrigin ?? process.env.TROPIO_BROWSER_ORIGIN ?? 'http://127.0.0.1:3000').origin;
  const deliver = mailpitTransport(port);
  return async (email: string, render: (origin: string) => Omit<MailpitMessage, 'email'>) => {
    const mail = render(origin);
    try {
      return mailpitDeliveryOutcome(await deliver({ email, ...mail }));
    }
    catch (error) {
      return mailpitDeliveryOutcome(error);
    }
  };
}

export function mailpitTransport(port: string) {
  if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('Invalid Mailpit port');
  }

  const endpoint = new URL(`http://127.0.0.1:${port}/api/v1/send`);
  return async ({ email, subject, text, html }: MailpitMessage) => {
    const logo = await readFile(brandLogoFile, 'base64');
    const body = JSON.stringify({
      From: { Name: 'Тру-ла-ла', Email: 'no-reply@trulala.test' },
      To: [{ Email: email }],
      Subject: subject,
      Text: text,
      HTML: html,
      Attachments: [{
        Content: logo,
        ContentID: brandLogoContentId,
        ContentType: 'image/png',
        Filename: 'trulala.png',
      }],
    });
    return new Promise<number>((resolve, reject) => {
      const delivery = request(endpoint, {
        agent: false,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(3000),
      }, (response) => {
        response.once('error', reject);
        response.once('end', () => resolve(response.statusCode ?? 0));
        response.resume();
      });
      delivery.once('error', reject);
      delivery.end(body);
    });
  };
}
