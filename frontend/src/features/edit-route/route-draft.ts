import type {
  Position,
  ReadableRouteDraft,
  ReplaceRouteDraft,
  RoutePoint,
  RouteTrackInput,
  RouteTrackPreview,
  Track,
  UpdatedRouteObjectText,
  UpdateRouteObjectText,
} from '@fsd/shared/api';

export type BuildMode = RouteTrackInput['build_mode'];
export type TransportMode = RouteTrackInput['transport_mode'];
export type Coordinates = [number, number][];
export type WorkingPoint = {
  point_id: string;
  position: Position;
  requested_position?: Position;
  name?: string;
  description?: string;
  poi_id?: string;
  schedule?: RoutePoint['schedule'] | null;
};
export type WorkingTrack = {
  track_id: string;
  start_point_id: string;
  end_point_id: string;
  transport_mode: Track['transport_mode'];
  build_mode: Track['build_mode'];
  coordinates: Coordinates;
  status?: 'ready' | 'needs_rebuild';
  geometry_preserved?: boolean;
  ferry?: Track['ferry'];
  rebuild_preserved_geometry?: true;
  distance_m?: number;
  ascent_m?: Track['ascent_m'];
  descent_m?: Track['descent_m'];
  elevation_profile?: Track['elevation_profile'];
  name?: string;
  description?: string;
  difficulty?: Track['difficulty'];
  surface_override?: Track['surface_override'];
  confirm_snap?: RouteTrackInput['confirm_snap'];
};
export type WorkingRoute = { points: WorkingPoint[]; tracks: WorkingTrack[] };
export type TrackPatch = Pick<WorkingTrack, 'build_mode' | 'transport_mode' | 'name' | 'description' | 'difficulty' | 'surface_override'>;
type RouteConnections = {
  points: readonly Pick<WorkingPoint, 'point_id'>[];
  tracks: readonly Pick<WorkingTrack, 'start_point_id' | 'end_point_id'>[];
};

export const emptyRoute: WorkingRoute = { points: [], tracks: [] };
const textFields = ['name', 'description'] as const;
const pendingTrackMetrics = {
  status: undefined,
  geometry_preserved: undefined,
  distance_m: undefined,
  ascent_m: undefined,
  descent_m: undefined,
  elevation_profile: undefined,
  confirm_snap: undefined,
  difficulty: undefined,
  surface_override: undefined,
};

export function samePosition(first: Position, second: Position) {
  return Math.abs(first.lon - second.lon) < 1e-10 && Math.abs(first.lat - second.lat) < 1e-10;
}

export function isRoutableTrack(track: Pick<WorkingTrack, 'build_mode' | 'transport_mode'>): track is {
  build_mode: BuildMode;
  transport_mode: TransportMode;
} {
  return track.build_mode !== 'verified' && track.transport_mode !== 'ferry';
}

export function routeGaps({ points, tracks }: RouteConnections) {
  const endByStart = new Map(tracks.map(track => [track.start_point_id, track.end_point_id]));
  return points.slice(1).flatMap(({ point_id: endPointId }, index) => {
    const startPointId = points[index]!.point_id;
    return endByStart.get(startPointId) === endPointId ? [] : [{ startPointId, endPointId }];
  });
}

function trackLine(points: WorkingPoint[], { start_point_id, end_point_id }: WorkingTrack) {
  const start = points.find(point => point.point_id === start_point_id)!;
  const end = points.find(point => point.point_id === end_point_id)!;
  return line(start.position, end.position);
}

function line(start: Position, finish: Position): Coordinates {
  return [[start.lon, start.lat], [finish.lon, finish.lat]];
}

function provisionalTrack(id: string, from: WorkingPoint, to: WorkingPoint, build_mode: BuildMode, transport_mode: TransportMode): WorkingTrack {
  return {
    track_id: id,
    start_point_id: from.point_id,
    end_point_id: to.point_id,
    build_mode,
    transport_mode,
    coordinates: line(from.position, to.position),
  };
}

export function addPoint(route: WorkingRoute, position: Position, id: string, trackId: string,
  buildMode: BuildMode, transportMode: TransportMode): WorkingRoute {
  const point = { point_id: id, position };
  const previous = route.points.at(-1);
  return {
    points: [...route.points, point],
    tracks: previous ? [...route.tracks, provisionalTrack(trackId, previous, point, buildMode, transportMode)] : [],
  };
}

export function movePoint(route: WorkingRoute, pointId: string, position: Position): WorkingRoute {
  const index = route.points.findIndex(point => point.point_id === pointId);
  const point = route.points[index];
  if (!point || samePosition(point.position, position)) {
    return route;
  }
  const points = route.points.map((item, order) => order === index
    ? {
        ...item,
        position,
        requested_position: undefined,
        poi_id: undefined,
      }
    : item);
  const tracks = route.tracks.map(track => track.start_point_id === pointId || track.end_point_id === pointId
    ? {
        ...track,
        ...pendingTrackMetrics,
        coordinates: trackLine(points, track),
      }
    : track);
  return { points, tracks };
}

export function removePoint(route: WorkingRoute, pointId: string, trackId: string): WorkingRoute {
  const index = route.points.findIndex(point => point.point_id === pointId);
  if (index < 0) {
    return route;
  }
  const points = route.points.filter(point => point.point_id !== pointId);
  const previous = route.tracks.find(track => track.end_point_id === pointId);
  const next = route.tracks.find(track => track.start_point_id === pointId);
  if (previous && next && !isRoutableTrack(previous)) {
    return route;
  }
  const joint = previous && next && isRoutableTrack(previous)
    ? provisionalTrack(trackId, points[index - 1]!, points[index]!, previous.build_mode, previous.transport_mode)
    : undefined;
  const tracks = route.tracks.flatMap((track) => {
    if (track === previous) {
      return joint ? [joint] : [];
    }
    return track === next ? [] : [track];
  });
  return { points, tracks };
}

export function updateTrack(route: WorkingRoute, trackId: string, patch: TrackPatch, rebuildPreserved = false): WorkingRoute {
  const tracks = route.tracks.map((track) => {
    if (track.track_id !== trackId) {
      return track;
    }
    const rebuild = rebuildPreserved && track.geometry_preserved;
    const changedSettings = track.build_mode !== patch.build_mode || track.transport_mode !== patch.transport_mode;
    const changesGeometry = rebuild || (changedSettings && !track.geometry_preserved);
    return {
      ...track,
      ...patch,
      ...(track.transport_mode !== patch.transport_mode ? { difficulty: undefined } : {}),
      ...(changesGeometry
        ? {
            ...pendingTrackMetrics,
            ...(rebuild ? { rebuild_preserved_geometry: true as const } : {}),
            coordinates: trackLine(route.points, track),
          }
        : {}),
    };
  });
  return { ...route, tracks };
}

export function fromServer(route: ReadableRouteDraft): WorkingRoute {
  return {
    points: route.points.map(point => ({ ...point })),
    tracks: route.tracks.map(track => ({ ...track, coordinates: track.geometry.coordinates as Coordinates })),
  };
}

export function routeTextChanges(
  confirmed: ReadableRouteDraft, next: WorkingRoute, target: UpdateRouteObjectText['target'],
): UpdateRouteObjectText['changes'] | null {
  const objectIn = (route: ReadableRouteDraft | WorkingRoute) => target.kind === 'point'
    ? route.points.find(point => point.point_id === target.id)
    : route.tracks.find(track => track.track_id === target.id);
  const previous = objectIn(confirmed);
  const edited = objectIn(next);
  if (!previous || !edited) {
    return null;
  }
  const changes: UpdateRouteObjectText['changes'] = {};
  for (const field of textFields) {
    const value = edited[field];
    if (value !== undefined && value !== (previous[field] ?? '')) {
      changes[field] = value;
    }
  }
  if ('schedule' in edited && edited.schedule !== undefined) {
    const before = 'schedule' in previous ? previous.schedule : undefined;
    const after = edited.schedule;
    if (before?.local_date !== after?.local_date || before?.local_time !== after?.local_time || before?.timezone !== after?.timezone) {
      changes.schedule = after;
    }
  }
  if ('track_id' in previous && 'track_id' in edited) {
    const { difficulty, surface_override } = edited;
    if (difficulty !== undefined && difficulty !== (previous.difficulty ?? null)) {
      changes.difficulty = difficulty;
    }
    if (surface_override !== undefined && surface_override !== (previous.surface_override ?? null)) {
      changes.surface_override = surface_override;
    }
  }
  return changes;
}

export function applySavedText(route: ReadableRouteDraft, savedText: UpdatedRouteObjectText): ReadableRouteDraft {
  const { route_revision_id, target, changes } = savedText;
  function update<T extends { name?: string; description?: string }>(object: T): T {
    const next = { ...object };
    if (changes.name === null) {
      delete next.name;
    }
    else if (changes.name !== undefined) {
      next.name = changes.name;
    }
    if (changes.description === null) {
      delete next.description;
    }
    else if (changes.description !== undefined) {
      next.description = changes.description;
    }
    return next;
  }
  function updatePoint(point: RoutePoint) {
    const next = update(point);
    if (changes.schedule === null) {
      delete next.schedule;
    }
    else if (changes.schedule !== undefined) {
      next.schedule = changes.schedule;
    }
    return next;
  }
  return {
    ...route,
    route_revision_id,
    ...(target.kind === 'point'
      ? { points: route.points.map(point => point.point_id === target.id ? updatePoint(point) : point) }
      : {
          tracks: route.tracks.map(track => track.track_id === target.id
            ? {
                ...update(track),
                ...(changes.difficulty === undefined ? {} : { difficulty: changes.difficulty }),
                ...(changes.surface_override === undefined ? {} : { surface_override: changes.surface_override }),
              }
            : track),
        }),
  };
}

export function draftType(route: WorkingRoute): WorkingTrack['transport_mode'] | 'combined' | null {
  const modes = new Set(route.tracks.map(track => track.transport_mode));
  return modes.size > 1 ? 'combined' : modes.values().next().value ?? null;
}

export function toReplaceCommand(route: WorkingRoute, saved: ReadableRouteDraft | null): ReplaceRouteDraft {
  const pointIds = new Set(saved?.points.map(point => point.point_id));
  const trackIds = new Set(saved?.tracks.map(track => track.track_id));
  const pointIndices = routeGaps(route).length
    ? new Map(route.points.map((point, index) => [point.point_id, index]))
    : undefined;
  return {
    route_revision_id: saved?.route_revision_id ?? null,
    ...(pointIndices ? { allow_gaps: true } : {}),
    points: route.points.map(point => ({
      ...(pointIds.has(point.point_id) ? { point_id: point.point_id } : {}),
      position: point.position,
      ...(point.name === undefined ? {} : { name: point.name }),
      ...(point.description === undefined ? {} : { description: point.description }),
      ...(point.poi_id ? { poi_id: point.poi_id } : {}),
      ...(point.schedule === undefined ? {} : { schedule: point.schedule }),
    })),
    tracks: route.tracks.map((track) => {
      if (!isRoutableTrack(track)) {
        throw new Error('Для изменения маршрута с паромом нужен новый расчёт.');
      }
      return {
        ...(trackIds.has(track.track_id) ? { track_id: track.track_id } : {}),
        ...(pointIndices ? { start_point_index: pointIndices.get(track.start_point_id) } : {}),
        build_mode: track.build_mode,
        transport_mode: track.transport_mode,
        ...(track.name === undefined ? {} : { name: track.name }),
        ...(track.description === undefined ? {} : { description: track.description }),
        ...(track.confirm_snap ? { confirm_snap: track.confirm_snap } : {}),
        ...(track.rebuild_preserved_geometry && trackIds.has(track.track_id) ? { rebuild_preserved_geometry: true as const } : {}),
      };
    }),
  };
}

export function applyPreview(route: WorkingRoute, index: number, preview: RouteTrackPreview): WorkingRoute {
  const { from, to, graph_version, geometry, distance_m } = preview;
  const tracks = [...route.tracks];
  const track = tracks[index];
  if (!track || !geometry || !from.snapped || !to.snapped || !graph_version) {
    return route;
  }
  tracks[index] = {
    ...track,
    coordinates: geometry as Coordinates,
    distance_m: distance_m ?? undefined,
    confirm_snap: { from: from.snapped, to: to.snapped, graph_version },
  };
  return { ...route, tracks };
}
