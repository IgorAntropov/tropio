import {
  identityApi,
  identityRequest,
} from './identity';
import type { components } from './openapi';
import { browserSession } from './session-store';

type Schemas = components['schemas'];
export type AdminFeedCommentReportSummary = Schemas['AdminFeedCommentReportSummary'];
export type AdminFeedCommentReportDetail = Schemas['AdminFeedCommentReportDetail'];
export type AdminFeedCommentReportDecisionInput = Schemas['AdminFeedCommentReportDecisionInput'];
export type AdminFeedCommentReportStatus = 'pending' | 'resolved';

const queue = '/admin/feed-comment-reports';

function detail(id: string) {
  return `${queue}/${encodeURIComponent(id)}`;
}

export const moderationApi = {
  list(query: { status: AdminFeedCommentReportStatus; q: string; cursor?: string }, signal: AbortSignal) {
    const params = new URLSearchParams({ status: query.status });
    if (query.q) {
      params.set('q', query.q);
    }
    if (query.cursor) {
      params.set('cursor', query.cursor);
    }
    return identityRequest<Schemas['AdminFeedCommentReportPage']>(`${queue}?${params}`, { signal });
  },
  detail: (id: string, signal: AbortSignal) => identityRequest<AdminFeedCommentReportDetail>(detail(id), { signal }),
  async decide(id: string, body: AdminFeedCommentReportDecisionInput, parentSignal: AbortSignal) {
    const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(30000)]);
    const revision = browserSession?.revision();
    const { csrf_token: csrf } = await identityApi.me(signal);
    signal.throwIfAborted();
    if (browserSession?.revision() !== revision) {
      throw new DOMException('Session changed', 'AbortError');
    }
    return identityRequest<AdminFeedCommentReportDetail>(`${detail(id)}/decision`, {
      method: 'POST',
      body,
      csrf,
      signal,
    });
  },
};
