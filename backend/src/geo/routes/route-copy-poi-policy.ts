import { BffProblem } from '../../http/bff-problem.js';
import type { PoiRow } from '../pois/poi-data.js';

type CopyPoi = Pick<PoiRow, 'deleted' | 'position_revision_id' | 'visibility' | 'moderation_status'
  | 'approved_position_revision_id' | 'author_user_id' | 'author_publicly_available'>;
type SourcePoi = CopyPoi & Pick<PoiRow, 'scope_trip_id'>;

export type CopyPoiDependency = { poi_id: string; position_revision_id: string | null };

export function canCopyRoutePoi(row: CopyPoi, actorId: string, revisionId: string): boolean {
  if (row.deleted || row.position_revision_id !== revisionId) {
    return false;
  }
  return (row.visibility === 'global' && row.author_publicly_available && row.moderation_status === 'approved'
    && row.approved_position_revision_id === revisionId)
  || (row.visibility === 'private' && row.author_user_id === actorId);
}

export function assertRouteCopyPois(
  dependencies: readonly CopyPoiDependency[], places: ReadonlyMap<string, CopyPoi>, actorId: string, blockedDayNumber?: number,
) {
  for (const { poi_id, position_revision_id } of dependencies) {
    const place = places.get(poi_id);
    if (!place || !position_revision_id || !canCopyRoutePoi(place, actorId, position_revision_id)) {
      throw new BffProblem('ROUTE_GEOMETRY_RESTRICTED', blockedDayNumber === undefined ? undefined : { blockedDayNumber });
    }
  }
}

export function selectTripCopyPois(
  selectedIds: readonly string[], places: ReadonlyMap<string, SourcePoi>, actorId: string, sourceTripId: string,
) {
  const copiedIds: string[] = [];
  let omittedPoiCount = 0;
  for (const poiId of selectedIds) {
    const place = places.get(poiId);
    if (!place || place.deleted) {
      continue;
    }
    if (canCopyRoutePoi(place, actorId, place.position_revision_id)) {
      copiedIds.push(poiId);
    }
    else if ((place.visibility === 'trip' && place.scope_trip_id === sourceTripId)
      || (place.visibility === 'global' && place.author_publicly_available && place.author_user_id === actorId)) {
      omittedPoiCount++;
    }
  }
  return { copiedIds, omittedPoiCount };
}
