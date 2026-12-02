import type { ConversationReply } from '../../../shared/api/conversations';

export type ConversationQuote = ConversationReply;

export function quoteMessage(message: { id: string; sender_id: string; text: string }): ConversationQuote {
  const characters = Array.from(message.text);
  const text = characters.length > 160 ? characters.slice(0, 159).join('') + '…' : message.text;
  return { message_id: message.id, sender_id: message.sender_id, text };
}

export function insertChatEmoji(text: string, emoji: string, start: number, end: number) {
  const value = text.slice(0, start) + emoji + text.slice(end);
  if (value.length > 4000 || Array.from(value.trim()).length > 2000) {
    return;
  }
  return { text: value, caret: start + emoji.length };
}
