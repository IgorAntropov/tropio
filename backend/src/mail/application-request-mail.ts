import process from 'node:process';
import { URL } from 'node:url';
import { renderBrandMail } from './brand-mail.js';
import { mailpitTransport } from './mailpit.js';

type ApplicationEmailDeliveryOutcome = 'accepted' | 'retry' | 'failed' | 'unknown';

export type ApplicationEmailSender = (message: { email: string; tripId: string }) => Promise<ApplicationEmailDeliveryOutcome>;

function workspaceLink(origin: string, returnTo: string) {
  const url = new URL('/login', origin);
  url.searchParams.set('returnTo', returnTo);
  return url.href;
}

export function renderApplicationRequestMail(tripId: string, origin: string) {
  const heading = 'Новая заявка на участие';
  return renderBrandMail({
    subject: heading,
    preheader: 'Заявка ждёт рассмотрения в Тру-ла-ла.',
    heading,
    instructions: 'Кто-то хочет присоединиться к твоему путешествию. Посмотри заявку в Тру-ла-ла.',
    action: 'Открыть заявки',
    url: workspaceLink(origin, `/trips/${encodeURIComponent(tripId)}#requests`),
    footer: { label: 'Настроить письма', url: workspaceLink(origin, '/notifications#email') },
  });
}

export function applicationEmailDeliveryOutcome(result: unknown): ApplicationEmailDeliveryOutcome {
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

export function configuredApplicationEmailSender(browserOrigin?: string): ApplicationEmailSender | undefined {
  const port = process.env.TROPIO_MAILPIT_PORT;
  if (process.env.NODE_ENV === 'production' || process.env.TROPIO_AUTH_OUTBOX_DIR || !port) {
    return undefined;
  }
  const origin = new URL(browserOrigin ?? process.env.TROPIO_BROWSER_ORIGIN ?? 'http://127.0.0.1:3000').origin;
  const deliver = mailpitTransport(port);
  return async ({ email, tripId }) => {
    const mail = renderApplicationRequestMail(tripId, origin);
    try {
      return applicationEmailDeliveryOutcome(await deliver({ email, ...mail }));
    }
    catch (error) {
      return applicationEmailDeliveryOutcome(error);
    }
  };
}
