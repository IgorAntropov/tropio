import { identityRequest } from './identity';
import type { operations } from './openapi';

export type OwnPoiStatistics = operations['getOwnPoiStatistics']['responses'][200]['content']['application/json'];

export const poiStatisticsApi = {
  get(poiId: string, signal: AbortSignal) {
    return identityRequest<OwnPoiStatistics>(`/me/pois/${encodeURIComponent(poiId)}/statistics`, { signal });
  },
};
