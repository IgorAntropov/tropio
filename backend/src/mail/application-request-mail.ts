import process from 'node:process';
import { URL } from 'node:url';
import {
  renderBrandMail,
  workspaceMailLink,
} from './brand-mail.js';
import {
  configuredMailoPostTransport,
  mailoPostAccepted,
  mailoPostLogoFilename,
} from './mailopost.js';
import { localMailpitSender } from './mailpit.js';
import type { NotificationEmailDeliveryOutcome } from './mailpit.js';

export { mailpitDeliveryOutcome as applicationEmailDeliveryOutcome } from './mailpit.js';

export type ApplicationEmailSender = (message: { email: string; tripId: string }) => Promise<NotificationEmailDeliveryOutcome>;

export function renderApplicationRequestMail(tripId: string, origin: string, logoContentId?: string) {
  const heading = 'Новая заявка на участие';
  return renderBrandMail({
    subject: heading,
    preheader: 'Заявка ждёт рассмотрения в Тру-ла-ла.',
    heading,
    instructions: 'Кто-то хочет присоединиться к твоему путешествию. Посмотри заявку в Тру-ла-ла.',
    action: 'Открыть заявки',
    url: workspaceMailLink(origin, `/trips/${encodeURIComponent(tripId)}#requests`),
    footer: { label: 'Настроить письма', url: workspaceMailLink(origin, '/notifications#email') },
  }, logoContentId);
}

async function mailoPostOutcome(response: Response): Promise<NotificationEmailDeliveryOutcome> {
  if (response.ok) {
    const delivery = await response.json() as { status?: unknown } | null;
    const status = delivery?.status;
    if (mailoPostAccepted(status)) {
      return 'accepted';
    }
    return status === 'skipped' || status === 'soft_bounced' || status === 'hard_bounced' ? 'failed' : 'unknown';
  }
  await response.body?.cancel();
  if (response.status === 429) {
    return 'retry';
  }
  return response.status >= 400 && response.status < 500 && response.status !== 408 ? 'failed' : 'unknown';
}

export function configuredApplicationEmailSender(browserOrigin?: string): ApplicationEmailSender | undefined {
  if (process.env.NODE_ENV !== 'production') {
    const deliver = localMailpitSender(browserOrigin);
    return deliver && (({ email, tripId }) => deliver(email, origin => renderApplicationRequestMail(tripId, origin)));
  }
  const origin = new URL(browserOrigin ?? process.env.TROPIO_BROWSER_ORIGIN ?? 'http://127.0.0.1:3000');
  const deliver = configuredMailoPostTransport(origin);
  return deliver && (async ({ email, tripId }) => {
    try {
      const mail = renderApplicationRequestMail(tripId, origin.origin, mailoPostLogoFilename);
      return await mailoPostOutcome(await deliver({ email, ...mail }));
    }
    catch {
      return 'unknown';
    }
  });
}
