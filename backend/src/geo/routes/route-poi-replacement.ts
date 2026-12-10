import { BffProblem } from '../../http/bff-problem.js';
import {
  lineDistance,
  validCoordinate,
} from '../providers/geometry.js';
import type {
  GeoProviders,
  LonLat,
  Preview,
} from '../providers/index.js';
import {
  buildFixedRouteTrack,
  samePosition,
  trackAttributesForLine,
} from './route-geometry.js';
import type {
  Dependency,
  RoutePoint,
  RouteTrack,
  Snapshot,
} from './route-store.js';

type Providers = Pick<GeoProviders, 'preview' | 'elevation'>;
type RouteIssue = NonNullable<NonNullable<BffProblem['details']>['routeConnection']>;
type TrackChange = { track_id: string; before: RouteTrack['geometry']; after: RouteTrack['geometry'] };

interface ReplacementTarget {
  poiId: string;
  position: LonLat;
  positionRevisionId: string;
}

interface RoutePoiReplacement {
  snapshot: Snapshot;
  points: Pick<RoutePoint, 'point_id' | 'name'>[];
  tracks: TrackChange[];
  issue?: RouteIssue;
}

function requestedPosition(point: RoutePoint): LonLat {
  return point.requested_position ?? point.position;
}

function changedPosition(point: RoutePoint, target: ReplacementTarget, snapped?: LonLat): RoutePoint {
  const updated = { ...point, poi_id: target.poiId };
  if (samePosition(requestedPosition(point), target.position)) {
    return updated;
  }
  if (snapped && !samePosition(snapped, target.position)) {
    return {
      ...updated,
      position: snapped,
      requested_position: target.position,
      snapped_position: snapped,
    };
  }
  return {
    ...updated,
    position: target.position,
    requested_position: undefined,
    snapped_position: undefined,
  };
}

function issueFor(track: RouteTrack, reason: RouteIssue['reason']): RouteIssue {
  return { start_point_id: track.start_point_id, end_point_id: track.end_point_id, reason };
}

async function previewTrack(
  providers: Providers, track: RouteTrack, start: RoutePoint, end: RoutePoint, signal?: AbortSignal,
): Promise<Preview | RouteIssue | undefined> {
  const { build_mode, transport_mode } = track;
  if (build_mode === 'verified' || transport_mode === 'ferry' || track.ferry) {
    return issueFor(track, 'unavailable');
  }
  if (samePosition(start.position, end.position)) {
    return issueFor(track, 'coincident_points');
  }
  if (build_mode === 'straight') {
    return undefined;
  }
  try {
    const preview = await providers.preview({
      from: start.position,
      to: end.position,
      build_mode,
      transport_mode,
      ...(signal ? { signal } : {}),
    });
    signal?.throwIfAborted();
    return preview.status === 'available' && preview.geometry && preview.geometry.length >= 2 && preview.provider && preview.graph_version
      ? preview
      : issueFor(track, 'unavailable');
  }
  catch (error) {
    signal?.throwIfAborted();
    if (error instanceof BffProblem && error.code === 'DEPENDENCY_UNAVAILABLE') {
      return issueFor(track, 'unavailable');
    }
    throw error;
  }
}

async function rebuildTrack(
  providers: Providers, track: RouteTrack, start: RoutePoint, end: RoutePoint, preview?: Preview, signal?: AbortSignal,
): Promise<RouteTrack | RouteIssue> {
  const { build_mode, transport_mode } = track;
  if (build_mode === 'verified' || transport_mode === 'ferry') {
    return issueFor(track, 'unavailable');
  }
  const fixedProviders: Providers = preview
    ? { preview: async () => preview, elevation: line => providers.elevation(line) }
    : providers;
  try {
    const rebuilt = await buildFixedRouteTrack(fixedProviders, start, end, { build_mode, transport_mode }, signal);
    signal?.throwIfAborted();
    if (lineDistance(rebuilt.geometry.coordinates) < 0.1) {
      return issueFor(track, 'coincident_points');
    }
    return {
      ...track,
      ...rebuilt,
      track_id: track.track_id,
      geometry_preserved: undefined,
      ...trackAttributesForLine(track, rebuilt.geometry.coordinates, rebuilt.transport_mode),
    };
  }
  catch (error) {
    signal?.throwIfAborted();
    if (error instanceof BffProblem && error.details?.routeConnection) {
      return error.details.routeConnection;
    }
    throw error;
  }
}

function resultingDependencies(
  source: Snapshot, points: RoutePoint[], rebuiltTrackCount: number, moved: ReadonlySet<string>, sourcePoiId: string, target: ReplacementTarget,
): Dependency[] {
  const targetDependency = { poi_id: target.poiId, position_revision_id: target.positionRevisionId };
  const anchoredPoiIds = new Set(source.dependencies.map(dependency => dependency.poi_id));
  anchoredPoiIds.add(target.poiId);
  const geometryIsRebuilt = rebuiltTrackCount === source.tracks.length && points.every(point =>
    moved.has(point.point_id) || (!!point.poi_id && anchoredPoiIds.has(point.poi_id) && samePosition(point.position, requestedPosition(point))));
  const current = source.dependencies.filter(dependency => !geometryIsRebuilt || dependency.poi_id !== sourcePoiId);
  const indexed = new Map([...current, targetDependency].map(dependency => [
    `${dependency.poi_id}:${dependency.position_revision_id}`, dependency,
  ]));
  return [...indexed.values()].sort((left, right) => left.poi_id.localeCompare(right.poi_id)
    || left.position_revision_id.localeCompare(right.position_revision_id));
}

export async function buildPoiReplacement(
  providers: Providers, source: Snapshot, sourcePoiId: string, target: ReplacementTarget, signal?: AbortSignal,
): Promise<RoutePoiReplacement> {
  signal?.throwIfAborted();
  const affected = source.points.filter(point => point.poi_id === sourcePoiId);
  const points = affected.map(point => ({ point_id: point.point_id, ...(point.name ? { name: point.name } : {}) }));
  if (!affected.length) {
    return { snapshot: source, points, tracks: [] };
  }
  const blocked = (issue: RouteIssue): RoutePoiReplacement => ({
    snapshot: source,
    points,
    tracks: [],
    issue,
  });
  const moved = new Set(affected.filter(point => !samePosition(requestedPosition(point), target.position)).map(point => point.point_id));
  const changedTracks = source.tracks.filter(track => moved.has(track.start_point_id) || moved.has(track.end_point_id));
  const oldPoints = new Map(source.points.map(point => [point.point_id, point]));
  const previews = new Map<string, Preview>();
  const snapped = new Map<string, LonLat>();
  for (const track of changedTracks) {
    signal?.throwIfAborted();
    const start = oldPoints.get(track.start_point_id);
    const end = oldPoints.get(track.end_point_id);
    if (!start || !end) {
      return blocked(issueFor(track, 'unavailable'));
    }
    const preview = await previewTrack(providers, track,
      moved.has(start.point_id) ? changedPosition(start, target) : start,
      moved.has(end.point_id) ? changedPosition(end, target) : end,
      signal);
    if (preview && 'start_point_id' in preview) {
      return blocked(preview);
    }
    if (!preview?.geometry) {
      continue;
    }
    previews.set(track.track_id, preview);
    for (const [point, [lon, lat]] of [[start, preview.geometry[0]!], [end, preview.geometry.at(-1)!]] as const) {
      const position = { lon, lat };
      if (!validCoordinate(position)) {
        return blocked(issueFor(track, 'unavailable'));
      }
      if (moved.has(point.point_id) && !snapped.has(point.point_id)) {
        snapped.set(point.point_id, position);
      }
    }
  }

  const replacedPoints = source.points.map(point => point.poi_id === sourcePoiId
    ? changedPosition(point, target, snapped.get(point.point_id))
    : point);
  const pointById = new Map(replacedPoints.map(point => [point.point_id, point]));
  const rebuilt = new Map<string, RouteTrack>();
  const changes: TrackChange[] = [];

  for (const track of changedTracks) {
    signal?.throwIfAborted();
    const start = pointById.get(track.start_point_id)!;
    const end = pointById.get(track.end_point_id)!;
    const replacement = await rebuildTrack(providers, track, start, end, previews.get(track.track_id), signal);
    if ('reason' in replacement) {
      return blocked(replacement);
    }
    rebuilt.set(track.track_id, replacement);
    changes.push({ track_id: track.track_id, before: track.geometry, after: replacement.geometry });
  }

  return {
    snapshot: {
      points: replacedPoints,
      tracks: source.tracks.map(track => rebuilt.get(track.track_id) ?? track),
      surfaces: source.surfaces.filter(surface => !rebuilt.has(surface.track_id)),
      dependencies: resultingDependencies(source, replacedPoints, rebuilt.size, moved, sourcePoiId, target),
    },
    points,
    tracks: changes,
  };
}
