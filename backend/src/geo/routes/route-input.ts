import { BffProblem } from '../../http/bff-problem.js';
import { imageType } from '../../http/image-format.js';
import { uuid } from '../../identity/identity-input.js';
import type {
  LonLat,
  TransportMode,
} from '../providers/index.js';
import {
  viewportQuery,
  viewportQueryKeys,
} from '../route-view-input.js';
import {
  isTrackDifficulty,
  isTrackSurface,
} from './route-track-attributes.js';
import type {
  TrackDifficulty,
  TrackSurface,
} from './route-track-attributes.js';

export type BuildMode = 'automatic' | 'straight';

export interface RoutePointSchedule {
  local_date: string | null;
  local_time: string;
  timezone: string;
}

export interface PointInput {
  point_id?: string;
  position: LonLat;
  poi_id?: string;
  name?: string;
  description?: string;
  schedule?: RoutePointSchedule | null;
}

export interface TrackInput {
  track_id?: string;
  start_point_index?: number;
  build_mode: BuildMode;
  transport_mode: TransportMode;
  rebuild_preserved_geometry?: true;
  confirm_snap?: { from: LonLat; to: LonLat; graph_version: string };
  name?: string;
  description?: string;
}

export interface RouteReorderConnection {
  start_point_id: string;
  end_point_id: string;
  build_mode: BuildMode;
  transport_mode: TransportMode;
  source_track_ids?: string[];
  media_ids?: string[];
  name?: string;
  description?: string;
}

export type RouteReorderInput = {
  route_revision_id: string;
  point_ids: string[];
  connections: RouteReorderConnection[];
  preview_geometry_fingerprint?: string;
};

export type RouteObjectTarget = { kind: 'point' | 'track'; id: string };
export type RouteObjectText = {
  name?: string | null;
  description?: string | null;
  schedule?: RoutePointSchedule | null;
  difficulty?: TrackDifficulty | null;
  surface_override?: TrackSurface | null;
};

function object(input: unknown, keys: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !keys.includes(key))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return input as Record<string, unknown>;
}

export function routeUuid(value: unknown): string {
  return uuid(value).toLowerCase();
}

export function routeDraftRevisionInput(value: unknown) {
  return routeUuid(object(value, ['route_revision_id']).route_revision_id);
}

export function routeDraftGeometryInput(value: unknown) {
  const input = object(value, ['route_revision_id', 'track_id', ...viewportQueryKeys]);
  return { revision: routeUuid(input.route_revision_id), viewport: { ...viewportQuery(input), trackId: optionalId(input.track_id) } };
}

export type DraftViewportQuery = ReturnType<typeof routeDraftGeometryInput>['viewport'];

function optionalId(value: unknown): string | undefined {
  return value === undefined ? undefined : routeUuid(value);
}

function optionalText(value: unknown, max: number): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || Array.from(value).length > max
    || value.includes('\0') || /[\uD800-\uDFFF]/u.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value.trim();
}

export function routePosition(value: unknown): LonLat {
  const { lon, lat } = object(value, ['lon', 'lat']);
  if (typeof lon !== 'number' || !Number.isFinite(lon) || lon < -180 || lon > 180
    || typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { lon, lat };
}

export function isPointScheduleTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 100 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value)) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  }
  catch {
    return false;
  }
}

export function pointScheduleTime(value: unknown) {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)) {
    return undefined;
  }
  return value.length === 8 && value.endsWith(':00') ? value.slice(0, 5) : value;
}

export function isPointScheduleDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function pointSchedule(value: unknown): RoutePointSchedule | null | undefined {
  if (value === undefined || value === null) {
    return value;
  }
  const { local_date, local_time, timezone } = object(value, ['local_date', 'local_time', 'timezone']);
  const time = pointScheduleTime(local_time);
  if (!time || !isPointScheduleTimezone(timezone) || (local_date !== null && !isPointScheduleDate(local_date))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { local_date, local_time: time, timezone };
}

function point(value: unknown): PointInput {
  const body = object(value, ['point_id', 'position', 'poi_id', 'name', 'description', 'schedule']);
  return {
    point_id: optionalId(body.point_id),
    position: routePosition(body.position),
    poi_id: optionalId(body.poi_id),
    name: optionalText(body.name, 120),
    description: optionalText(body.description, 4000),
    schedule: pointSchedule(body.schedule),
  };
}

function track(value: unknown): TrackInput {
  const body = object(value, ['track_id', 'build_mode', 'transport_mode', 'name', 'description', 'confirm_snap', 'rebuild_preserved_geometry', 'start_point_index']);
  const start = body.start_point_index;
  if ((body.build_mode !== 'automatic' && body.build_mode !== 'straight')
    || (body.transport_mode !== 'car' && body.transport_mode !== 'bicycle' && body.transport_mode !== 'foot')
    || (start !== undefined && (typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0))
    || (body.rebuild_preserved_geometry !== undefined && body.rebuild_preserved_geometry !== true)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const confirmation = body.confirm_snap === undefined ? undefined : snapConfirmation(body.confirm_snap);
  if (confirmation && body.build_mode !== 'automatic') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    track_id: optionalId(body.track_id),
    ...(start === undefined ? {} : { start_point_index: start }),
    build_mode: body.build_mode,
    transport_mode: body.transport_mode,
    name: optionalText(body.name, 120),
    description: optionalText(body.description, 4000),
    confirm_snap: confirmation,
    ...(body.rebuild_preserved_geometry ? { rebuild_preserved_geometry: true } : {}),
  };
}

function snapConfirmation(value: unknown): NonNullable<TrackInput['confirm_snap']> {
  const { from, to, graph_version } = object(value, ['from', 'to', 'graph_version']);
  if (typeof graph_version !== 'string' || !graph_version || graph_version.length > 256) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { from: routePosition(from), to: routePosition(to), graph_version };
}

function uniqueIds(ids: Array<string | undefined>): boolean {
  const existing = ids.filter(id => id !== undefined);
  return new Set(existing).size === existing.length;
}

function nullableRevision(value: unknown): string | null {
  return value === null ? null : routeUuid(value);
}

export function routeEdit(input: unknown) {
  const body = object(input, ['route_revision_id', 'points', 'tracks', 'allow_gaps']);
  if (!Array.isArray(body.points) || !Array.isArray(body.tracks)
    || (body.allow_gaps !== undefined && body.allow_gaps !== true)) {
    throw new BffProblem('INVALID_REQUEST');
  }

  const points = body.points.map(point);
  const tracks = body.tracks.map(track);
  const validConnections = body.allow_gaps
    ? tracks.every(({ start_point_index: start }, index) => start !== undefined && start + 1 < points.length
      && (index === 0 || start > (tracks[index - 1]!.start_point_index ?? Infinity)))
    : tracks.length === Math.max(0, points.length - 1) && tracks.every(({ start_point_index: start }) => start === undefined);
  if (!validConnections
    || !uniqueIds(points.map(({ point_id }) => point_id))
    || !uniqueIds(tracks.map(({ track_id }) => track_id))) {
    throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
  }

  return { route_revision_id: nullableRevision(body.route_revision_id), points, tracks };
}

export function routeTrackDeletion(input: unknown) {
  const body = object(input, ['route_revision_id', 'track_id']);
  return { route_revision_id: routeUuid(body.route_revision_id), track_id: routeUuid(body.track_id) };
}

export function routeGapConnection(input: unknown) {
  const body = object(input, ['route_revision_id', 'start_point_id', 'end_point_id', 'build_mode', 'transport_mode']);
  const { build_mode, transport_mode } = track({ build_mode: body.build_mode, transport_mode: body.transport_mode });
  return {
    route_revision_id: routeUuid(body.route_revision_id),
    start_point_id: routeUuid(body.start_point_id),
    end_point_id: routeUuid(body.end_point_id),
    build_mode,
    transport_mode,
  };
}

function optionalTrackValue<T extends string>(value: unknown, allowed: (input: unknown) => input is T): T | null | undefined {
  if (value === undefined || value === null || allowed(value)) {
    return value;
  }
  throw new BffProblem('INVALID_REQUEST');
}

export function routeObjectText(input: unknown) {
  const body = object(input, ['route_revision_id', 'target', 'changes']);
  const target = object(body.target, ['kind', 'id']);
  const changes = object(body.changes, ['name', 'description', 'schedule', 'difficulty', 'surface_override']);
  const { kind } = target;
  if (kind !== 'point' && kind !== 'track') {
    throw new BffProblem('INVALID_REQUEST');
  }
  const name = optionalText(changes.name, 120);
  const description = optionalText(changes.description, 4000);
  const schedule = pointSchedule(changes.schedule);
  const difficulty = optionalTrackValue(changes.difficulty, isTrackDifficulty);
  const surface = optionalTrackValue(changes.surface_override, isTrackSurface);
  const hasTrackAttributes = difficulty !== undefined || surface !== undefined;
  if ((schedule !== undefined && kind !== 'point')
    || (hasTrackAttributes && kind !== 'track')
    || (name === undefined && description === undefined && schedule === undefined && !hasTrackAttributes)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const result: RouteObjectText = {
    ...(name === undefined ? {} : { name: name || null }),
    ...(description === undefined ? {} : { description: description || null }),
    ...(schedule === undefined ? {} : { schedule }),
    ...(difficulty === undefined ? {} : { difficulty }),
    ...(surface === undefined ? {} : { surface_override: surface }),
  };
  return {
    route_revision_id: routeUuid(body.route_revision_id),
    target: { kind, id: routeUuid(target.id) } satisfies RouteObjectTarget,
    changes: result,
  };
}

export function routeObjectMedia(input: unknown) {
  const body = object(input, ['route_revision_id', 'point_id', 'track_id', 'content_type', 'data_base64']);
  if ((body.point_id === undefined) === (body.track_id === undefined)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const type = imageType(body.content_type);
  if (!type || typeof body.data_base64 !== 'string') {
    throw new BffProblem('INVALID_REQUEST');
  }
  const target: RouteObjectTarget = body.point_id === undefined
    ? { kind: 'track', id: routeUuid(body.track_id) }
    : { kind: 'point', id: routeUuid(body.point_id) };
  return {
    route_revision_id: routeUuid(body.route_revision_id),
    target,
    content_type: type,
    data_base64: body.data_base64,
  };
}

export function routeSplit(input: unknown) {
  const body = object(input, ['route_id', 'route_revision_id', 'split_position']);
  return {
    route_id: routeUuid(body.route_id),
    route_revision_id: routeUuid(body.route_revision_id),
    split_position: routePosition(body.split_position),
  };
}

export function routeMerge(input: unknown) {
  const body = object(input, ['route_revision_id', 'point_id', 'build_mode', 'transport_mode', 'name', 'description', 'media_ids']);
  const { build_mode, transport_mode, name, description } = track({
    build_mode: body.build_mode,
    transport_mode: body.transport_mode,
    name: body.name,
    description: body.description,
  });
  if (!Array.isArray(body.media_ids) || body.media_ids.length > 20) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const mediaIds = body.media_ids.map(routeUuid);
  if (!uniqueIds(mediaIds)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    route_revision_id: routeUuid(body.route_revision_id),
    point_id: routeUuid(body.point_id),
    build_mode,
    transport_mode,
    name,
    description,
    media_ids: mediaIds,
  };
}

function reorderIds(input: unknown): string[] {
  if (!Array.isArray(input)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return input.map(routeUuid);
}

function reorderConnection(input: unknown): RouteReorderConnection {
  const body = object(input, ['start_point_id', 'end_point_id', 'build_mode', 'transport_mode', 'source_track_ids', 'media_ids', 'name', 'description']);
  const { build_mode, transport_mode, name, description } = track({
    build_mode: body.build_mode,
    transport_mode: body.transport_mode,
    name: body.name,
    description: body.description,
  });
  const sources = body.source_track_ids === undefined ? undefined : reorderIds(body.source_track_ids);
  const media = body.media_ids === undefined ? undefined : reorderIds(body.media_ids);
  if ((sources && !uniqueIds(sources)) || (media && (media.length > 20 || !uniqueIds(media)))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    start_point_id: routeUuid(body.start_point_id),
    end_point_id: routeUuid(body.end_point_id),
    build_mode,
    transport_mode,
    source_track_ids: sources,
    media_ids: media,
    name,
    description,
  };
}

export function routeReorder(input: unknown): RouteReorderInput {
  const body = object(input, ['route_revision_id', 'point_ids', 'connections', 'preview_geometry_fingerprint']);
  const previewFingerprint = body.preview_geometry_fingerprint;
  if (!Array.isArray(body.connections)
    || (previewFingerprint !== undefined && (typeof previewFingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(previewFingerprint)))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const pointIds = reorderIds(body.point_ids);
  if (!uniqueIds(pointIds)) {
    throw new BffProblem('INVALID_ROUTE_REORDER');
  }
  return {
    route_revision_id: routeUuid(body.route_revision_id),
    point_ids: pointIds,
    connections: body.connections.map(reorderConnection),
    preview_geometry_fingerprint: previewFingerprint,
  };
}

export function routeRestore(input: unknown) {
  const body = object(input, ['route_revision_id', 'target_revision_id']);
  return { route_revision_id: nullableRevision(body.route_revision_id), target_revision_id: routeUuid(body.target_revision_id) };
}
