import { URL } from 'node:url';
import {
  expect,
  it,
} from 'vitest';
import { renderChatDigestMail } from '../src/mail/chat-digest-mail.js';

it('renders the unread count and authenticated conversations link in both mail formats', () => {
  const mail = renderChatDigestMail(12, 'https://trulala.test');
  expect(mail.subject).toBe('Непрочитанные сообщения');
  expect(mail.text).toContain('Непрочитанных сообщений: 12.');
  expect(mail.html).toContain('Непрочитанных сообщений: 12.');
  const links = Array.from(mail.text.matchAll(/^https?:\/\/\S+$/gmu), match => new URL(match[0]));
  expect(links.map(link => [link.origin, link.pathname, link.searchParams.get('returnTo')])).toEqual([
    ['https://trulala.test', '/login', '/chats'],
    ['https://trulala.test', '/login', '/notifications#chat-email'],
  ]);
  expect(mail.html).toContain(`href="${links[0]?.href}"`);
});
