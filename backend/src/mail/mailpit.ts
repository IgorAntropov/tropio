import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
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
