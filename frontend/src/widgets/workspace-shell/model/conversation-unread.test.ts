import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  ref,
} from 'vue';
import { createConversationUnread } from './conversation-unread';

afterEach(() => vi.useRealTimers());

it('finishes a slow count request and coalesces chat changes into one trailing refresh', async () => {
  vi.useFakeTimers();
  const previous = Promise.withResolvers<{ unread_count: number }>();
  const read = vi.fn<(signal: AbortSignal) => Promise<{ unread_count: number }>>()
    .mockReturnValueOnce(previous.promise)
    .mockResolvedValue({ unread_count: 21 });
  const scope = effectScope();
  try {
    const state = scope.run(() => createConversationUnread(() => 'member', () => true, read))!;
    const initialRequest = state.refresh();
    state.invalidate();
    state.invalidate();
    expect(read.mock.calls[0]?.[0].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(read).toHaveBeenCalledOnce();
    previous.resolve({ unread_count: 42 });
    await initialRequest;
    expect(state.count.value).toBe(42);
    await vi.runAllTimersAsync();
    expect(read).toHaveBeenCalledTimes(2);
    expect(state.count.value).toBe(21);
  }
  finally {
    scope.stop();
  }
});

it('clears the count when the viewer changes and skips reads in a hidden workspace', async () => {
  const viewer = ref<string | undefined>('first');
  let visible = true;
  const read = vi.fn().mockResolvedValue({ unread_count: 5 });
  const scope = effectScope();
  try {
    const state = scope.run(() => createConversationUnread(() => viewer.value, () => visible, read))!;
    await state.refresh();
    expect(state.count.value).toBe(5);
    visible = false;
    viewer.value = 'second';
    expect(state.count.value).toBeUndefined();
    await state.refresh();
    expect(read).toHaveBeenCalledOnce();
    visible = true;
    read.mockResolvedValue({ unread_count: 3 });
    await state.refresh();
    expect(state.count.value).toBe(3);
    viewer.value = undefined;
    expect(state.count.value).toBeUndefined();
    await state.refresh();
    expect(read).toHaveBeenCalledTimes(2);
  }
  finally {
    scope.stop();
  }
});
