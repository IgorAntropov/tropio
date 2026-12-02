import {
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  ref,
} from 'vue';
import {
  messageHighlights,
  pluralCountForm,
  searchPeriod,
} from '../src/pages/workspace-chats/model/search-presentation';
import { useConversationPanels } from '../src/pages/workspace-chats/model/use-conversation-panels';
import type {
  ConversationHistoryWindow,
  ConversationMessage,
} from '../src/shared/api/conversations';

const api = vi.hoisted(() => ({
  authors: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
  context: vi.fn(),
  details: vi.fn(),
  searchMessages: vi.fn(),
}));
vi.mock('../src/shared/api/conversations', () => ({ conversationsApi: api }));

it('highlights a literal Unicode match and leaves markup as text', () => {
  expect(messageHighlights('<b>100%_ [Ё]</b>', '100%_ [ё]')).toEqual([
    { text: '<b>', highlighted: false },
    { text: '100%_ [Ё]', highlighted: true },
    { text: '</b>', highlighted: false },
  ]);
});

it('shows a far match with a short surrounding excerpt', () => {
  const text = '😀'.repeat(250) + 'Ориентир ' + 'Слева '.repeat(60);
  const spans = messageHighlights(text, 'ориентир');
  expect(spans[0]?.text).toBe('…' + '😀'.repeat(40));
  expect(spans[1]).toEqual({ text: 'Ориентир', highlighted: true });
  expect(spans.at(-1)?.text.endsWith('…')).toBe(true);
});

it('highlights dotted capital I after PostgreSQL lower-case matching', () => {
  expect(messageHighlights('Едем в İğdır.', 'iğdır')).toEqual([
    { text: 'Едем в ', highlighted: false },
    { text: 'İğdır', highlighted: true },
    { text: '.', highlighted: false },
  ]);
});

it('matches lowercased characters without conflating the two lowercase forms of sigma', () => {
  expect(messageHighlights('😀 Σ σ ς', 'σ')).toEqual([
    { text: '😀 ', highlighted: false },
    { text: 'Σ', highlighted: true },
    { text: ' ', highlighted: false },
    { text: 'σ', highlighted: true },
    { text: ' ς', highlighted: false },
  ]);
});

it('uses local calendar midnights and an exclusive end for the selected period', () => {
  expect(searchPeriod('2026-03-08', '2026-03-08')).toEqual({
    from: new Date(2026, 2, 8).toISOString(),
    until: new Date(2026, 2, 9).toISOString(),
  });
  expect(searchPeriod('', '2026-12-31')).toEqual({ until: new Date(2027, 0, 1).toISOString() });
  expect(searchPeriod('', '')).toEqual({});
});

it('chooses the Russian noun form for singular, few and teen results', () => {
  expect([1, 2, 5, 11, 21].map(count => pluralCountForm(count, 'ru')))
    .toEqual(['one', 'few', 'other', 'other', 'one']);
});

it('accepts messages from opened and paged history windows without accepting search snippets', async () => {
  const scope = effectScope();
  const onMessages = vi.fn();
  const state = scope.run(() => useConversationPanels({
    allowed: ref(true),
    conversationId: ref('conversation'),
    viewerId: ref('viewer'),
    csrf: ref('token'),
    onDenied: vi.fn(),
    onReadPosition: vi.fn(),
    onMessages,
  }))!;
  const message: ConversationMessage = {
    id: 'first',
    position: '2',
    sender_id: 'peer',
    text: 'фонарь',
    created_at: '2026-12-01T09:00:00.000Z',
  };
  const older = { ...message, id: 'older', position: '1' };
  const page = {
    items: [message],
    authors: {},
    read_position: '0',
    older_cursor: 'older',
    newer_cursor: null,
  };
  try {
    api.searchMessages.mockResolvedValue({
      items: [message],
      authors: {},
      total_count: 1,
      next_cursor: null,
    });
    state.query.value = 'фонарь';
    await state.search();
    expect(state.results.value?.items).toEqual([message]);
    expect(onMessages).not.toHaveBeenCalled();
    api.context.mockResolvedValueOnce(page).mockResolvedValueOnce({ ...page, items: [older], older_cursor: null });
    expect(await state.openResult('first')).toBe(true);
    await state.pageContext('older');
    expect(onMessages.mock.calls).toEqual([['conversation', [message]], ['conversation', [older]]]);
  }
  finally {
    scope.stop();
  }
});

it.each(['filters', 'close', 'revoke'] as const)('discards an old jump after %s and preserves only an authorized opened window', async (action) => {
  const scope = effectScope();
  const allowed = ref(true);
  const onReadPosition = vi.fn();
  const state = scope.run(() => useConversationPanels({
    allowed,
    conversationId: ref('conversation'),
    viewerId: ref('viewer'),
    csrf: ref('token'),
    onDenied: vi.fn(),
    onReadPosition,
  }))!;
  const page: ConversationHistoryWindow = {
    items: [],
    older_cursor: null,
    newer_cursor: 'newer',
    authors: {},
    read_position: '3',
  };
  let resolve!: (page: ConversationHistoryWindow) => void;
  try {
    state.openPanel('search');
    api.context.mockResolvedValueOnce(page).mockImplementationOnce(() => new Promise<ConversationHistoryWindow>(done => resolve = done));
    expect(await state.openResult('first')).toBe(true);
    const jump = state.openResult('second');
    const signal = api.context.mock.lastCall?.at(-1) as AbortSignal;
    if (action === 'filters') {
      state.query.value = 'фонарь';
    }
    else if (action === 'close') {
      state.panel.value = null;
    }
    else {
      allowed.value = false;
    }
    expect(signal.aborted).toBe(true);
    resolve({ ...page, read_position: '9' });
    expect(await jump).toBe(false);
    expect(state.contextAnchor.value).toBe(action === 'revoke' ? '' : 'first');
    expect(state.context.value?.newer_cursor).toBe(action === 'revoke' ? undefined : 'newer');
    expect(onReadPosition.mock.calls).toEqual([['3']]);
  }
  finally {
    scope.stop();
  }
});
