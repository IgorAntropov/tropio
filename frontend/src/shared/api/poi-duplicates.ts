import {
  identityApi,
  identityRequest,
} from './identity';
import type {
  components,
  operations,
} from './openapi';

type Schemas = components['schemas'];

export type CreatePoiDuplicateReport = Schemas['CreatePoiDuplicateReport'];
export type PoiDuplicateReportReceipt = Schemas['PoiDuplicateReportReceipt'];
export type PoiDuplicateReportStatus = Schemas['PoiDuplicateReportStatus'];
export type PoiDuplicateCaseState = Schemas['PoiDuplicateCaseState'];
export type PoiDuplicateCaseDetail = Schemas['PoiDuplicateCaseDetail'];
export type PoiDuplicateCasePage = Schemas['PoiDuplicateCasePage'];
export type DecidePoiDuplicateCase = Schemas['DecidePoiDuplicateCase'];

const reports = '/poi-duplicate-reports';
const cases = '/poi-duplicate-cases';

function withQuery(path: string, query: Record<string, string | number | undefined> = {}) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) {
      params.set(name, String(value));
    }
  }
  return params.size ? `${path}?${params}` : path;
}

async function submit<T>(path: string, body: object, key: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(20_000);
  const request = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const { csrf_token: csrf } = await identityApi.me(request);
  return identityRequest<T>(path, {
    method: 'POST',
    body,
    csrf,
    key,
    signal: request,
  });
}

export const poiDuplicatesApi = {
  createReport: (body: CreatePoiDuplicateReport, key: string, signal?: AbortSignal) =>
    submit<PoiDuplicateReportReceipt>(reports, body, key, signal),
  getReport: (id: string, signal?: AbortSignal) =>
    identityRequest<PoiDuplicateReportStatus>(`${reports}/${encodeURIComponent(id)}`, { signal }),
  listCases: (query?: operations['listPoiDuplicateCases']['parameters']['query'], signal?: AbortSignal) =>
    identityRequest<PoiDuplicateCasePage>(withQuery(cases, query), { signal }),
  getCase: (id: string, query?: operations['getPoiDuplicateCase']['parameters']['query'], signal?: AbortSignal) =>
    identityRequest<PoiDuplicateCaseDetail>(withQuery(`${cases}/${encodeURIComponent(id)}`, query), { signal }),
  decideCase: (id: string, body: DecidePoiDuplicateCase, key: string, signal?: AbortSignal) =>
    submit<Schemas['PoiDuplicateDecisionReceipt']>(`${cases}/${encodeURIComponent(id)}/decisions`, body, key, signal),
};
