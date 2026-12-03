import {
  identityApi,
  identityRequest,
} from './identity';
import type {
  components,
  operations,
} from './openapi';
import { browserSession } from './session-store';

type Schemas = components['schemas'];
type Operation = operations['listFeed'];
type FeedPeopleQuery = NonNullable<operations['listFeedPeople']['parameters']['query']>;
export type FeedAudience = Schemas['FeedAudience'];
export type FeedPage = Operation['responses'][200]['content']['application/json'];
export type FeedPublication = FeedPage['items'][number];
export type FeedPost = Schemas['FeedPost'];
export type FeedPostInput = Schemas['FeedPostInput'];
export type FeedEntryKind = Schemas['FeedEntryKind'];
export type FeedComment = Schemas['FeedComment'];
export type FeedStoryFrame = Schemas['FeedStoryFrame'];
export type FeedStoryGroup = Schemas['FeedStoriesPage']['items'][number];
export type FeedMetrics = Schemas['FeedMetrics'];
export type FeedPeoplePage = Schemas['FeedPeoplePage'];

function queryPath(path: string, query: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value) {
      params.set(name, value);
    }
  }
  return params.size ? path + '?' + params.toString() : path;
}

async function change<Result>(
  path: string,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body?: object,
  key?: string,
  parentSignal?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(30000);
  const signal = parentSignal ? AbortSignal.any([parentSignal, timeout]) : timeout;
  const revision = browserSession?.revision();
  const { csrf_token: csrf } = await identityApi.me(signal);
  if (browserSession?.revision() !== revision) {
    throw new DOMException('Session changed', 'AbortError');
  }
  return identityRequest<Result>(path, {
    method,
    body,
    csrf,
    key,
    signal,
  });
}

function entry(kind: FeedEntryKind, id: string) {
  return '/feed/entries/' + kind + '/' + encodeURIComponent(id);
}

function comment(kind: FeedEntryKind, id: string, commentId: string) {
  return entry(kind, id) + '/comments/' + encodeURIComponent(commentId);
}

function resource(path: string, id: string) {
  return '/feed/' + path + '/' + encodeURIComponent(id);
}

function photoData(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new TypeError('Invalid photo'));
        return;
      }
      resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export const feedApi = {
  list(audience: FeedAudience, cursor: string | undefined, signal: AbortSignal, author?: string) {
    return identityRequest<FeedPage>(queryPath('/feed', { audience, cursor, author }), { signal });
  },
  people({ kind, q, cursor, sort, limit }: FeedPeopleQuery, signal: AbortSignal) {
    return identityRequest<FeedPeoplePage>(queryPath('/feed/people', {
      kind,
      q,
      cursor,
      sort,
      limit: limit?.toString(),
    }), { signal });
  },
  async uploadMedia(file: File, signal?: AbortSignal, key?: string) {
    const revision = browserSession?.revision();
    const data_base64 = await photoData(file);
    if (browserSession?.revision() !== revision) {
      throw new DOMException('Session changed', 'AbortError');
    }
    return change<Schemas['FeedMediaReceipt']>('/feed/media', 'POST', {
      content_type: file.type,
      data_base64,
    }, key, signal);
  },
  createPost: (input: FeedPostInput, key?: string) => change<FeedPost>('/feed/posts', 'POST', input, key),
  updatePost: (id: string, input: FeedPostInput) => change<FeedPost>(resource('posts', id), 'PATCH', input),
  deletePost: (id: string) => change<undefined>(resource('posts', id), 'DELETE'),
  view: (kind: FeedEntryKind, id: string) => change<FeedMetrics>(entry(kind, id) + '/views', 'POST'),
  setLike: (kind: FeedEntryKind, id: string, liked: boolean) =>
    change<FeedMetrics>(entry(kind, id) + '/like', liked ? 'PUT' : 'DELETE'),
  listComments: (kind: FeedEntryKind, id: string, cursor?: string, signal?: AbortSignal) =>
    identityRequest<Schemas['FeedCommentPage']>(queryPath(entry(kind, id) + '/comments', { cursor }), { signal }),
  createComment: (kind: FeedEntryKind, id: string, input: Schemas['FeedCommentInput'], key?: string) =>
    change<FeedComment>(entry(kind, id) + '/comments', 'POST', input, key),
  updateComment: (kind: FeedEntryKind, id: string, commentId: string, input: Schemas['FeedCommentEdit']) =>
    change<FeedComment>(comment(kind, id, commentId), 'PATCH', input),
  deleteComment: (kind: FeedEntryKind, id: string, commentId: string) =>
    change<undefined>(comment(kind, id, commentId), 'DELETE'),
  setCommentLike: (kind: FeedEntryKind, id: string, commentId: string, liked: boolean) =>
    change<Schemas['FeedCommentReaction']>(comment(kind, id, commentId) + '/like', liked ? 'PUT' : 'DELETE'),
  report: (kind: FeedEntryKind, id: string, input: Schemas['FeedReportInput']) =>
    change<undefined>(entry(kind, id) + '/reports', 'POST', input),
  reportComment: (kind: FeedEntryKind, id: string, commentId: string, input: Schemas['FeedCommentReportInput'], signal?: AbortSignal) =>
    change<undefined>(comment(kind, id, commentId) + '/reports', 'POST', input, undefined, signal),
  listStories: (audience: FeedAudience, signal?: AbortSignal) =>
    identityRequest<Schemas['FeedStoriesPage']>(queryPath('/feed/stories', { audience }), { signal }),
  createStories: (input: Schemas['FeedStoryInput'], key?: string) =>
    change<Schemas['FeedStoryBatch']>('/feed/stories', 'POST', input, key),
  deleteStory: (id: string) => change<undefined>(resource('stories', id), 'DELETE'),
  markStorySeen: (id: string) => change<undefined>(resource('stories', id) + '/seen', 'PUT'),
};
