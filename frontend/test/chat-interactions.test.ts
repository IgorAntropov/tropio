import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  ref,
} from 'vue';
import {
  insertChatEmoji,
  quoteMessage,
} from '../src/pages/workspace-chats/model/conversation-interactions';
import { useConversationReactions } from '../src/pages/workspace-chats/model/use-conversation-reactions';

const api = vi.hoisted(() => ({
  reactions: vi.fn(),
  updateReaction: vi.fn(),
  reactionPeople: vi.fn(),
}));
vi.mock('../src/shared/api/conversations', () => ({ conversationsApi: api }));

function state(own_emoji: string | null) {
  return { message_id: 'message', own_emoji, items: own_emoji ? [{ emoji: own_emoji, count: 1 }] : [] };
}

function setup(canWrite: boolean) {
  vi.resetAllMocks();
  const scope = effectScope();
  const event = ref<{ conversationId: string; messageId?: string }>();
  const reactions = scope.run(() => useConversationReactions({
    conversationId: ref('conversation'),
    viewerId: ref('viewer'),
    csrf: ref('csrf'),
    allowed: ref(true),
    canSend: ref(canWrite),
    messageIds: ref(['message']),
    event,
    onDenied: vi.fn().mockResolvedValue(false),
  }))!;
  return {
    scope,
    reactions,
    event,
  };
}

describe('Chat interactions', () => {
  it('inserts a whole emoji at the selection and moves the caret past its UTF-16 sequence', () => {
    const emoji = '🏳️‍🌈';
    expect(insertChatEmoji('В путь', emoji, 2, 6)).toEqual({ text: 'В ' + emoji, caret: 2 + emoji.length });
    expect(insertChatEmoji('В путь', emoji, 2, 2)).toEqual({ text: 'В ' + emoji + 'путь', caret: 2 + emoji.length });
  });

  it('honors the send limit while allowing an emoji to replace selected text', () => {
    const text = 'а'.repeat(2000);
    expect(insertChatEmoji(text, '🌿', 1, 1)).toBeUndefined();
    expect(insertChatEmoji(text, '🌿', 1, 2)?.caret).toBe(3);
  });

  it('truncates the local quote preview by Unicode code points and keeps its target', () => {
    expect(quoteMessage({ id: 'target', sender_id: 'author', text: '🗺'.repeat(161) })).toEqual({
      message_id: 'target',
      sender_id: 'author',
      text: '🗺'.repeat(159) + '…',
    });
  });

  it('sets, replaces and removes a reaction while ignoring an older response after live invalidation', async () => {
    const { scope, reactions, event } = setup(true);
    try {
      api.reactions.mockResolvedValue({ items: [state('👍')] });
      await vi.waitFor(() => expect(reactions.summaries.get('message')).toEqual(state('👍')));
      let resolveOlder!: (result: { items: ReturnType<typeof state>[] }) => void;
      api.reactions.mockImplementationOnce(() => new Promise(resolve => resolveOlder = resolve));
      event.value = { conversationId: 'conversation', messageId: 'message' };
      await vi.waitFor(() => expect(api.reactions).toHaveBeenCalledTimes(2));
      api.updateReaction.mockResolvedValueOnce(state('❤️')).mockResolvedValueOnce(state(null));
      await reactions.toggle('message', '❤️');
      expect(api.updateReaction).toHaveBeenNthCalledWith(1, 'conversation', 'message', '❤️', 'csrf', expect.any(AbortSignal));
      expect(reactions.summaries.get('message')).toEqual(state('❤️'));
      api.reactions.mockResolvedValue({ items: [state('❤️')] });
      resolveOlder({ items: [state('👍')] });
      await vi.waitFor(() => expect(api.reactions).toHaveBeenCalledTimes(3));
      expect(reactions.summaries.get('message')).toEqual(state('❤️'));
      await reactions.toggle('message', '❤️');
      expect(api.updateReaction).toHaveBeenNthCalledWith(2, 'conversation', 'message', null, 'csrf', expect.any(AbortSignal));
      expect(reactions.summaries.get('message')).toEqual(state(null));
    }
    finally {
      scope.stop();
    }
  });

  it('allows only viewing in a read-only conversation and restores loaded reactions after reconnect', async () => {
    const { scope, reactions, event } = setup(false);
    try {
      api.reactions.mockResolvedValue({ items: [state(null)] });
      await vi.waitFor(() => expect(reactions.summaries.get('message')).toEqual(state(null)));
      await reactions.toggle('message', '👍');
      expect(api.updateReaction).not.toHaveBeenCalled();
      api.reactionPeople.mockResolvedValue({ items: [{ user_id: 'peer', emoji: '👍' }], next_cursor: null });
      reactions.openPeople('message');
      await vi.waitFor(() => expect(reactions.people.value).toHaveLength(1));
      expect(api.reactions).toHaveBeenCalledTimes(1);
      event.value = { conversationId: 'conversation' };
      await vi.waitFor(() => expect(api.reactions).toHaveBeenCalledTimes(2));
    }
    finally {
      scope.stop();
    }
  });

  it('retries the first reaction people page after a failed live refresh', async () => {
    const { scope, reactions, event } = setup(true);
    try {
      api.reactions.mockResolvedValue({ items: [state(null)] });
      api.reactionPeople
        .mockResolvedValueOnce({ items: [{ user_id: 'old', emoji: '👍' }], next_cursor: 'first' })
        .mockResolvedValueOnce({ items: [{ user_id: 'older', emoji: '👍' }], next_cursor: 'next' })
        .mockRejectedValueOnce(new Error('Unavailable'))
        .mockResolvedValueOnce({ items: [{ user_id: 'new', emoji: '❤️' }], next_cursor: null });
      reactions.openPeople('message');
      await vi.waitFor(() => expect(reactions.peopleCursor.value).toBe('first'));
      await reactions.loadPeople();
      expect(reactions.people.value).toHaveLength(2);
      event.value = { conversationId: 'conversation', messageId: 'message' };
      await vi.waitFor(() => expect(reactions.peopleState.value).toBe('error'));
      await reactions.loadPeople();
      expect(api.reactionPeople).toHaveBeenLastCalledWith('conversation', 'message', { cursor: undefined }, expect.any(AbortSignal));
      expect(reactions.people.value).toEqual([{ user_id: 'new', emoji: '❤️' }]);
    }
    finally {
      scope.stop();
    }
  });
});
