import {
  afterEach,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  ref,
} from 'vue';
import type { ConversationMessage } from '../src/shared/api/conversations';
import { useConversations } from '../src/pages/workspace-chats/model/use-conversations';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  history: vi.fn(),
  send: vi.fn(),
  markRead: vi.fn(),
  acknowledgeDelivery: vi.fn(),
}));
vi.mock('../src/shared/api/conversations', () => ({ conversationsApi: api, conversationUnreadChanges: new EventTarget() }));

const id = 'a0f96c43-9505-41bd-b70e-9983345e6f10';
const secondId = 'c0f96c43-9505-41bd-b70e-9983345e6f10';
const viewer = 'b0f96c43-9505-41bd-b70e-9983345e6f10';
const peer = 'e0f96c43-9505-41bd-b70e-9983345e6f10';
const time = '2026-12-01T09:00:00.000Z';

function message(position: string, senderId = peer, text = position) {
  return {
    id: 'm-' + position,
    position,
    sender_id: senderId,
    text,
    created_at: time,
  };
}

function summary(conversationId = id) {
  return {
    id: conversationId,
    kind: 'direct',
    trip_id: null,
    peer_id: peer,
    peer: null,
    trip_title: null,
    trip_cover_id: null,
    can_send: true,
    read_position: '0',
    activity_at: time,
    unread_count: 7,
    last_message: null,
  };
}

function page(items: ConversationMessage[], cursor: string | null = null) {
  return {
    items,
    next_cursor: cursor,
    authors: {},
    read_position: '0',
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => resolve = done);
  return { promise, resolve };
}

class Socket extends EventTarget {
  readyState = 0;
  send = vi.fn();
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }

  close(code = 1006) {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event('close'), { code }));
  }

  access(canRead: boolean, canSend: boolean | null, conversationId = id) {
    this.emit({
      type: 'access.changed',
      conversation_id: conversationId,
      can_read: canRead,
      can_send: canSend,
    });
  }

  message(item: ConversationMessage, conversationId = id) {
    this.emit({ type: 'message.created', conversation_id: conversationId, message: item });
  }

  emit(value: object) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) }));
  }
}

let scope: ReturnType<typeof effectScope>;
let sockets: Socket[];

beforeEach(() => {
  vi.resetAllMocks();
  scope = effectScope();
  sockets = [];
  api.get.mockImplementation(conversationId => Promise.resolve(summary(conversationId)));
  api.list.mockResolvedValue({ items: [summary(), summary(secondId)], next_cursor: null });
  api.history.mockResolvedValue(page([]));
  api.acknowledgeDelivery.mockResolvedValue(undefined);
});

afterEach(() => scope.stop());

async function setup() {
  const conversationId = ref<string | null>(id);
  const viewerId = ref<string | undefined>(viewer);
  const csrf = ref<string | undefined>('csrf');
  const state = scope.run(() => useConversations({ conversationId, viewerId, csrf }, {
    start: run => run(),
    socket: () => {
      const socket = new Socket();
      sockets.push(socket);
      return socket;
    },
  }))!;
  const socket = sockets[0]!;
  socket.open();
  socket.access(true, true);
  await vi.waitFor(() => expect(state.historyState.value).toBe('ready'));
  return {
    ...state,
    socket,
    conversationId,
    viewerId,
    csrf,
  };
}

it('keeps only server-confirmed actions on permission change', async () => {
  const state = await setup();
  state.draft.value = 'черновик';
  state.socket.access(true, null);
  expect(state.canSend.value).toBe(false);
  await state.sendDraft();
  expect(api.send).not.toHaveBeenCalled();
  expect(state.draft.value).toBe('черновик');
  state.socket.access(true, false);
  expect(state.canSend.value).toBe(false);
  state.socket.access(true, true);
  expect(state.canSend.value).toBe(true);
  const pending = deferred<ConversationMessage>();
  api.send.mockReturnValue(pending.promise);
  const sending = state.sendDraft();
  state.draft.value = 'новый черновик';
  state.socket.access(false, false);
  pending.resolve(message('4', viewer));
  await sending;
  expect(state.historyState.value).toBe('revoked');
  expect(state.history.value).toEqual([]);
  expect(state.outgoing.value).toEqual([]);
  expect(state.draft.value).toBe('');
  expect(state.summaries.value.map(chat => chat.id)).toEqual([secondId]);
});

it('deduplicates history and live messages by id', async () => {
  const initial = message('9007199254740992');
  const next = message('9007199254740993');
  api.history.mockResolvedValue(page([initial]));
  const state = await setup();
  state.socket.message(next);
  state.socket.message(next);
  state.socket.emit({ type: 'message.created', conversation_id: id, message: { ...next, position: '1e50' } });
  expect(state.history.value).toEqual([initial, next]);
  state.socket.close();
  api.history.mockResolvedValue(page([message('9007199254740994'), next, initial]));
  state.reconnect();
  sockets[1]!.open();
  sockets[1]!.access(true, true);
  await vi.waitFor(() => expect(state.history.value.map(item => item.position)).toEqual([
    initial.position,
    next.position,
    '9007199254740994',
  ]));
});

it('confirms accepted incoming history and live deliveries once in batches of at most fifty', async () => {
  const incoming = Array.from({ length: 51 }, (_, index) => ({
    ...message(String(index + 1)),
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  }));
  const own = { ...message('52', viewer), id: '00000000-0000-4000-8000-000000000052' };
  const live = { ...message('53'), id: '00000000-0000-4000-8000-000000000053' };
  api.history.mockResolvedValue(page([...incoming, own]));
  const state = await setup();
  await vi.waitFor(() => expect(api.acknowledgeDelivery).toHaveBeenCalledTimes(2));
  state.socket.message(incoming[0]!);
  state.socket.message(own);
  state.socket.message(live);
  state.socket.message(live);
  await vi.waitFor(() => expect(api.acknowledgeDelivery).toHaveBeenCalledTimes(3));
  expect(api.acknowledgeDelivery.mock.calls).toEqual([
    [id, incoming.slice(0, 50).map(item => item.id), 'csrf', expect.any(AbortSignal)],
    [id, [incoming[50]!.id], 'csrf', expect.any(AbortSignal)],
    [id, [live.id], 'csrf', expect.any(AbortSignal)],
  ]);
});

it('aborts delivery and discards queued messages when access is revoked during an acknowledgement', async () => {
  const pending = deferred<undefined>();
  api.acknowledgeDelivery.mockReturnValueOnce(pending.promise);
  const state = await setup();
  const first = { ...message('1'), id: '00000000-0000-4000-8000-000000000001' };
  const second = { ...message('2'), id: '00000000-0000-4000-8000-000000000002' };
  state.socket.message(first);
  await vi.waitFor(() => expect(api.acknowledgeDelivery).toHaveBeenCalledOnce());
  const signal = api.acknowledgeDelivery.mock.lastCall?.at(-1) as AbortSignal;
  state.socket.message(second);
  state.socket.access(false, false);
  expect(signal.aborted).toBe(true);
  pending.resolve(undefined);
  await pending.promise;
  expect(api.acknowledgeDelivery).toHaveBeenCalledOnce();
  expect(state.history.value).toEqual([]);
});

it('keeps accepted delivery queued when the user leaves an unsubscribed conversation', async () => {
  api.list.mockResolvedValue({ items: [], next_cursor: null });
  const state = await setup();
  const incoming = { ...message('1'), id: '00000000-0000-4000-8000-000000000001' };
  state.socket.message(incoming);
  state.conversationId.value = secondId;
  expect(state.socket.send).toHaveBeenCalledWith(JSON.stringify({ type: 'unsubscribe', conversation_id: id }));
  await vi.waitFor(() => expect(api.acknowledgeDelivery).toHaveBeenCalledWith(id, [incoming.id], 'csrf', expect.any(AbortSignal)));
});

it.each(['reconnect', 'new message'] as const)('resumes dormant delivery after two temporary failures on %s', async (trigger) => {
  api.acknowledgeDelivery.mockRejectedValueOnce({ status: 503 }).mockRejectedValueOnce({ status: 503 });
  const state = await setup();
  const first = { ...message('1'), id: '00000000-0000-4000-8000-000000000001' };
  const second = { ...message('2'), id: '00000000-0000-4000-8000-000000000002' };
  vi.useFakeTimers();
  try {
    state.socket.message(first);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(api.acknowledgeDelivery).toHaveBeenCalledTimes(2);
    if (trigger === 'reconnect') {
      state.reconnect();
      sockets.at(-1)!.open();
    }
    else {
      state.socket.message(second);
    }
    await vi.advanceTimersByTimeAsync(50);
    expect(api.acknowledgeDelivery).toHaveBeenCalledTimes(3);
    expect(api.acknowledgeDelivery).toHaveBeenLastCalledWith(id, trigger === 'reconnect' ? [first.id] : [first.id, second.id], 'csrf', expect.any(AbortSignal));
  }
  finally {
    vi.useRealTimers();
  }
});

it('keeps the reconnect wake-up when the second delivery attempt is still in flight', async () => {
  const pending = deferred<undefined>();
  const unavailable = { status: 503 };
  api.acknowledgeDelivery.mockRejectedValueOnce(unavailable)
    .mockImplementationOnce(async () => {
      await pending.promise;
      throw unavailable;
    })
    .mockRejectedValueOnce(unavailable)
    .mockRejectedValueOnce(unavailable);
  const state = await setup();
  const incoming = { ...message('1'), id: '00000000-0000-4000-8000-000000000001' };
  vi.useFakeTimers();
  try {
    state.socket.message(incoming);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(api.acknowledgeDelivery).toHaveBeenCalledTimes(2);
    state.reconnect();
    sockets.at(-1)!.open();
    await vi.advanceTimersByTimeAsync(50);
    expect(api.acknowledgeDelivery).toHaveBeenCalledTimes(2);
    pending.resolve(undefined);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(api.acknowledgeDelivery.mock.calls.map(([, ids]) => ids)).toEqual([
      [incoming.id], [incoming.id], [incoming.id], [incoming.id],
    ]);
  }
  finally {
    vi.useRealTimers();
  }
});

it('refreshes receipts only after a live invalidation or a confirmed active subscription', async () => {
  const state = await setup();
  const initial = state.receiptEvent.value;
  state.socket.access(true, false, secondId);
  state.socket.emit({ type: 'conversation.receipts_changed', conversation_id: secondId });
  expect(state.receiptEvent.value).toBe(initial);
  state.socket.emit({ type: 'conversation.receipts_changed', conversation_id: id });
  expect(state.receiptEvent.value).not.toBe(initial);
  const latest = state.receiptEvent.value;
  state.reconnect();
  const reconnected = sockets.at(-1)!;
  reconnected.open();
  reconnected.emit({ type: 'conversation.receipts_changed', conversation_id: id });
  expect(state.receiptEvent.value).toBe(latest);
  reconnected.access(true, true);
  expect(state.receiptEvent.value).toEqual({ conversationId: id });
  expect(state.receiptEvent.value).not.toBe(latest);
});

it('reconciles reaction state after the server acknowledges each active chat subscription', async () => {
  const state = await setup();
  const first = state.reactionEvent.value;
  expect(first).toEqual({ conversationId: id });
  state.reconnect();
  const reconnected = sockets.at(-1)!;
  reconnected.open();
  expect(state.reactionEvent.value).toBe(first);
  reconnected.access(true, true, secondId);
  expect(state.reactionEvent.value).toBe(first);
  reconnected.access(true, true);
  expect(state.reactionEvent.value).toEqual({ conversationId: id });
  expect(state.reactionEvent.value).not.toBe(first);
});

it('refreshes the identity of a quoted author outside loaded history after a live reply', async () => {
  const author = 'quoted-author';
  const initial = message('1');
  api.history.mockResolvedValue({ ...page([initial]), authors: { [peer]: { id: peer, display_name: 'Участник', avatar: null } } });
  const state = await setup();
  await vi.waitFor(() => expect(state.authors.value[peer]?.display_name).toBe('Участник'));
  const incoming = { ...message('2'), reply_to: { message_id: 'old', sender_id: author, text: 'Встречаемся здесь' } };
  api.history.mockResolvedValue({
    ...page([incoming, initial]),
    authors: { [author]: { id: author, display_name: 'Автор цитаты', avatar: null } },
  });
  state.socket.message(incoming);
  await vi.waitFor(() => expect(state.authors.value[author]?.display_name).toBe('Автор цитаты'));
});

it('retries failed text with the original client message ID and reconciles the socket echo', async () => {
  const state = await setup();
  api.send.mockRejectedValueOnce(new TypeError('Connection lost'));
  state.draft.value = 'сообщение';
  await state.sendDraft();
  const failed = state.outgoing.value[0]!;
  expect(failed).toMatchObject({ text: 'сообщение', state: 'failed' });
  state.draft.value = 'следующее';
  const confirmed = { ...message('1', viewer, failed.text), client_message_id: failed.clientId };
  const pending = deferred<ConversationMessage>();
  api.send.mockReturnValue(pending.promise);
  const retrying = state.retryMessage(failed.clientId);
  state.socket.message(confirmed);
  expect(state.history.value.length + state.outgoing.value.length).toBe(1);
  pending.resolve(confirmed);
  await retrying;
  expect(api.send.mock.calls.map(([, body]) => body)).toEqual([
    { client_message_id: failed.clientId, text: failed.text },
    { client_message_id: failed.clientId, text: failed.text },
  ]);
  expect(state.history.value).toEqual([confirmed]);
  expect(state.outgoing.value).toEqual([]);
  expect(state.draft.value).toBe('следующее');
});

it('ignores obsolete history after switching routes and keeps other drafts', async () => {
  const state = await setup();
  state.draft.value = 'первый';
  const old = deferred<ReturnType<typeof page>>();
  const calls = api.history.mock.calls.length;
  api.history.mockReturnValueOnce(old.promise);
  const loading = state.reloadHistory();
  await vi.waitFor(() => expect(api.history).toHaveBeenCalledTimes(calls + 1));
  state.conversationId.value = secondId;
  state.draft.value = 'второй';
  old.resolve(page([message('1')]));
  await loading;
  await vi.waitFor(() => expect(state.conversation.value?.id).toBe(secondId));
  expect(state.history.value).toEqual([]);
  expect(state.draft.value).toBe('второй');
  state.conversationId.value = id;
  expect(state.draft.value).toBe('первый');
});

it('advances reads only through incoming messages explicitly reported visible', async () => {
  api.history.mockResolvedValue(page([message('7'), message('4'), message('3'), message('1', viewer)]));
  api.markRead.mockResolvedValue({ unread_count: 1, read_position: '4', latest_position: '7' });
  const state = await setup();
  state.markVisible(message('1', viewer));
  state.markVisible(message('9'));
  expect(api.markRead).not.toHaveBeenCalled();
  state.markVisible(message('4'));
  state.markVisible(message('3'));
  expect(api.markRead).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(state.readPosition.value).toBe('4'));
  expect(api.markRead).toHaveBeenCalledTimes(1);
  expect(api.markRead.mock.calls[0]?.slice(0, 3)).toEqual([id, 'm-4', 'csrf']);
  expect(state.conversation.value?.unread_count).toBe(1);
  expect(state.summaries.value.find(chat => chat.id === id)?.unread_count).toBe(1);
});

it('fills a multi-page reconnect gap even when the newest message arrived live', async () => {
  const oldest = message('1');
  api.history.mockResolvedValue(page([oldest], 'older'));
  const state = await setup();
  const previous = deferred<ReturnType<typeof page>>();
  const calls = api.history.mock.calls.length;
  api.history.mockReturnValueOnce(previous.promise);
  const refreshing = state.reloadHistory();
  await vi.waitFor(() => expect(api.history).toHaveBeenCalledTimes(calls + 1));
  state.socket.close();
  state.reconnect();
  const socket = sockets[1]!;
  socket.open();
  const newest = message('5');
  api.history.mockImplementation((_id, cursor) => Promise.resolve(
    cursor === 'gap'
      ? page([message('3'), message('2'), oldest], 'older')
      : page([newest, message('4')], 'gap'),
  ));
  socket.access(true, true);
  socket.message(newest);
  previous.resolve(page([oldest], 'older'));
  await refreshing;
  await vi.waitFor(() => expect(state.history.value.map(item => item.position)).toEqual(['1', '2', '3', '4', '5']));
  expect(state.nextHistoryCursor.value).toBe('older');
});

it('ignores a stale socket and history after a session change', async () => {
  const state = await setup();
  state.draft.value = 'личный черновик';
  const calls = api.history.mock.calls.length;
  const old = deferred<ReturnType<typeof page>>();
  api.history.mockReturnValueOnce(old.promise);
  const loading = state.reloadHistory();
  await vi.waitFor(() => expect(api.history).toHaveBeenCalledTimes(calls + 1));
  state.viewerId.value = 'new-viewer';
  state.socket.message(message('2'));
  old.resolve(page([message('1')]));
  await loading;
  await vi.waitFor(() => expect(state.historyState.value).toBe('ready'));
  expect(state.history.value).toEqual([]);
  expect(state.draft.value).toBe('');
  expect(sockets).toHaveLength(2);
});

it('counts late incoming messages without moving the latest conversation preview backwards', async () => {
  const state = await setup();
  const newest = message('8', viewer);
  state.socket.message(newest);
  state.socket.message(message('7'));
  state.socket.message(message('7'));
  expect(state.conversation.value?.last_message).toEqual(newest);
  expect(state.conversation.value?.unread_count).toBe(8);
  expect(state.summaries.value.find(chat => chat.id === id)?.unread_count).toBe(8);
});

it('retains the draft and waits for fresh socket permissions before sending after reconnect', async () => {
  const state = await setup();
  state.draft.value = 'черновик после обрыва';
  state.socket.close();
  expect(state.canSend.value).toBe(false);
  await state.sendDraft();
  state.reconnect();
  sockets[1]!.open();
  expect(state.canSend.value).toBe(false);
  await state.sendDraft();
  expect(api.send).not.toHaveBeenCalled();
  expect(state.draft.value).toBe('черновик после обрыва');
  sockets[1]!.access(true, null);
  expect(state.canSend.value).toBe(false);
  sockets[1]!.access(true, true);
  expect(state.canSend.value).toBe(true);
});

it('rejects a stale list response after revocation and restores the row from a fresh read', async () => {
  const state = await setup();
  const stale = deferred<{ items: ReturnType<typeof summary>[]; next_cursor: null }>();
  api.list.mockReturnValueOnce(stale.promise);
  const oldList = state.reloadList();
  state.socket.access(false, false);
  stale.resolve({ items: [summary(), summary(secondId)], next_cursor: null });
  await oldList;
  expect(state.summaries.value.map(chat => chat.id)).toEqual([secondId]);
  expect(state.historyState.value).toBe('revoked');

  await state.reloadList();
  expect(state.summaries.value.map(chat => chat.id)).toContain(id);
  await vi.waitFor(() => expect(state.historyState.value).toBe('ready'));
  expect(state.canSend.value).toBe(false);
});

it('rechecks a revoked conversation when reopened through its direct URL', async () => {
  const state = await setup();
  state.socket.access(false, false);
  state.conversationId.value = null;
  state.conversationId.value = id;
  await vi.waitFor(() => expect(state.historyState.value).toBe('ready'));
  expect(state.conversation.value?.id).toBe(id);
});

it('retries a transient read failure only for the already visible message', async () => {
  const seen = message('4');
  api.history.mockResolvedValue(page([message('8'), seen]));
  api.markRead.mockRejectedValueOnce(new TypeError('Connection lost'))
    .mockResolvedValue({ unread_count: 1, read_position: seen.position, latest_position: '8' });
  const state = await setup();
  state.markVisible(seen);
  await vi.waitFor(() => expect(api.markRead).toHaveBeenCalledTimes(1));
  expect(state.readPosition.value).toBeNull();
  await vi.waitFor(() => expect(state.readPosition.value).toBe(seen.position), { timeout: 2000 });
  expect(api.markRead.mock.calls.map(([, through]) => through)).toEqual([seen.id, seen.id]);
});

it('clears private contents on a policy close and checks the session over REST', async () => {
  api.history.mockResolvedValue(page([message('1')]));
  const state = await setup();
  state.draft.value = 'личный черновик';
  api.list.mockRejectedValue({ status: 401 });
  api.get.mockRejectedValue({ status: 401 });
  const requests = api.list.mock.calls.length;
  state.socket.close(1008);
  expect(state.summaries.value).toEqual([]);
  expect(state.history.value).toEqual([]);
  expect(state.draft.value).toBe('');
  await vi.waitFor(() => expect(api.list.mock.calls.length).toBeGreaterThan(requests));
});

it('keeps new unread events above the last position in a delayed read response', async () => {
  const seen = message('4');
  api.history.mockResolvedValue(page([seen]));
  const result = deferred<{ unread_count: number; read_position: string; latest_position: string }>();
  api.markRead.mockReturnValue(result.promise);
  const state = await setup();
  state.markVisible(seen);
  await vi.waitFor(() => expect(api.markRead).toHaveBeenCalled());
  state.socket.message(message('5'));
  result.resolve({ unread_count: 0, read_position: '4', latest_position: '4' });
  await vi.waitFor(() => expect(state.readPosition.value).toBe('4'));
  expect(state.summaries.value.find(chat => chat.id === id)?.unread_count).toBe(1);
});

it('pauses sending on a failed reconnect catch-up and allows an explicit history retry', async () => {
  const state = await setup();
  state.socket.close();
  state.reconnect();
  const next = sockets[1]!;
  const requests = api.history.mock.calls.length;
  api.history.mockRejectedValue(new TypeError('Connection lost'));
  next.open();
  next.access(true, true);
  await vi.waitFor(() => expect(api.history.mock.calls.length).toBeGreaterThan(requests));
  expect(state.canSend.value).toBe(false);
  api.history.mockResolvedValue(page([message('2')]));
  await state.reloadHistory();
  expect(state.canSend.value).toBe(true);
  expect(state.history.value.map(item => item.id)).toEqual(['m-2']);
});

it('loads older messages after the reconnect catch-up without interrupting it', async () => {
  const first = message('4');
  api.history.mockResolvedValue(page([first], 'older'));
  const state = await setup();
  const catchUp = deferred<ReturnType<typeof page>>();
  api.history.mockImplementation((_id, cursor) => cursor === 'older'
    ? Promise.resolve(page([message('3')]))
    : catchUp.promise);
  const requests = api.history.mock.calls.length;
  state.socket.close();
  state.reconnect();
  const next = sockets[1]!;
  next.open();
  next.access(true, true);
  await vi.waitFor(() => expect(api.history).toHaveBeenCalledTimes(requests + 1));
  const older = state.loadMoreHistory();
  expect(api.history.mock.calls[requests]?.[2].aborted).toBe(false);
  catchUp.resolve(page([message('5'), first], 'older'));
  await older;
  expect(state.history.value.map(item => item.position)).toEqual(['3', '4', '5']);
});
