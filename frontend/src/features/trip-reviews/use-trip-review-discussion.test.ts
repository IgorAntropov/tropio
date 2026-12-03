import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  shallowRef,
} from 'vue';
import { useTripReviewDiscussion } from './use-trip-review-discussion';

const api = vi.hoisted(() => ({
  session: undefined as ReturnType<typeof sessionStore> | undefined,
  read: vi.fn(),
  post: vi.fn(),
  useful: vi.fn(),
}));

vi.mock('@fsd/shared/api', async () => ({
  ...(await import('../../shared/api/read-failure')),
  get browserSession() {
    return api.session;
  },
  tripReviewReplies: api.read,
  postTripReviewReply: api.post,
  setTripReviewUseful: api.useful,
}));

function sessionStore(id: string) {
  const profile = shallowRef({ id, csrf_token: 'csrf' });
  let revision = 0;
  return {
    profile,
    revision: () => revision,
    replace(nextId: string) {
      revision++;
      profile.value = { id: nextId, csrf_token: 'csrf' };
    },
  };
}

function target(viewerId: string | null = 'traveler', textHidden = false) {
  return {
    tripId: 'trip',
    viewerId,
    review: {
      id: 'review',
      text: textHidden ? '' : 'Отзыв',
      text_hidden: textHidden,
      discussion: {
        reply_count: 0,
        useful_count: 3,
        marked_useful: false,
        can_reply: true,
        can_mark_useful: true,
      },
    },
  };
}

const reply = {
  id: 'reply',
  author: { id: 'traveler', display_name: 'Путешественник' },
  role: 'organizer' as const,
  text: 'Полезный ответ',
  created_at: '2026-12-03T10:00:00Z',
};

beforeEach(() => {
  vi.resetAllMocks();
  api.session = sessionStore('traveler');
});

it('retries the same reply ID and accepts the fresh server total without duplicating the reply', async () => {
  api.post.mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce(reply);
  api.read.mockResolvedValueOnce({
    items: [reply],
    next_cursor: null,
    viewer_id: 'traveler',
    reply_count: 1,
    can_reply: true,
    visibility_revision: 'first',
    text_visible: true,
  });
  const scope = effectScope();
  try {
    const discussion = scope.run(() => useTripReviewDiscussion(() => target()))!;
    expect(await discussion.sendReply('   ')).toBe(false);
    expect(await discussion.sendReply('🗺'.repeat(501))).toBe(false);
    expect(await discussion.sendReply('  Полезный ответ ')).toBe(false);
    expect(discussion.replyIssue.value).toBe('send');
    expect(await discussion.sendReply('Полезный ответ')).toBe(true);
    expect(api.post.mock.calls.map(([, , body]) => body)).toEqual([
      { text: 'Полезный ответ', client_request_id: expect.any(String) },
      { text: 'Полезный ответ', client_request_id: api.post.mock.calls[0]![2].client_request_id },
    ]);
    await vi.waitFor(() => expect(discussion.replies.value).toEqual([reply]));
    expect(discussion.replyCount.value).toBe(1);
  }
  finally {
    scope.stop();
  }
});

it('updates usefulness from the server and ignores a late response from an earlier account', async () => {
  const late = Promise.withResolvers<{ marked_useful: boolean; useful_count: number }>();
  api.useful.mockResolvedValueOnce({ marked_useful: true, useful_count: 8 }).mockReturnValueOnce(late.promise);
  const scope = effectScope();
  try {
    const discussion = scope.run(() => useTripReviewDiscussion(() => target()))!;
    expect(await discussion.toggleUseful()).toBe(true);
    expect(discussion.usefulCount.value).toBe(8);
    expect(discussion.markedUseful.value).toBe(true);
    const removing = discussion.toggleUseful();
    const signal = api.useful.mock.lastCall?.[4] as AbortSignal;
    api.session!.replace('next-traveler');
    expect(signal.aborted).toBe(true);
    late.resolve({ marked_useful: false, useful_count: 7 });
    expect(await removing).toBe(false);
    expect(discussion.usefulCount.value).toBe(3);
    expect(discussion.canMarkUseful.value).toBe(false);
  }
  finally {
    scope.stop();
  }
});

it('shows existing replies while disabling mutations when the review text is hidden', async () => {
  const current = shallowRef(target());
  api.read.mockResolvedValueOnce({
    items: [reply],
    next_cursor: null,
    viewer_id: 'traveler',
    reply_count: 1,
    can_reply: true,
    visibility_revision: 'first',
    text_visible: true,
  });
  const scope = effectScope();
  try {
    const discussion = scope.run(() => useTripReviewDiscussion(() => current.value))!;
    await discussion.load();
    current.value = target('traveler', true);
    expect(discussion.replies.value).toEqual([reply]);
    expect(discussion.canReply.value).toBe(false);
    expect(discussion.canMarkUseful.value).toBe(false);
    expect(await discussion.sendReply('Нет доступа')).toBe(false);
    expect(await discussion.toggleUseful()).toBe(false);
    expect(api.post).not.toHaveBeenCalled();
    expect(api.useful).not.toHaveBeenCalled();
  }
  finally {
    scope.stop();
  }
});

it('keeps guest replies visible after expiry and removes the remaining mutation rights', async () => {
  api.read.mockResolvedValueOnce({
    items: [reply],
    next_cursor: null,
    viewer_id: null,
    reply_count: 1,
    can_reply: false,
    visibility_revision: 'first',
    text_visible: true,
  });
  const scope = effectScope();
  try {
    const discussion = scope.run(() => useTripReviewDiscussion(() => target()))!;
    expect(discussion.canReply.value).toBe(true);
    await discussion.load();
    expect(discussion.replies.value).toEqual([reply]);
    expect(discussion.viewerId.value).toBeNull();
    expect(discussion.canMarkUseful.value).toBe(false);
    expect(discussion.canReply.value).toBe(false);
  }
  finally {
    scope.stop();
  }
});

it('drops earlier pages and refreshes the branch when the server reports fewer visible replies', async () => {
  const old = {
    items: [reply],
    next_cursor: 'cursor',
    viewer_id: 'traveler',
    reply_count: 2,
    can_reply: true,
    visibility_revision: 'first',
    text_visible: true,
  };
  const remaining = { ...reply, id: 'remaining' };
  const current = {
    ...old,
    next_cursor: null,
    reply_count: 1,
    items: [remaining],
  };
  api.read.mockResolvedValueOnce(old).mockResolvedValueOnce(current).mockResolvedValueOnce(current);
  const scope = effectScope();
  try {
    const discussion = scope.run(() => useTripReviewDiscussion(() => target()))!;
    await discussion.load();
    await discussion.loadMore();
    await vi.waitFor(() => expect(discussion.replies.value).toEqual([remaining]));
    expect(discussion.replyCount.value).toBe(1);
    expect(api.read.mock.calls.map(([, , cursor]) => cursor)).toEqual([undefined, 'cursor', undefined]);
  }
  finally {
    scope.stop();
  }
});

it('drops earlier pages after moderation changes the revision without changing the count', async () => {
  const first = {
    items: [reply],
    next_cursor: 'cursor',
    viewer_id: 'traveler',
    reply_count: 2,
    can_reply: true,
    visibility_revision: 'first',
    text_visible: true,
  };
  const current = {
    ...first,
    visibility_revision: 'current',
    next_cursor: null,
    items: [{ ...reply, id: 'remaining' }, { ...reply, id: 'new' }],
  };
  api.read.mockResolvedValueOnce(first).mockResolvedValueOnce(current).mockResolvedValueOnce(current);
  const scope = effectScope();
  try {
    const discussion = scope.run(() => useTripReviewDiscussion(() => target()))!;
    await discussion.load();
    await discussion.loadMore();
    await vi.waitFor(() => expect(discussion.replies.value).toEqual(current.items));
    expect(discussion.replyCount.value).toBe(2);
    expect(api.read.mock.calls.map(([, , cursor]) => cursor)).toEqual([undefined, 'cursor', undefined]);
  }
  finally {
    scope.stop();
  }
});

it('trusts a fresh page over a locally confirmed reply even when more replies remain', async () => {
  const remaining = { ...reply, id: 'visible' };
  const fresh = Promise.withResolvers<{
    items: typeof reply[];
    next_cursor: string;
    viewer_id: string;
    reply_count: number;
    can_reply: boolean;
    visibility_revision: string;
    text_visible: boolean;
  }>();
  api.post.mockResolvedValueOnce(reply);
  api.read.mockReturnValueOnce(fresh.promise);
  const scope = effectScope();
  try {
    const discussion = scope.run(() => useTripReviewDiscussion(() => target()))!;
    expect(await discussion.sendReply(reply.text)).toBe(true);
    expect(discussion.replies.value).toEqual([reply]);
    fresh.resolve({
      items: [remaining],
      next_cursor: 'more',
      viewer_id: 'traveler',
      reply_count: 2,
      can_reply: true,
      visibility_revision: 'hidden',
      text_visible: true,
    });
    await vi.waitFor(() => expect(discussion.replies.value).toEqual([remaining]));
  }
  finally {
    scope.stop();
  }
});

it('blocks both mutations when a fresh branch reports a hidden source text or a missing review', async () => {
  const review = shallowRef(target());
  api.read.mockResolvedValueOnce({
    items: [reply],
    next_cursor: null,
    viewer_id: 'traveler',
    reply_count: 1,
    can_reply: true,
    visibility_revision: 'first',
    text_visible: false,
  }).mockRejectedValueOnce({ status: 404 });
  const scope = effectScope();
  try {
    const discussion = scope.run(() => useTripReviewDiscussion(() => review.value))!;
    await discussion.load();
    expect(discussion.visibleText.value).toBe(false);
    expect(discussion.replies.value).toEqual([reply]);
    expect(discussion.canReply.value).toBe(false);
    expect(discussion.canMarkUseful.value).toBe(false);
    expect(discussion.shouldRefreshReview.value).toBe(true);
    review.value = target('traveler', true);
    expect(discussion.shouldRefreshReview.value).toBe(false);
    review.value = target();
    await discussion.load();
    expect(discussion.shouldRefreshReview.value).toBe(true);
    expect(discussion.canReply.value).toBe(false);
    expect(discussion.canMarkUseful.value).toBe(false);
    expect(discussion.replies.value).toEqual([]);
  }
  finally {
    scope.stop();
  }
});
