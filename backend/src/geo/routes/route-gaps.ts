import { BffProblem } from '../../http/bff-problem.js';
import type { RouteMediaLink } from './route-media-store.js';
import type {
  RoutePoint,
  RouteTrack,
  Snapshot,
} from './route-store.js';

function hasPointData(point: RoutePoint, photos: ReadonlySet<string>) {
  return photos.has(point.point_id) || Boolean(point.name?.trim() || point.description?.trim() || point.poi_id
    || point.schedule_start_date || point.schedule_end_date || point.schedule_start_time || point.schedule_end_time || point.schedule_timezone);
}

export function deleteTrackFromSnapshot(source: Snapshot, trackId: string, media: readonly RouteMediaLink[]) {
  const removed = source.tracks.find(track => track.track_id === trackId);
  if (!removed) {
    throw new BffProblem('NOT_FOUND');
  }
  const tracks = source.tracks.filter(track => track.track_id !== trackId);
  const stillConnected = new Set(tracks.flatMap(track => [track.start_point_id, track.end_point_id]));
  const photos = new Set(media.filter(link => link.source === 'point').map(link => link.object_id));
  const candidate = new Set([removed.start_point_id, removed.end_point_id]);
  const removable = [source.points[0], source.points.at(-1)].filter((point): point is RoutePoint =>
    !!point && candidate.has(point.point_id) && !stillConnected.has(point.point_id) && !hasPointData(point, photos));
  const removedPointIds = new Set((source.points.length === 2 && removable.length === 2 ? removable.slice(1) : removable)
    .map(point => point.point_id));
  const snapshot = {
    ...source,
    tracks,
    points: source.points.filter(point => !removedPointIds.has(point.point_id)),
    surfaces: source.surfaces.filter(surface => surface.track_id !== trackId),
  };
  const gap = removedPointIds.size ? null : { start_point_id: removed.start_point_id, end_point_id: removed.end_point_id };
  return { snapshot, removedPointIds: [...removedPointIds], gap };
}

export function missingConnection(source: Snapshot, startId: string, finishId: string) {
  const index = source.points.findIndex(point => point.point_id === startId);
  const first = source.points[index];
  const last = source.points[index + 1];
  if (!first || last?.point_id !== finishId || source.tracks.some(track => track.start_point_id === startId)) {
    throw new BffProblem('INVALID_ROUTE_GAP');
  }
  const following = new Set(source.points.slice(index + 1).map(point => point.point_id));
  const laterTrack = source.tracks.findIndex(track => following.has(track.start_point_id));
  const insertion = laterTrack < 0 ? source.tracks.length : laterTrack;
  return { first, last, insertion };
}

export function insertGapConnection(source: Snapshot, insertion: number, track: RouteTrack): Snapshot {
  return { ...source, tracks: [...source.tracks.slice(0, insertion), track, ...source.tracks.slice(insertion)] };
}
