import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  shallowRef,
  watch,
} from 'vue';
import type { PoiDiscussionComment } from '@fsd/shared/api/poi-discussion';
import {
  poiCommentIssue,
  usePoiDiscussion,
} from './use-poi-discussion';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  like: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@fsd/shared/api', () => import('../../../shared/api/read-failure'));
vi.mock('@fsd/shared/api/poi-discussion', () => ({ poiDiscussionApi: api }));
vi.mock('vue', async original => ({
  ...await original<typeof import('vue')>(),
  onMounted: vi.fn(),
}));

const comment: PoiDiscussionComment = {
  id: 'comment-id',
  author: { id: 'author-id', display_name: 'Путешественник', avatar: null },
  text: 'Открытый вид на реку.',
  created_at: '2026-12-14T10:00:00Z',
  edited_at: null,
  can_edit: false,
  can_report: true,
};

const current = {
  items: [comment],
  next_cursor: 'older',
  position_revision_id: 'current-position',
  metrics: { likes: 1, comments: 1, liked: false },
};

beforeEach(() => vi.resetAllMocks());

it('clears comments and counters when next-page access is withdrawn', async () => {
  const unavailable = vi.fn();
  api.list.mockResolvedValueOnce(current).mockRejectedValue({ status: 404 });
  const scope = effectScope();
  try {
    const discussion = scope.run(() => usePoiDiscussion(() => ({ poiId: 'place-id', viewerId: 'reader-id' }), unavailable))!;
    await discussion.load();
    expect(discussion.items.value).toEqual([comment]);
    await discussion.loadMore();
    expect(discussion.items.value).toEqual([]);
    expect(discussion.page.value).toBeUndefined();
    expect(discussion.issue.value).toBe('unavailable');
    expect(await discussion.like(true)).toBe(false);
    expect(api.like).not.toHaveBeenCalled();
    await discussion.load();
    expect(unavailable).toHaveBeenCalledTimes(1);
  }
  finally {
    scope.stop();
  }
});

it('discards a late reaction and previously loaded permissions after switching account', async () => {
  const viewerId = shallowRef<string | null>('reader-id');
  const late = Promise.withResolvers<{ likes: number; comments: number; liked: boolean }>();
  api.list.mockResolvedValueOnce(current);
  api.like.mockReturnValueOnce(late.promise);
  const scope = effectScope();
  try {
    const discussion = scope.run(() => usePoiDiscussion(() => ({ poiId: 'place-id', viewerId: viewerId.value }), vi.fn()))!;
    await discussion.load();
    const pending = discussion.like(true);
    const command = api.like.mock.lastCall?.[2] as { position: string; signal: AbortSignal };
    expect(command.position).toBe(current.position_revision_id);
    viewerId.value = null;
    expect(command.signal.aborted).toBe(true);
    late.resolve({ likes: 2, comments: 1, liked: true });
    expect(await pending).toBe(false);
    expect(discussion.page.value).toBeUndefined();
  }
  finally {
    scope.stop();
  }
});

it('counts whole Unicode code points and rejects blank or malformed comments', () => {
  expect(poiCommentIssue('🏕'.repeat(500))).toBeUndefined();
  expect(poiCommentIssue('🏕'.repeat(501))).toBe('long');
  expect(poiCommentIssue(' \n ')).toBe('empty');
  expect(poiCommentIssue('текст\0')).toBe('invalid');
});

it('rechecks the place revision before showing a deep link to a comment at its new position', async () => {
  const commentId = shallowRef<string>();
  const added = { ...comment, id: 'relocated-comment' };
  const relocated = { ...current, items: [], position_revision_id: 'relocated-position' };
  const waiting = Promise.withResolvers<typeof relocated>();
  api.list.mockResolvedValueOnce(current).mockReturnValueOnce(waiting.promise);
  api.get.mockRejectedValueOnce({ status: 404 }).mockResolvedValueOnce(added);
  const scope = effectScope();
  try {
    const discussion = scope.run(() => usePoiDiscussion(() => ({ poiId: 'place-id', viewerId: null, commentId: commentId.value }), vi.fn()))!;
    await discussion.load();
    commentId.value = added.id;
    await vi.waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    expect(api.get).toHaveBeenNthCalledWith(1, 'place-id', added.id, current.position_revision_id, expect.any(AbortSignal));
    expect(discussion.items.value).toEqual([comment]);
    waiting.resolve(relocated);
    await vi.waitFor(() => expect(discussion.items.value).toEqual([added]));
    expect(api.get).toHaveBeenNthCalledWith(2, 'place-id', added.id, relocated.position_revision_id, expect.any(AbortSignal));

    const later = { ...relocated, position_revision_id: 'later-position' };
    const heldFocus = Promise.withResolvers<PoiDiscussionComment>();
    api.list.mockResolvedValueOnce(later);
    api.get.mockReturnValueOnce(heldFocus.promise);
    const mismatched = vi.fn();
    scope.run(() => watch(discussion.items, (items) => {
      if (discussion.position.value === later.position_revision_id && items.some(item => item.id === added.id)) {
        mismatched();
      }
    }, { flush: 'sync' }));
    await discussion.load();
    expect(discussion.items.value).toEqual([]);
    expect(mismatched).not.toHaveBeenCalled();
  }
  finally {
    scope.stop();
  }
});

it('keeps a confirmed deletion reflected after a transient list failure', async () => {
  api.list.mockResolvedValueOnce(current).mockRejectedValueOnce({ status: 503 });
  api.remove.mockResolvedValueOnce(undefined);
  const scope = effectScope();
  try {
    const discussion = scope.run(() => usePoiDiscussion(() => ({ poiId: 'place-id', viewerId: 'reader-id' }), vi.fn()))!;
    await discussion.load();
    expect(await discussion.remove(comment.id)).toBe(true);
    expect(discussion.items.value).toEqual([]);
    expect(discussion.page.value?.metrics.comments).toBe(0);
    expect(discussion.issue.value).toBe('initial');
  }
  finally {
    scope.stop();
  }
});
