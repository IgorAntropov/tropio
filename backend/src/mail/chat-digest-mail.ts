import {
  renderBrandMail,
  workspaceMailLink,
} from './brand-mail.js';
import { localMailpitSender } from './mailpit.js';
import type { NotificationEmailDeliveryOutcome } from './mailpit.js';

export type ChatEmailSender = (message: { id: string; email: string; unreadCount: number }) => Promise<NotificationEmailDeliveryOutcome>;

export function renderChatDigestMail(unreadCount: number, origin: string) {
  const heading = 'Непрочитанные сообщения';
  const count = `Непрочитанных сообщений: ${unreadCount}.`;
  return renderBrandMail({
    subject: heading,
    preheader: count,
    heading,
    instructions: count,
    action: 'Открыть беседы',
    url: workspaceMailLink(origin, '/chats'),
    footer: { label: 'Настроить письма', url: workspaceMailLink(origin, '/notifications#chat-email') },
  });
}

export function configuredChatEmailSender(browserOrigin?: string): ChatEmailSender | undefined {
  const deliver = localMailpitSender(browserOrigin);
  return deliver && (({ email, unreadCount }) => deliver(email, origin => renderChatDigestMail(unreadCount, origin)));
}
