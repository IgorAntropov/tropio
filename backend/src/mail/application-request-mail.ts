import {
  renderBrandMail,
  workspaceMailLink,
} from './brand-mail.js';
import { localMailpitSender } from './mailpit.js';
import type { NotificationEmailDeliveryOutcome } from './mailpit.js';

export { mailpitDeliveryOutcome as applicationEmailDeliveryOutcome } from './mailpit.js';

export type ApplicationEmailSender = (message: { email: string; tripId: string }) => Promise<NotificationEmailDeliveryOutcome>;

export function renderApplicationRequestMail(tripId: string, origin: string) {
  const heading = 'Новая заявка на участие';
  return renderBrandMail({
    subject: heading,
    preheader: 'Заявка ждёт рассмотрения в Тру-ла-ла.',
    heading,
    instructions: 'Кто-то хочет присоединиться к твоему путешествию. Посмотри заявку в Тру-ла-ла.',
    action: 'Открыть заявки',
    url: workspaceMailLink(origin, `/trips/${encodeURIComponent(tripId)}#requests`),
    footer: { label: 'Настроить письма', url: workspaceMailLink(origin, '/notifications#email') },
  });
}

export function configuredApplicationEmailSender(browserOrigin?: string): ApplicationEmailSender | undefined {
  const deliver = localMailpitSender(browserOrigin);
  return deliver && (({ email, tripId }) => deliver(email, origin => renderApplicationRequestMail(tripId, origin)));
}
