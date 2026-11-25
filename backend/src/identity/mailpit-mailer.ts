import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { URL } from 'node:url';
import {
  identityLogoContentId,
  renderIdentityMail,
} from './identity-mail.js';
import type { IdentityMailer } from './identity.config.js';

const logoFile = new URL('../../../frontend/public/trulala-192.png', import.meta.url);

export function mailpitMailer(port: string, browserOrigin: string): IdentityMailer {
  if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('Invalid Mailpit port');
  }

  const endpoint = new URL(`http://127.0.0.1:${port}/api/v1/send`);
  return {
    async send(message) {
      const { subject, text, html } = renderIdentityMail(message, browserOrigin);
      const logo = await readFile(logoFile, 'base64');
      const body = JSON.stringify({
        From: { Name: 'Тру-ла-ла', Email: 'no-reply@trulala.test' },
        To: [{ Email: message.email }],
        Subject: subject,
        Text: text,
        HTML: html,
        Attachments: [{
          Content: logo,
          ContentID: identityLogoContentId,
          ContentType: 'image/png',
          Filename: 'trulala.png',
        }],
      });
      await new Promise<void>((resolve, reject) => {
        const delivery = request(endpoint, {
          agent: false,
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(3000),
        }, (response) => {
          response.once('error', reject);
          response.once('end', () => {
            const status = response.statusCode ?? 0;
            if (status >= 200 && status < 300) {
              resolve();
            }
            else {
              reject(new Error(`Mailpit rejected the message (${status})`));
            }
          });
          response.resume();
        });
        delivery.once('error', reject);
        delivery.end(body);
      });
    },
  };
}
