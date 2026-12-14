import type { operations } from './openapi';

type CountOperation = 'getPoiSaveCount' | 'getPoiTripUseCount';
type CountResponse<Name extends CountOperation> = operations[Name]['responses'][200]['content']['application/json'];

function readCount<Name extends CountOperation>(id: string, route: 'save-count' | 'trip-use-count', signal: AbortSignal) {
  return $fetch<CountResponse<Name>>(`/api/v1/pois/${encodeURIComponent(id)}/${route}`, {
    cache: 'no-store',
    credentials: 'omit',
    retry: 0,
    signal,
  });
}

export const poiPublicCountsApi = {
  async saves(id: string, signal: AbortSignal) {
    const result = await readCount<'getPoiSaveCount'>(id, 'save-count', signal);
    return result.saved_count_floor;
  },
  async tripUses(id: string, signal: AbortSignal) {
    const result = await readCount<'getPoiTripUseCount'>(id, 'trip-use-count', signal);
    return result.trip_use_count_floor;
  },
};
