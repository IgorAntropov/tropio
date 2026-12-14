import {
  identityApi,
  identityRequest,
} from './identity';
import type { components } from './openapi';
import { browserSession } from './session-store';

type Schemas = components['schemas'];
export type PoiDiscussionComment = Schemas['PoiDiscussionComment'];
export type PoiDiscussionMetrics = Schemas['PoiDiscussionMetrics'];
export type PoiDiscussionPage = Schemas['PoiDiscussionPage'];

const place = (id: string) => `/pois/${encodeURIComponent(id)}`;
const comments = (id: string) => `${place(id)}/comments`;
const comment = (id: string, commentId: string) => `${comments(id)}/${encodeURIComponent(commentId)}`;

type Command = { position: string; signal: AbortSignal; key?: string };

async function write<T>(path: string, method: 'PUT' | 'POST' | 'PATCH' | 'DELETE', command: Command, body?: object) {
  const signal = AbortSignal.any([command.signal, AbortSignal.timeout(20_000)]);
  const revision = browserSession?.revision();
  const { csrf_token: csrf } = await identityApi.me(signal);
  signal.throwIfAborted();
  if (browserSession?.revision() !== revision) {
    throw new DOMException('Session changed', 'AbortError');
  }
  const query = new URLSearchParams({ position_revision_id: command.position });
  return identityRequest<T>(`${path}?${query}`, {
    method,
    body,
    csrf,
    key: command.key,
    signal,
  });
}

export const poiDiscussionApi = {
  list(id: string, signal: AbortSignal, cursor?: string) {
    const query = cursor ? `?${new URLSearchParams({ cursor })}` : '';
    return identityRequest<PoiDiscussionPage>(`${place(id)}/discussion${query}`, { signal });
  },
  get(id: string, commentId: string, position: string, signal: AbortSignal) {
    const query = new URLSearchParams({ position_revision_id: position });
    return identityRequest<PoiDiscussionComment>(`${comment(id, commentId)}?${query}`, { signal });
  },
  like: (id: string, liked: boolean, command: Command) =>
    write<PoiDiscussionMetrics>(`${place(id)}/like`, liked ? 'PUT' : 'DELETE', command),
  create: (id: string, text: string, command: Command & { key: string }) =>
    write<PoiDiscussionComment>(comments(id), 'POST', command, { text }),
  edit: (id: string, commentId: string, text: string, command: Command) =>
    write<PoiDiscussionComment>(comment(id, commentId), 'PATCH', command, { text }),
  remove: (id: string, commentId: string, command: Command) =>
    write<undefined>(comment(id, commentId), 'DELETE', command),
  report: (id: string, commentId: string, reason: string, command: Command & { key: string }) =>
    write<Schemas['PoiCommentReportReceipt']>(`${comment(id, commentId)}/reports`, 'POST', command, { reason }),
};
