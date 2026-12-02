import { BffProblem } from '../http/bff-problem.js';
import { uuid } from '../identity/identity-input.js';
import { fields } from '../travel/travel-input.js';
import { cursorValue } from './conversation-search-input.js';

const standardEmoji = new RegExp('^\\p{RGI_Emoji}$', 'v');

function emojiValue(value: unknown): string {
  if (typeof value !== 'string' || value.length > 64 || !standardEmoji.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value;
}

export function reactionEmojiInput(value: unknown) {
  const { emoji } = fields(value, ['emoji']);
  return canonicalReactionEmoji(emoji);
}

export function canonicalReactionEmoji(value: unknown) {
  return value === null ? null : emojiValue(value);
}

export function reactionMessagesInput(value: unknown) {
  const { message_ids } = fields(value, ['message_ids']);
  if (typeof message_ids !== 'string' || message_ids.length > 3699) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return message_ids.split(',');
}

export function canonicalReactionIds(ids: string[]) {
  if (!ids.length || ids.length > 100) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return [...new Set(ids.map(id => uuid(id).toLowerCase()))];
}

export function reactionPeopleInput(value: unknown) {
  const { cursor, emoji } = fields(value, ['cursor', 'emoji']);
  return {
    cursor: cursorValue(cursor),
    emoji: emoji === undefined ? undefined : emojiValue(emoji),
  };
}
