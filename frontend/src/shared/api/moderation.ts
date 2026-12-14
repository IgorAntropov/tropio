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
type ListQuery = NonNullable<operations['listAdminFeedEntryReports']['parameters']['query']>;
export type AdminFeedCommentReportSummary = Schemas['AdminFeedCommentReportSummary'];
export type AdminFeedCommentReportDetail = Schemas['AdminFeedCommentReportDetail'];
export type AdminFeedCommentReportDecisionInput = Schemas['AdminFeedCommentReportDecisionInput'];
export type AdminFeedReportStatus = NonNullable<ListQuery['status']>;
export type AdminFeedEntryReportSummary = Schemas['AdminFeedEntryReportSummary'];
export type AdminFeedEntryReportDetail = Schemas['AdminFeedEntryReportDetail'];
export type AdminFeedReportSummary = AdminFeedCommentReportSummary | AdminFeedEntryReportSummary;
export type AdminFeedReportDetail = AdminFeedCommentReportDetail | AdminFeedEntryReportDetail;
export type AdminTripReviewReportSummary = Schemas['AdminTripReviewReportSummary'];
export type AdminTripReviewReportDetail = Schemas['AdminTripReviewReportDetail'];
export type AdminTripReviewReportDecisionInput = Schemas['AdminTripReviewReportDecisionInput'];
export type AdminPoiCommentReportSummary = Schemas['AdminPoiCommentReportSummary'];
export type AdminPoiCommentReportDetail = Schemas['AdminPoiCommentReportDetail'];
export type AdminModerationReportSummary = AdminFeedReportSummary | AdminTripReviewReportSummary | AdminPoiCommentReportSummary;
export type AdminModerationReportDetail = AdminFeedReportDetail | AdminTripReviewReportDetail | AdminPoiCommentReportDetail;

function reportApi<Page, Detail, Decision extends AdminFeedCommentReportDecisionInput = AdminFeedCommentReportDecisionInput>(queue: string) {
  const detail = (id: string) => `${queue}/${encodeURIComponent(id)}`;

  return {
    list(query: ListQuery & { status: AdminFeedReportStatus }, signal: AbortSignal) {
      const params = new URLSearchParams({ status: query.status });
      if (query.q) {
        params.set('q', query.q);
      }
      if (query.limit !== undefined) {
        params.set('limit', String(query.limit));
      }
      if (query.cursor) {
        params.set('cursor', query.cursor);
      }
      return identityRequest<Page>(`${queue}?${params}`, { signal });
    },
    detail: (id: string, signal: AbortSignal) => identityRequest<Detail>(detail(id), { signal }),
    async decide(id: string, body: Decision, parentSignal: AbortSignal) {
      const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(30000)]);
      const revision = browserSession?.revision();
      const { csrf_token: csrf } = await identityApi.me(signal);
      signal.throwIfAborted();
      if (browserSession?.revision() !== revision) {
        throw new DOMException('Session changed', 'AbortError');
      }
      return identityRequest<Detail>(`${detail(id)}/decision`, {
        method: 'POST',
        body,
        csrf,
        signal,
      });
    },
  };
}

export const moderationApi = reportApi<Schemas['AdminFeedCommentReportPage'], AdminFeedCommentReportDetail>('/admin/feed-comment-reports');
export const entryModerationApi = reportApi<Schemas['AdminFeedEntryReportPage'], AdminFeedEntryReportDetail>('/admin/feed-entry-reports');
export const reviewModerationApi = reportApi<Schemas['AdminTripReviewReportPage'], AdminTripReviewReportDetail, AdminTripReviewReportDecisionInput>('/admin/trip-review-reports');
export const poiModerationApi = reportApi<Schemas['AdminPoiCommentReportPage'], AdminPoiCommentReportDetail>('/admin/poi-comment-reports');
