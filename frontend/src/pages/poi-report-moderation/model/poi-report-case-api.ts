import {
  identityApi,
  identityRequest,
  IdentityResponseError,
} from '@fsd/shared/api/identity';
import type { components } from '@fsd/shared/api/openapi';
import {
  browserSession,
  reportSessionFailure,
} from '@fsd/shared/api/session-store';

import type {
  CaseDetail,
  CasePage,
  Decision,
  Evidence,
  QueueQuery,
} from './poi-report-moderation';

type Schemas = components['schemas'];

const cases = '/poi-report-cases';
const casePath = (id: string) => `${cases}/${encodeURIComponent(id)}`;

function withQuery(path: string, query: Record<string, string | number | boolean | undefined>) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) {
      params.set(name, String(value));
    }
  }
  return params.size ? `${path}?${params}` : path;
}

function requestSignal(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
}

export const caseApi = {
  list(query: QueueQuery, signal: AbortSignal) {
    return identityRequest<CasePage>(withQuery(cases, query), { signal: requestSignal(signal) });
  },
  detail(id: string, cursor: string | undefined, signal: AbortSignal) {
    return identityRequest<CaseDetail>(withQuery(casePath(id), { reports_cursor: cursor }), { signal: requestSignal(signal) });
  },
  async decide(id: string, body: Decision, key: string, signal: AbortSignal) {
    const request = requestSignal(signal);
    const { csrf_token: csrf } = await identityApi.me(request);
    return identityRequest<Schemas['PoiReportDecisionReceipt']>(`${casePath(id)}/decisions`, {
      method: 'POST',
      body,
      csrf,
      key,
      signal: request,
    });
  },
  async view(id: string, mediaId: string, body: Evidence, signal: AbortSignal) {
    const request = requestSignal(signal);
    const { csrf_token: csrf } = await identityApi.me(request);
    const revision = browserSession?.revision();
    const response = await fetch(`/api/v1${casePath(id)}/evidence/photos/${encodeURIComponent(mediaId)}/view`, {
      method: 'POST',
      headers: { 'accept': 'image/webp, image/jpeg, image/png, application/problem+json', 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: request,
    });
    if (!response.ok) {
      const problem = await response.json().catch(() => null);
      const code = typeof problem?.code === 'string' ? problem.code : '';
      request.throwIfAborted();
      reportSessionFailure(response.status, code, revision);
      throw new IdentityResponseError(response.status, code);
    }
    const photo = await response.blob();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.type) || !photo.size) {
      throw new IdentityResponseError(502, 'UNEXPECTED_RESPONSE');
    }
    return photo;
  },
};

export function statusOf(error: unknown) {
  return error instanceof IdentityResponseError ? error.status : undefined;
}
