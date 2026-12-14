import { identityRequest } from './identity';
import type { operations } from './openapi';

type ViewCounts = operations['listOwnPoiViewCounts']['responses'][200]['content']['application/json'];

export const poiViewsApi = {
  listOwn(ids: readonly string[], signal: AbortSignal) {
    const query = new URLSearchParams({ poi_ids: ids.join(',') });
    return identityRequest<ViewCounts>(`/me/poi-view-counts?${query}`, { signal });
  },
  record(id: string, csrf: string, signal: AbortSignal) {
    return identityRequest<undefined>(`/pois/${encodeURIComponent(id)}/views`, {
      method: 'POST',
      csrf,
      signal,
    });
  },
};
