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
import { useTripReviews } from './use-trip-reviews';

const api = vi.hoisted(() => ({
  session: undefined as ReturnType<typeof sessionStore> | undefined,
  read: vi.fn(),
  save: vi.fn(),
}));

vi.mock('@fsd/shared/api', async () => ({
  ...(await import('../../shared/api/read-failure')),
  get browserSession() {
    return api.session;
  },
  tripReviews: api.read,
  saveTripReview: api.save,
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

function review(id: string, stars: number, author = id) {
  return {
    id,
    stars,
    author: { id: author, display_name: author },
    text: '',
    text_hidden: false,
    discussion: {
      reply_count: 0,
      useful_count: 0,
      marked_useful: false,
      can_reply: false,
      can_mark_useful: false,
    },
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  };
}

function page(viewer: string, own: ReturnType<typeof review> | null = null) {
  return {
    viewer_id: viewer,
    can_review: true,
    rating: { average: 4, count: 2 },
    items: own ? [own, review('another', 4)] : [review('another', 4)],
    own,
    next_cursor: 'older',
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  api.session = sessionStore('traveler');
});

it('sends an empty text when changing the score of a hidden review', async () => {
  const hidden = { ...review('own', 4, 'traveler'), text_hidden: true };
  api.read.mockResolvedValueOnce(page('traveler', hidden));
  api.save.mockResolvedValueOnce({
    review: { ...hidden, stars: 5 },
    rating: { average: 4.5, count: 2 },
  });
  const scope = effectScope();
  try {
    const model = scope.run(() => useTripReviews(() => ({ id: 'trip', completed: true, mounted: true })))!;
    await vi.waitFor(() => expect(model.own.value?.text_hidden).toBe(true));
    expect(await model.save({ stars: 5, text: 'Устаревший черновик' })).toBe(true);
    expect(api.save).toHaveBeenLastCalledWith('trip', { stars: 5, text: '' }, 'csrf', expect.any(AbortSignal));
    expect(model.own.value).toMatchObject({ stars: 5, text: '', text_hidden: true });
  }
  finally {
    scope.stop();
  }
});

it('applies the confirmed score without repeating a review on subsequent pages', async () => {
  const old = review('own', 4, 'traveler');
  api.read.mockResolvedValueOnce(page('traveler', old));
  const saved = review('own', 5, 'traveler');
  api.save.mockResolvedValueOnce({ review: saved, rating: { average: 4.5, count: 2 } });
  api.read.mockResolvedValueOnce({ ...page('traveler', saved), rating: { average: 4.5, count: 2 }, next_cursor: null });
  const scope = effectScope();
  try {
    const model = scope.run(() => useTripReviews(() => ({ id: 'trip', completed: true, mounted: true })))!;
    await vi.waitFor(() => expect(model.canReview.value).toBe(true));
    expect(await model.save({ stars: 5, text: '' })).toBe(true);
    expect(api.save).toHaveBeenCalledWith('trip', { stars: 5, text: '' }, 'csrf', expect.any(AbortSignal));
    await model.loadMore();
    expect(model.items.value.map(({ id, stars }) => [id, stars])).toEqual([['own', 5], ['another', 4]]);
    expect(model.rating.value).toEqual({ average: 4.5, count: 2 });
  }
  finally {
    scope.stop();
  }
});

it('cancels work on a session change and ignores the earlier viewer response', async () => {
  const late = Promise.withResolvers<ReturnType<typeof page>>();
  api.read.mockReturnValueOnce(late.promise).mockResolvedValueOnce(page('new-profile'));
  const scope = effectScope();
  try {
    const model = scope.run(() => useTripReviews(() => ({ id: 'trip', completed: true, mounted: true })))!;
    const signal = api.read.mock.lastCall?.[2] as AbortSignal;
    api.session!.replace('new-profile');
    expect(signal.aborted).toBe(true);
    await vi.waitFor(() => expect(model.canReview.value).toBe(true));
    late.resolve(page('traveler', review('old-private', 1, 'traveler')));
    await late.promise;
    expect(model.items.value.map(item => item.id)).toEqual(['another']);
    expect(model.own.value).toBeNull();
  }
  finally {
    scope.stop();
  }
});

it('keeps entered data outside the model while removing revoked review access', async () => {
  const own = review('own', 4, 'traveler');
  api.read.mockResolvedValueOnce(page('traveler', own))
    .mockRejectedValueOnce({ status: 404 });
  api.save.mockRejectedValueOnce({ status: 409 });
  const scope = effectScope();
  try {
    const model = scope.run(() => useTripReviews(() => ({ id: 'trip', completed: true, mounted: true })))!;
    await vi.waitFor(() => expect(model.canReview.value).toBe(true));
    expect(await model.save({ stars: 1, text: 'Текст оценки' })).toBe(false);
    expect(model.canReview.value).toBe(false);
    await vi.waitFor(() => expect(model.issue.value).toBe('unavailable'));
    expect(model.items.value).toEqual([]);
  }
  finally {
    scope.stop();
  }
});

it('keeps public reviews visible when the server no longer recognizes the session', async () => {
  const own = review('own', 4, 'traveler');
  const publicReview = review('public', 5);
  api.read.mockResolvedValueOnce(page('traveler', own))
    .mockResolvedValueOnce({
      ...page('guest'),
      viewer_id: null,
      can_review: false,
      items: [publicReview],
      own: null,
    });
  const scope = effectScope();
  try {
    const model = scope.run(() => useTripReviews(() => ({ id: 'trip', completed: true, mounted: true })))!;
    await vi.waitFor(() => expect(model.own.value).toEqual(own));
    await model.retry();
    expect(model.items.value).toEqual([publicReview]);
    expect(model.own.value).toBeNull();
    expect(model.canReview.value).toBe(false);
    expect(model.issue.value).toBeUndefined();
  }
  finally {
    scope.stop();
  }
});

it('starts at the first page after an expired viewer cursor and continues with the guest cursor', async () => {
  const guestPage = {
    ...page('guest'),
    viewer_id: null,
    can_review: false,
    next_cursor: 'guest-older',
  };
  api.read.mockResolvedValueOnce(page('traveler', review('own', 4, 'traveler')))
    .mockRejectedValueOnce({ status: 400 })
    .mockResolvedValueOnce(guestPage)
    .mockResolvedValueOnce({ ...guestPage, items: [review('old-public', 5)], next_cursor: null });
  const scope = effectScope();
  try {
    const model = scope.run(() => useTripReviews(() => ({ id: 'trip', completed: true, mounted: true })))!;
    await vi.waitFor(() => expect(model.canReview.value).toBe(true));
    await model.loadMore();
    await vi.waitFor(() => expect(model.cursor.value).toBe('guest-older'));
    expect(model.own.value).toBeNull();
    expect(model.canReview.value).toBe(false);
    expect(model.paginationIssue.value).toBe(false);
    await model.loadMore();
    expect(api.read.mock.calls.map(([, cursor]) => cursor)).toEqual([undefined, 'older', undefined, 'guest-older']);
    expect(model.items.value.map(({ id }) => id)).toEqual(['another', 'old-public']);
  }
  finally {
    scope.stop();
  }
});

it('keeps the refreshed list and stops automatic restarts if the same cursor is rejected again', async () => {
  const first = page('traveler');
  api.read.mockResolvedValueOnce(first)
    .mockRejectedValueOnce({ status: 400 })
    .mockResolvedValueOnce(first)
    .mockRejectedValueOnce({ status: 400 });
  const scope = effectScope();
  try {
    const model = scope.run(() => useTripReviews(() => ({ id: 'trip', completed: true, mounted: true })))!;
    await vi.waitFor(() => expect(model.cursor.value).toBe('older'));
    await model.loadMore();
    await vi.waitFor(() => expect(model.paginationIssue.value).toBe(true));
    await model.loadMore();
    expect(api.read.mock.calls.map(([, cursor]) => cursor)).toEqual([undefined, 'older', undefined, 'older']);
    expect(model.items.value.map(({ id }) => id)).toEqual(['another']);
    expect(model.paginationIssue.value).toBe(true);
  }
  finally {
    scope.stop();
  }
});
