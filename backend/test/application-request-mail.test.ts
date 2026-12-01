import { URL } from 'node:url';
import {
  describe,
  expect,
  it,
} from 'vitest';
import {
  applicationEmailDeliveryOutcome,
  renderApplicationRequestMail,
} from '../src/mail/application-request-mail.js';

const origin = 'http://127.0.0.1:3000';
const tripId = '20e29eee-30a0-4bfc-8fe1-54ceca0afccb';

describe('application request email', () => {
  it('uses the same protected application and settings links in HTML and text', () => {
    const mail = renderApplicationRequestMail(tripId, origin);
    const links = Array.from(mail.text.matchAll(/^https?:\/\/\S+$/gmu), match => new URL(match[0]));

    expect(mail.subject).toBe('Новая заявка на участие');
    expect(mail.text).toContain('Кто-то хочет присоединиться к твоему путешествию. Посмотри заявку в Тру-ла-ла.');
    expect(mail.html).toContain('cid:logo@trulala.test');
    expect(mail.html).toContain('Открыть заявки');
    expect(mail.html).toContain('Настроить письма');
    expect(links.map(link => [link.origin, link.pathname, link.searchParams.get('returnTo')])).toEqual([
      [origin, '/login', `/trips/${tripId}#requests`],
      [origin, '/login', '/notifications#email'],
    ]);
    for (const link of links) {
      expect(mail.html).toContain(`href="${link.href}"`);
    }
  });

  it('distinguishes confirmed temporary failures from uncertain Mailpit outcomes', () => {
    const refused = Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });
    const disconnected = Object.assign(new Error('connection reset'), { code: 'ECONNRESET' });

    expect([200, 400, 408, 429, 500, 503, refused, disconnected].map(applicationEmailDeliveryOutcome)).toEqual([
      'accepted', 'failed', 'unknown', 'retry', 'unknown', 'retry', 'retry', 'unknown',
    ]);
  });
});
