import {
  afterEach,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  nextTick,
  ref,
} from 'vue';
import { useConversationReceipts } from '../src/pages/workspace-chats/model/use-conversation-receipts';
import type {
  ConversationMessage,
  ConversationReadersPage,
  ConversationReceiptSummary,
} from '../src/shared/api/conversations';

const api = vi.hoisted(() => ({
  receiptStatuses: vi.fn(),
  messageReaders: vi.fn(),
}));
vi.mock('../src/shared/api/conversations', () => ({ conversationsApi: api }));

const sent: ConversationMessage = {
  id: 'own',
  sender_id: 'viewer',
  text: 'Встречаемся здесь',
  position: '1',
  created_at: '2026-12-01T09:00:00.000Z',
  receipt_status: 'sent',
};
const incoming: ConversationMessage = {
  ...sent,
  id: 'incoming',
  sender_id: 'peer',
  position: '2',
};
const reader = (userId: string) => ({
  user_id: userId,
  identity: { id: userId, display_name: userId, avatar: null },
  read_at: null,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => resolve = done);
  return { promise, resolve };
}

let scope: ReturnType<typeof effectScope>;

beforeEach(() => {
  vi.resetAllMocks();
  scope = effectScope();
  api.receiptStatuses.mockResolvedValue({ items: [] });
});

afterEach(() => scope.stop());

function setup(group = true, initial = [sent, incoming]) {
  const messages = ref(initial);
  const allowed = ref(true);
  const conversationId = ref<string | null>('conversation');
  const viewerId = ref<string | undefined>('viewer');
  const csrf = ref<string | undefined>('csrf');
  const event = ref<{ conversationId: string }>();
  const state = scope.run(() => useConversationReceipts({
    messages,
    allowed,
    conversationId,
    viewerId,
    csrf,
    event,
    group: ref(group),
    onDenied: vi.fn().mockReturnValue(false),
    onMessageDenied: vi.fn().mockResolvedValue(false),
  }))!;
  return {
    state,
    allowed,
    conversationId,
    event,
    messages,
    viewerId,
  };
}

it('keeps outgoing state monotonic when history and invalidation overlap a delayed response', async () => {
  const prior = deferred<{ items: ConversationReceiptSummary[] }>();
  const other = { ...sent, id: 'other', position: '3' };
  api.receiptStatuses.mockReturnValueOnce(prior.promise);
  const { state, event, messages } = setup(true, [sent, other, incoming]);
  await vi.waitFor(() => expect(api.receiptStatuses).toHaveBeenCalledWith('conversation', ['own', 'other'], expect.any(AbortSignal)));
  messages.value = [{ ...sent, receipt_status: 'read' }, other, incoming];
  await vi.waitFor(() => expect(state.summaries.get('own')).toBe('read'));
  api.receiptStatuses.mockResolvedValue({ items: [{ message_id: 'other', status: 'delivered' }, { message_id: 'incoming', status: 'read' }] });
  event.value = { conversationId: 'conversation' };
  prior.resolve({ items: [{ message_id: 'own', status: 'sent' }] });
  await vi.waitFor(() => expect(state.summaries.get('other')).toBe('delivered'));
  expect(api.receiptStatuses).toHaveBeenLastCalledWith('conversation', ['other'], expect.any(AbortSignal));
  expect(state.summaries.get('own')).toBe('read');
  expect(state.summaries.has('incoming')).toBe(false);
});

it('aborts outgoing refresh and clears open reader data on access loss', async () => {
  const pending = deferred<ConversationReadersPage>();
  const prior = deferred<{ items: ConversationReceiptSummary[] }>();
  api.messageReaders.mockResolvedValueOnce({
    recipient_count: 2,
    read_count: 1,
    items: [reader('before')],
    next_cursor: 'more',
  })
    .mockReturnValueOnce(pending.promise);
  api.receiptStatuses.mockReturnValueOnce(prior.promise);
  const { state, allowed } = setup();
  await vi.waitFor(() => expect(api.receiptStatuses).toHaveBeenCalledOnce());
  state.openReaders('own');
  await vi.waitFor(() => expect(state.readers.value?.items).toHaveLength(1));
  const loadingMore = state.loadReaders();
  const statusSignal = api.receiptStatuses.mock.lastCall?.at(-1) as AbortSignal;
  const readerSignal = api.messageReaders.mock.lastCall?.at(-1) as AbortSignal;
  allowed.value = false;
  expect(statusSignal.aborted && readerSignal.aborted).toBe(true);
  expect(state.readersOpen.value).toBe(false);
  expect(state.readers.value).toBeNull();
  pending.resolve({
    recipient_count: 2,
    read_count: 2,
    items: [reader('after')],
    next_cursor: null,
  });
  prior.resolve({ items: [{ message_id: 'own', status: 'read' }] });
  await loadingMore;
  expect(state.summaries.size).toBe(0);
  expect(state.readers.value).toBeNull();
});

it('paginates an own group message and retries live refresh from the first page', async () => {
  api.messageReaders.mockResolvedValueOnce({
    recipient_count: 3,
    read_count: 2,
    items: [reader('one')],
    next_cursor: 'more',
  })
    .mockResolvedValueOnce({
      recipient_count: 3,
      read_count: 2,
      items: [reader('two')],
      next_cursor: null,
    })
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce({
      recipient_count: 3,
      read_count: 3,
      items: [reader('one')],
      next_cursor: 'next',
    })
    .mockResolvedValueOnce({
      recipient_count: 3,
      read_count: 3,
      items: [reader('two'), reader('three')],
      next_cursor: null,
    });
  const { state, event } = setup();
  state.openReaders('incoming');
  state.openReaders('unknown');
  expect(state.readersOpen.value).toBe(false);
  state.openReaders('own');
  await vi.waitFor(() => expect(state.readers.value?.next_cursor).toBe('more'));
  await state.loadReaders();
  expect(state.readers.value?.items).toEqual([reader('one'), reader('two')]);
  event.value = { conversationId: 'conversation' };
  await vi.waitFor(() => expect(state.readersState.value).toBe('error'));
  await state.loadReaders();
  expect(api.messageReaders.mock.calls.map(([, id, cursor]) => [id, cursor])).toEqual([
    ['own', undefined], ['own', 'more'], ['own', undefined], ['own', undefined], ['own', 'next'],
  ]);
  expect(state.readers.value).toEqual({
    recipient_count: 3,
    read_count: 3,
    items: [reader('one'), reader('two'), reader('three')],
    next_cursor: null,
  });
});

it('finishes in-flight pagination before atomically refreshing the loaded prefix', async () => {
  const more = deferred<ConversationReadersPage>();
  const refreshed = deferred<ConversationReadersPage>();
  const first: ConversationReadersPage = {
    recipient_count: 4,
    read_count: 2,
    items: [reader('one')],
    next_cursor: 'two',
  };
  api.messageReaders.mockResolvedValueOnce(first)
    .mockReturnValueOnce(more.promise)
    .mockResolvedValueOnce({ ...first, read_count: 3 })
    .mockReturnValueOnce(refreshed.promise);
  const { state, event } = setup();
  state.openReaders('own');
  await vi.waitFor(() => expect(state.readersState.value).toBe('ready'));
  const loadingMore = state.loadReaders();
  const signal = api.messageReaders.mock.lastCall?.at(-1) as AbortSignal;
  event.value = { conversationId: 'conversation' };
  await nextTick();
  event.value = { conversationId: 'conversation' };
  await nextTick();
  expect(signal.aborted).toBe(false);
  expect(api.messageReaders).toHaveBeenCalledTimes(2);
  more.resolve({ ...first, items: [reader('two')], next_cursor: null });
  await loadingMore;
  await vi.waitFor(() => expect(api.messageReaders).toHaveBeenCalledTimes(4));
  expect(state.readers.value?.items).toEqual([reader('one'), reader('two')]);
  expect(state.readers.value?.read_count).toBe(2);
  refreshed.resolve({
    ...first,
    read_count: 3,
    items: [reader('two'), reader('late')],
    next_cursor: null,
  });
  await vi.waitFor(() => expect(state.readers.value?.items).toEqual([reader('one'), reader('two'), reader('late')]));
  expect(state.readers.value?.next_cursor).toBeNull();
  expect(state.readers.value?.read_count).toBe(3);
  expect(api.messageReaders.mock.calls.map(([, , cursor]) => cursor)).toEqual([undefined, 'two', undefined, 'two']);
});

it('keeps direct chat receipt status without exposing readers', async () => {
  api.receiptStatuses.mockResolvedValue({ items: [{ message_id: 'own', status: 'delivered' }] });
  const { state } = setup(false);
  state.openReaders('own');
  expect(state.readersOpen.value).toBe(false);
  expect(api.messageReaders).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(state.summaries.get('own')).toBe('delivered'));
});
