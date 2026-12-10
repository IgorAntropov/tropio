import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import type {
  GeoLine,
  GeoProviders,
  LonLat,
} from '../providers/index.js';
import type { TrackInput } from './route-input.js';
import {
  lineDistance,
  lineGeoJsonSql,
  pointWkt,
} from './route-store.js';
import { homogeneousSurface } from './route-track-attributes.js';
import type {
  RoutePoint,
  RouteTrack,
  SaveOperation,
  Snapshot,
  Surface,
} from './route-store.js';

type RouteProviders = Pick<GeoProviders, 'preview' | 'elevation'>;

export function samePosition(first: LonLat, second: LonLat): boolean {
  return Math.abs(first.lon - second.lon) < 1e-10 && Math.abs(first.lat - second.lat) < 1e-10;
}

function matchesPolyline6Endpoint(fixed: LonLat, routed: LonLat): boolean {
  const roundingTolerance = 0.0000005 + 1e-10;
  return Math.abs(fixed.lon - routed.lon) <= roundingTolerance && Math.abs(fixed.lat - routed.lat) <= roundingTolerance;
}

function coordinate({ lon, lat }: LonLat): [number, number] {
  return [lon, lat];
}

function position(value: number[] | undefined): LonLat {
  const [lon, lat] = value ?? [];
  if (typeof lon !== 'number' || !Number.isFinite(lon) || lon < -180 || lon > 180
    || typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return { lon, lat };
}

function requested(point: RoutePoint): LonLat {
  return point.requested_position ?? point.position;
}

function matchingGeometry(line: GeoLine, from: LonLat, to: LonLat): boolean {
  return line.length >= 2 && samePosition(from, position(line[0])) && samePosition(to, position(line.at(-1)));
}

function exactEndpoints(line: GeoLine, from: LonLat, to: LonLat): GeoLine {
  return [coordinate(from), ...line.slice(1, -1), coordinate(to)];
}

export function trackAttributesForLine(old: RouteTrack | undefined, line: GeoLine, transport: RouteTrack['transport_mode']) {
  const previous = old?.geometry.coordinates;
  const sameLine = previous?.length === line.length && previous.every(([lon, lat], index) =>
    lon === line[index]?.[0] && lat === line[index]?.[1]);
  return {
    difficulty: sameLine && old?.transport_mode === transport ? old.difficulty : undefined,
    surface_override: sameLine ? old?.surface_override : undefined,
  };
}

function previousShape(old: RouteTrack, first: RoutePoint, last: RoutePoint,
  oldFirst: RoutePoint | undefined, oldLast: RoutePoint | undefined): boolean {
  return old.status === 'ready' && old.start_point_id === first.point_id && old.end_point_id === last.point_id
    && !!oldFirst && !!oldLast && samePosition(requested(oldFirst), requested(first))
    && samePosition(requested(oldLast), requested(last))
    && matchingGeometry(old.geometry.coordinates, oldFirst.position, oldLast.position);
}

type ConnectionReason = 'coincident_points' | 'snap_required' | 'unavailable';

function connectionDetails(firstId: string, lastId: string, reason: ConnectionReason) {
  return { routeConnection: { start_point_id: firstId, end_point_id: lastId, reason } };
}

async function fixedRoadCandidate(
  providers: RouteProviders, first: RoutePoint, last: RoutePoint, transportMode: TrackInput['transport_mode'],
  failureCode: 'ROUTE_REORDER_CONNECTION_UNAVAILABLE' | 'ROUTE_GAP_CONNECTION_UNAVAILABLE', signal?: AbortSignal,
) {
  const details = (reason: ConnectionReason) => connectionDetails(first.point_id, last.point_id, reason);
  try {
    const preview = await providers.preview({
      from: first.position,
      to: last.position,
      build_mode: 'automatic',
      transport_mode: transportMode,
      ...(signal ? { signal } : {}),
    });
    if (preview.status !== 'available' || !preview.geometry || preview.geometry.length < 2
      || !preview.provider || !preview.graph_version) {
      throw new BffProblem(failureCode, details('unavailable'));
    }

    const from = position(preview.geometry[0]);
    const to = position(preview.geometry.at(-1));
    if (!matchesPolyline6Endpoint(first.position, from) || !matchesPolyline6Endpoint(last.position, to)) {
      throw new BffProblem(failureCode, details('snap_required'));
    }
    return {
      line: exactEndpoints(preview.geometry, first.position, last.position),
      provider: preview.provider,
      version: preview.graph_version,
      duration: preview.duration_s,
    };
  }
  catch (error) {
    if (error instanceof BffProblem && error.code === 'DEPENDENCY_UNAVAILABLE') {
      throw new BffProblem(error.code, { ...error.details, ...details('unavailable') });
    }
    throw error;
  }
}

function preserveRoundedEndpoint(point: RoutePoint, prior: RoutePoint | undefined, routed: LonLat): LonLat {
  return prior && samePosition(requested(prior), requested(point)) && matchesPolyline6Endpoint(prior.position, routed)
    ? prior.position
    : routed;
}

interface Candidate {
  line: GeoLine;
  provider: string | null;
  version: string | null;
  duration: number | null;
  retained: boolean;
}

interface TrackPlan {
  first: RoutePoint;
  last: RoutePoint;
  input: TrackInput;
  old?: RouteTrack;
  candidate?: Candidate;
}

function retainGeometry(track: RouteTrack): Candidate {
  return {
    line: track.geometry.coordinates,
    provider: track.routing_provider ?? null,
    version: track.route_source_version ?? null,
    duration: track.estimated_duration_s ?? null,
    retained: true,
  };
}

async function prepareAutomatic(providers: RouteProviders, plan: TrackPlan,
  previousPoints: ReadonlyMap<string, RoutePoint>): Promise<Candidate | undefined> {
  const { input, first, last, old } = plan;
  const oldFirst = previousPoints.get(first.point_id);
  const oldLast = previousPoints.get(last.point_id);
  if (old && !old.geometry_preserved && input.build_mode === old.build_mode && input.transport_mode === old.transport_mode
    && previousShape(old, first, last, oldFirst, oldLast)) {
    return retainGeometry(old);
  }

  const preview = await providers.preview({
    from: requested(first),
    to: requested(last),
    build_mode: 'automatic',
    transport_mode: input.transport_mode,
  });
  const confirmation = input.confirm_snap;
  if (preview.status !== 'available' || !preview.geometry || preview.geometry.length < 2
    || !preview.provider || !preview.graph_version) {
    if (old && !old.geometry_preserved && !confirmation) {
      return;
    }
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }

  const from = position(preview.geometry[0]);
  const to = position(preview.geometry.at(-1));
  if (confirmation
    ? confirmation.graph_version !== preview.graph_version
    || !samePosition(from, confirmation.from) || !samePosition(to, confirmation.to)
    : !samePosition(from, requested(first)) || !samePosition(to, requested(last))) {
    throw new BffProblem('SNAP_CONFIRMATION_REQUIRED');
  }
  return {
    line: exactEndpoints(preview.geometry, preserveRoundedEndpoint(first, oldFirst, from), preserveRoundedEndpoint(last, oldLast, to)),
    provider: preview.provider,
    version: preview.graph_version,
    duration: preview.duration_s,
    retained: false,
  };
}

function reconcile(plan: TrackPlan, waypointPositions: Map<string, LonLat>) {
  const { candidate, first, last, input, old } = plan;
  if (!candidate) {
    return;
  }
  const from = position(candidate.line[0]);
  const to = position(candidate.line.at(-1));
  const previousFrom = waypointPositions.get(first.point_id);
  const previousTo = waypointPositions.get(last.point_id);
  if ((previousFrom && !samePosition(previousFrom, from)) || (previousTo && !samePosition(previousTo, to))) {
    if (!old || old.geometry_preserved || input.confirm_snap) {
      throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
    }
    plan.candidate = undefined;
    return;
  }
  waypointPositions.set(first.point_id, previousFrom ?? from);
  waypointPositions.set(last.point_id, previousTo ?? to);
}

function applyWaypointPosition(point: RoutePoint, proposed: LonLat | undefined): void {
  const original = requested(point);
  point.position = proposed ?? original;
  if (!samePosition(point.position, original)) {
    point.requested_position = original;
    point.snapped_position = point.position;
  }
  else {
    point.requested_position = undefined;
    point.snapped_position = undefined;
  }
}

async function elevationValues(providers: Pick<RouteProviders, 'elevation'>, geometry: GeoLine, enabled: boolean) {
  const elevation = enabled ? await providers.elevation(geometry) : null;
  return {
    ascent_m: elevation?.ascent_m ?? null,
    descent_m: elevation?.descent_m ?? null,
    min_elevation_m: elevation?.min_elevation_m ?? null,
    max_elevation_m: elevation?.max_elevation_m ?? null,
    elevation_profile: elevation,
  };
}

export async function buildFixedRouteTrack(
  providers: RouteProviders, first: RoutePoint, last: RoutePoint,
  input: Pick<TrackInput, 'build_mode' | 'transport_mode' | 'name' | 'description'>, signal?: AbortSignal,
  operation: 'reorder' | 'connect-gap' = 'reorder',
): Promise<RouteTrack> {
  const failureCode = operation === 'connect-gap' ? 'ROUTE_GAP_CONNECTION_UNAVAILABLE' : 'ROUTE_REORDER_CONNECTION_UNAVAILABLE';
  if (samePosition(first.position, last.position)) {
    throw new BffProblem(failureCode, connectionDetails(first.point_id, last.point_id, 'coincident_points'));
  }
  const candidate = input.build_mode === 'automatic'
    ? await fixedRoadCandidate(providers, first, last, input.transport_mode, failureCode, signal)
    : undefined;
  signal?.throwIfAborted();
  const line = candidate?.line ?? [coordinate(first.position), coordinate(last.position)];
  return {
    ...input,
    track_id: randomUUID(),
    start_point_id: first.point_id,
    end_point_id: last.point_id,
    geometry: { type: 'LineString', coordinates: line },
    status: 'ready',
    distance_m: 0,
    routing_provider: candidate?.provider ?? null,
    route_source_version: candidate?.version ?? null,
    estimated_duration_s: candidate?.duration == null ? null : Math.round(candidate.duration),
    ...await elevationValues(providers, line, true),
  };
}

function editedText(value: string | undefined, previous: string | undefined): string | undefined {
  return value === undefined ? previous : value || undefined;
}

export function updatePointText(point: RoutePoint, edit: { name?: string; description?: string }) {
  point.name = editedText(edit.name, point.name);
  point.description = editedText(edit.description, point.description);
}

export async function buildRouteTracks(providers: RouteProviders, points: RoutePoint[], tracks: TrackInput[], previous: Snapshot) {
  const previousPoints = new Map(previous.points.map(point => [point.point_id, point]));
  const plans = tracks.map((input, index): TrackPlan => {
    const start = input.start_point_index ?? index;
    const first = points[start];
    const last = points[start + 1];
    if (!first || !last) {
      throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
    }
    const old = input.track_id ? previous.tracks.find(track => track.track_id === input.track_id) : undefined;
    if ((input.track_id && !old) || (input.rebuild_preserved_geometry && !old?.geometry_preserved)) {
      throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
    }
    return {
      first,
      last,
      input,
      old,
    };
  });

  for (const plan of plans) {
    const { old, input, first, last } = plan;
    if (old?.geometry_preserved && !input.rebuild_preserved_geometry && !input.confirm_snap
      && previousShape(old, first, last, previousPoints.get(first.point_id), previousPoints.get(last.point_id))) {
      plan.candidate = retainGeometry(old);
    }
    else if (input.build_mode === 'automatic') {
      plan.candidate = await prepareAutomatic(providers, plan, previousPoints);
    }
  }
  const waypointPositions = new Map<string, LonLat>();
  for (const plan of plans.filter(plan => plan.candidate?.retained)) {
    reconcile(plan, waypointPositions);
  }
  for (const plan of plans.filter(plan => !plan.candidate?.retained)) {
    reconcile(plan, waypointPositions);
  }
  for (const { old, input, candidate, first, last } of plans) {
    if (old?.geometry_preserved && input.build_mode === 'straight' && !candidate) {
      for (const point of [first, last]) {
        const prior = previousPoints.get(point.point_id);
        if (prior && !waypointPositions.has(point.point_id) && samePosition(requested(prior), requested(point))) {
          waypointPositions.set(point.point_id, prior.position);
        }
      }
    }
  }
  const connected = new Set(plans.flatMap(({ first, last }) => [first.point_id, last.point_id]));
  for (const point of points) {
    const prior = previousPoints.get(point.point_id);
    if (!connected.has(point.point_id) && prior && samePosition(requested(prior), requested(point))) {
      waypointPositions.set(point.point_id, prior.position);
    }
    applyWaypointPosition(point, waypointPositions.get(point.point_id));
  }

  const result: RouteTrack[] = [];
  const retainedTrackIds = new Set<string>();
  for (const { input, first, last, old, candidate } of plans) {
    if (samePosition(first.position, last.position)) {
      throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
    }
    const retained = old && (candidate?.retained || (!input.rebuild_preserved_geometry && input.build_mode === 'straight' && old.build_mode === 'straight'
      && input.transport_mode === old.transport_mode && old.status === 'ready'
      && first.point_id === old.start_point_id && last.point_id === old.end_point_id
      && matchingGeometry(old.geometry.coordinates, first.position, last.position)));
    if (retained) {
      retainedTrackIds.add(old.track_id);
      result.push({
        ...old,
        build_mode: input.build_mode,
        transport_mode: input.transport_mode,
        difficulty: input.transport_mode === old.transport_mode ? old.difficulty : undefined,
        estimated_duration_s: input.transport_mode === old.transport_mode ? old.estimated_duration_s : null,
        name: editedText(input.name, old.name),
        description: editedText(input.description, old.description),
      });
      continue;
    }
    const line = candidate
      ? exactEndpoints(candidate.line, first.position, last.position)
      : [coordinate(first.position), coordinate(last.position)];
    const ready = input.build_mode === 'straight' || !!candidate;
    const track: RouteTrack = {
      ...old,
      track_id: old?.track_id ?? randomUUID(),
      start_point_id: first.point_id,
      end_point_id: last.point_id,
      geometry: { type: 'LineString', coordinates: line },
      geometry_preserved: undefined,
      status: ready ? 'ready' : 'needs_rebuild',
      build_mode: input.build_mode,
      transport_mode: input.transport_mode,
      distance_m: 0,
      estimated_duration_s: candidate?.duration == null ? null : Math.round(candidate.duration),
      routing_provider: candidate?.provider ?? null,
      route_source_version: candidate?.version ?? null,
      name: editedText(input.name, old?.name),
      description: editedText(input.description, old?.description),
      ...trackAttributesForLine(old, line, input.transport_mode),
      ...await elevationValues(providers, line, ready),
    };
    result.push(track);
  }

  return {
    tracks: result,
    surfaces: previous.surfaces.filter(surface => retainedTrackIds.has(surface.track_id)),
  };
}

export async function finalizeDistances(client: PoolClient, tracks: RouteTrack[], operation: SaveOperation['kind']): Promise<void> {
  for (const track of tracks) {
    if (track.distance_m >= 0.1) {
      continue;
    }
    track.distance_m = await lineDistance(client, track.geometry.coordinates);
    if (track.distance_m < 0.1) {
      if (operation === 'reorder') {
        throw new BffProblem('ROUTE_REORDER_CONNECTION_UNAVAILABLE', connectionDetails(track.start_point_id, track.end_point_id, 'coincident_points'));
      }
      if (operation === 'connect-gap') {
        throw new BffProblem('ROUTE_GAP_CONNECTION_UNAVAILABLE', connectionDetails(track.start_point_id, track.end_point_id, 'coincident_points'));
      }
      throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
    }
  }
}

export interface Cut {
  fraction: number;
  left: { type: 'LineString'; coordinates: GeoLine };
  right: { type: 'LineString'; coordinates: GeoLine };
}

export async function cutTrack(client: PoolClient, routeId: string, version: string, trackId: string, point: LonLat): Promise<Cut> {
  const { rows: [cut] } = await client.query<Cut>(
    `WITH positions AS (
       SELECT geom::public.geography AS line, $4::public.geography AS point
       FROM geo.tracks WHERE route_id = $1 AND route_version = $2 AND track_id = $3 AND status = 'ready'
     ), located AS (
       SELECT line, public.ST_LineLocatePoint(line, point) AS fraction
       FROM positions WHERE public.ST_Distance(line, point) <= 25
     ), pieces AS (
       SELECT fraction, public.ST_LineSubstring(line, 0, fraction) AS first_part,
         public.ST_LineSubstring(line, fraction, 1) AS second_part
       FROM located WHERE fraction > 0 AND fraction < 1
     )
     SELECT fraction, ${lineGeoJsonSql('first_part::public.geometry')} AS "left",
       ${lineGeoJsonSql('second_part::public.geometry')} AS "right"
     FROM pieces WHERE public.ST_Length(first_part) >= 1 AND public.ST_Length(second_part) >= 1`,
    [routeId, version, trackId, pointWkt(point)],
  );
  if (!cut || cut.left.coordinates.length < 2 || cut.right.coordinates.length < 2) {
    throw new BffProblem('INVALID_SPLIT_POSITION');
  }
  return cut;
}

function dividedSurfaces(surfaces: Surface[], sourceId: string, leftId: string, rightId: string, at: number) {
  const untouched = surfaces.filter(surface => surface.track_id !== sourceId);
  const sections = surfaces.filter(surface => surface.track_id === sourceId);
  const left = sections.filter(surface => surface.from_fraction < at).map((surface, position) => ({
    ...surface,
    position,
    track_id: leftId,
    from_fraction: surface.from_fraction / at,
    to_fraction: Math.min(1, surface.to_fraction / at),
  }));
  const right = sections.filter(surface => surface.to_fraction > at).map((surface, position) => ({
    ...surface,
    position,
    track_id: rightId,
    from_fraction: Math.max(0, (surface.from_fraction - at) / (1 - at)),
    to_fraction: (surface.to_fraction - at) / (1 - at),
  }));
  return [...untouched, ...left, ...right];
}

export async function splitSnapshot(providers: RouteProviders, snapshot: Snapshot, trackId: string, cut: Cut) {
  const index = snapshot.tracks.findIndex(track => track.track_id === trackId);
  const original = snapshot.tracks[index];
  const pointIndex = snapshot.points.findIndex(point => point.point_id === original?.start_point_id);
  const start = snapshot.points[pointIndex];
  const finish = snapshot.points[pointIndex + 1];
  if (!original || !start || !finish) {
    throw new BffProblem('NOT_FOUND');
  }
  if (original.start_point_id !== start.point_id || original.end_point_id !== finish.point_id) {
    throw new BffProblem('INVALID_SPLIT_POSITION');
  }

  const midpoint = position(cut.left.coordinates.at(-1));
  const point = { point_id: randomUUID(), position: midpoint };
  const leftId = randomUUID();
  const rightId = randomUUID();
  const duration = original.estimated_duration_s;
  const leftDuration = duration == null ? null : Math.round(duration * cut.fraction);
  const rightDuration = duration == null || leftDuration == null ? null : duration - leftDuration;
  const left = exactEndpoints(cut.left.coordinates, start.position, midpoint);
  const right = exactEndpoints(cut.right.coordinates, midpoint, finish.position);
  const inherited = { difficulty: undefined, surface_override: homogeneousSurface(original.surface_override) };
  snapshot.points.splice(pointIndex + 1, 0, point);
  snapshot.tracks.splice(index, 1, {
    ...original,
    ...inherited,
    track_id: leftId,
    end_point_id: point.point_id,
    distance_m: 0,
    geometry: { type: 'LineString', coordinates: left },
    estimated_duration_s: leftDuration,
    ...await elevationValues(providers, left, true),
  }, {
    ...original,
    ...inherited,
    track_id: rightId,
    start_point_id: point.point_id,
    distance_m: 0,
    geometry: { type: 'LineString', coordinates: right },
    estimated_duration_s: rightDuration,
    ...await elevationValues(providers, right, true),
  });
  snapshot.surfaces = dividedSurfaces(snapshot.surfaces, trackId, leftId, rightId, cut.fraction);
  return { point_id: point.point_id, track_ids: [leftId, rightId] };
}

function exactMatch([lon, lat]: [number, number], point: LonLat) {
  return lon === point.lon && lat === point.lat;
}

function mergeLines(left: GeoLine, right: GeoLine, start: LonLat, middle: LonLat, end: LonLat): GeoLine {
  const [first, joint] = [left[0], left.at(-1)];
  const [next, last] = [right[0], right.at(-1)];
  if (left.length < 2 || right.length < 2 || !first || !joint || !next || !last
    || !exactMatch(first, start) || !exactMatch(joint, middle) || !exactMatch(next, middle) || !exactMatch(last, end)) {
    throw new BffProblem('INVALID_ROUTE_MERGE');
  }
  return [...left, ...right.slice(1)];
}

function mergedSurfaces(surfaces: Surface[], left: RouteTrack, right: RouteTrack, trackId: string) {
  const untouched = surfaces.filter(surface => surface.track_id !== left.track_id && surface.track_id !== right.track_id);
  const seam = left.distance_m / (left.distance_m + right.distance_m);
  const sections = (track: RouteTrack, offset: number, scale: number) => surfaces
    .filter(surface => surface.track_id === track.track_id)
    .map(surface => ({
      ...surface,
      track_id: trackId,
      from_fraction: offset + surface.from_fraction * scale,
      to_fraction: Math.min(1, offset + surface.to_fraction * scale),
    }));
  const combined = [...sections(left, 0, seam), ...sections(right, seam, 1 - seam)];
  return [...untouched, ...combined.map((surface, position) => ({ ...surface, position }))];
}

export async function mergeSnapshot(
  providers: Pick<RouteProviders, 'elevation'>,
  snapshot: Snapshot,
  input: Pick<TrackInput, 'build_mode' | 'transport_mode' | 'name' | 'description'> & { point_id: string },
) {
  const index = snapshot.points.findIndex(point => point.point_id === input.point_id);
  const [first, middle, last] = [snapshot.points[index - 1], snapshot.points[index], snapshot.points[index + 1]];
  const trackIndex = snapshot.tracks.findIndex(track => track.end_point_id === input.point_id);
  const [left, right] = [snapshot.tracks[trackIndex], snapshot.tracks[trackIndex + 1]];
  if (!first || !middle || !last || !left || !right || left.status !== 'ready' || right.status !== 'ready'
    || left.start_point_id !== first.point_id || left.end_point_id !== middle.point_id
    || right.start_point_id !== middle.point_id || right.end_point_id !== last.point_id
    || samePosition(first.position, last.position)) {
    throw new BffProblem('INVALID_ROUTE_MERGE');
  }
  if (middle.poi_id || middle.name?.trim() || middle.description?.trim() || middle.schedule_start_date || middle.schedule_end_date
    || middle.schedule_start_time || middle.schedule_end_time || middle.schedule_timezone) {
    throw new BffProblem('ROUTE_MERGE_POINT_HAS_DATA');
  }
  const coordinates = mergeLines(left.geometry.coordinates, right.geometry.coordinates, first.position, middle.position, last.position);
  const trackId = randomUUID();
  const sameSource = left.routing_provider === right.routing_provider && left.route_source_version === right.route_source_version;
  const matchingTransport = left.transport_mode === input.transport_mode && right.transport_mode === input.transport_mode;
  const track: RouteTrack = {
    track_id: trackId,
    start_point_id: first.point_id,
    end_point_id: last.point_id,
    geometry: { type: 'LineString', coordinates },
    geometry_preserved: true,
    build_mode: input.build_mode,
    transport_mode: input.transport_mode,
    distance_m: 0,
    status: 'ready',
    name: input.name || undefined,
    description: input.description || undefined,
    routing_provider: sameSource ? left.routing_provider : undefined,
    route_source_version: sameSource ? left.route_source_version : undefined,
    surface_override: left.surface_override === right.surface_override ? homogeneousSurface(left.surface_override) : undefined,
    estimated_duration_s: matchingTransport && left.estimated_duration_s != null && right.estimated_duration_s != null
      ? left.estimated_duration_s + right.estimated_duration_s
      : undefined,
    ...await elevationValues(providers, coordinates, true),
  };
  return {
    trackId,
    snapshot: {
      ...snapshot,
      points: [...snapshot.points.slice(0, index), ...snapshot.points.slice(index + 1)],
      tracks: [...snapshot.tracks.slice(0, trackIndex), track, ...snapshot.tracks.slice(trackIndex + 2)],
      surfaces: mergedSurfaces(snapshot.surfaces, left, right, trackId),
    } satisfies Snapshot,
  };
}
