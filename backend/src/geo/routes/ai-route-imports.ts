import {
  createHash,
  randomUUID,
} from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../../http/bff-problem.js';
import { GeoDatabase } from '../geo-database.js';
import {
  distanceBetween,
  validCoordinate,
} from '../providers/geometry.js';
import type {
  GeoLine,
  LonLat,
} from '../providers/index.js';
import { routeUuid } from './route-input.js';
import {
  readHead,
  readReceipt,
  saveSnapshot,
} from './route-store.js';
import type {
  Revision,
  Snapshot,
} from './route-store.js';
import { readVehicleFerry } from './vehicle-ferry.js';
import type { VehicleFerry } from './vehicle-ferry.js';

interface ImportStop {
  name: string;
  sourceUrl?: string;
  category?: string;
  position: LonLat;
  visitMinutes?: number;
  terminalId?: string;
}

interface ImportSegment {
  geometry: GeoLine;
  distance_m: number;
  duration_s: number;
  transportMode?: 'car' | 'bicycle' | 'ferry';
  ferry?: VehicleFerry;
}

export interface AiRouteImport {
  routeId: string;
  ownerId: string;
  operationId: string;
  graphVersion: string;
  stops: readonly ImportStop[];
  segments: readonly ImportSegment[];
}

const sourceUrlPattern = /^https:\/\/www\.openstreetmap\.org\/(?:node|way|relation)\/[1-9]\d{0,19}$/u;

function readSegment(segment: ImportSegment): ImportSegment {
  if (!segment || !Array.isArray(segment.geometry) || segment.geometry.length < 2
    || !segment.geometry.every(point => Array.isArray(point) && point.length === 2
      && validCoordinate({ lon: point[0], lat: point[1] }))
    || !Number.isFinite(segment.distance_m) || segment.distance_m <= 0
    || !Number.isFinite(segment.duration_s) || segment.duration_s <= 0 || Math.round(segment.duration_s) > 2_147_483_647
    || (segment.transportMode !== undefined && segment.transportMode !== 'car'
      && segment.transportMode !== 'bicycle' && segment.transportMode !== 'ferry')
    || (segment.transportMode === 'ferry' ? !segment.ferry : segment.ferry !== undefined)) {
    throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
  }
  if (!segment.ferry) {
    return segment;
  }
  const ferry = readVehicleFerry(segment.ferry);
  if (Math.round(segment.duration_s * 1000) !== Date.parse(ferry.arrivalAt) - Date.parse(ferry.departureAt)) {
    throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
  }
  return { ...segment, ferry };
}

function ferryStops(segments: ImportSegment[]) {
  const crossings = segments.flatMap((segment, index) => segment.ferry ? [{ index, ferry: segment.ferry }] : []);
  if (crossings.length > 1) {
    throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
  }
  const terminals = new Map<number, { id: string; sourceUrl: string }>();
  const crossing = crossings[0];
  if (crossing) {
    const { index, ferry } = crossing;
    if (segments[index - 1]?.transportMode !== 'car' || segments[index + 1]?.transportMode !== 'car') {
      throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
    }
    terminals.set(index, { id: ferry.fromTerminalId, sourceUrl: ferry.sourceUrl });
    terminals.set(index + 1, { id: ferry.toTerminalId, sourceUrl: ferry.sourceUrl });
  }
  return terminals;
}

function validStopSource(stop: ImportStop, index: number, ferrySource?: string) {
  if (stop.category === 'current_location') {
    return index === 0 && stop.sourceUrl === undefined;
  }
  return (ferrySource !== undefined && (stop.sourceUrl === undefined || stop.sourceUrl === ferrySource))
    || (typeof stop.sourceUrl === 'string' && sourceUrlPattern.test(stop.sourceUrl));
}

function snapshotFor(input: AiRouteImport): Snapshot {
  if (!Array.isArray(input.stops) || input.stops.length < 2 || input.stops.length > 9
    || !Array.isArray(input.segments) || input.segments.length !== input.stops.length - 1 || typeof input.graphVersion !== 'string'
    || !input.graphVersion.trim() || input.graphVersion.length > 256 || /\p{C}/u.test(input.graphVersion)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const segments = input.segments.map(readSegment);
  const terminals = ferryStops(segments);
  const vertices = [segments[0]!.geometry[0]!];
  for (const segment of segments) {
    const [lon, lat] = vertices.at(-1)!;
    const [startLon, startLat] = segment.geometry[0]!;
    if (lon !== startLon || lat !== startLat) {
      throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
    }
    vertices.push(segment.geometry.at(-1)!);
  }
  const points = input.stops.map((stop, index) => {
    const terminal = terminals.get(index);
    if (!stop || !validStopSource(stop, index, terminal?.sourceUrl)
      || typeof stop.name !== 'string' || !stop.name.trim() || stop.name.length > 120 || /[<>\p{C}]/u.test(stop.name)
      || (stop.visitMinutes !== undefined && (!Number.isInteger(stop.visitMinutes) || stop.visitMinutes < 1 || stop.visitMinutes > 1440))) {
      throw new BffProblem('INVALID_REQUEST');
    }
    if ((stop.terminalId === undefined ? undefined : routeUuid(stop.terminalId)) !== terminal?.id) {
      throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
    }
    const [lon, lat] = vertices[index]!;
    const snapped = { lon, lat };
    if (!stop.position || !validCoordinate(stop.position) || (terminal
      ? stop.position.lon !== lon || stop.position.lat !== lat
      : distanceBetween(stop.position, snapped) > 50)) {
      throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
    }
    return {
      point_id: randomUUID(),
      position: snapped,
      requested_position: stop.position,
      snapped_position: snapped,
      name: stop.name,
      description: stop.visitMinutes === undefined
        ? stop.sourceUrl ?? null
        : [stop.sourceUrl, `На посещение — ${stop.visitMinutes} мин.`].filter(Boolean).join('\n'),
    };
  });
  return {
    points,
    tracks: segments.map((segment, index) => ({
      track_id: randomUUID(),
      start_point_id: points[index]!.point_id,
      end_point_id: points[index + 1]!.point_id,
      geometry: { type: 'LineString', coordinates: segment.geometry },
      build_mode: segment.ferry ? 'verified' : 'automatic',
      transport_mode: segment.transportMode ?? 'foot',
      status: 'ready',
      distance_m: segment.distance_m,
      estimated_duration_s: Math.round(segment.duration_s),
      routing_provider: segment.ferry ? 'verified_crossing' : 'valhalla',
      route_source_version: segment.ferry?.geometryVersion ?? input.graphVersion,
      ...(segment.ferry ? { ferry: segment.ferry, name: 'Автомобильный паром' } : {}),
      ascent_m: null,
      descent_m: null,
      min_elevation_m: null,
      max_elevation_m: null,
      elevation_profile: null,
    })),
    dependencies: [],
    surfaces: [],
  };
}

function importFingerprint(input: AiRouteImport, snapshot: Snapshot): string {
  return createHash('sha256').update(JSON.stringify([
    'ai-preview-import',
    input.graphVersion,
    input.stops.map(({ name, sourceUrl, position, visitMinutes, terminalId }) => [name, sourceUrl, position.lon, position.lat,
      ...(visitMinutes === undefined ? [] : [visitMinutes]),
      ...(terminalId === undefined ? [] : [{ terminalId }]),
    ]),
    input.segments.map(({ geometry, distance_m, duration_s, transportMode }, index) => {
      const ferry = snapshot.tracks[index]?.ferry;
      return [
        geometry, distance_m, duration_s,
        ...(transportMode ? [transportMode] : []),
        ...(ferry
          ? [ferry.crossingId, ferry.fromTerminalId, ferry.toTerminalId, ferry.geometryVersion, ferry.serviceDate,
              ferry.departureAt, ferry.arrivalAt, ferry.boardingCutoffAt, ferry.timezone, ferry.proofId, ferry.sourceUrl]
          : []),
      ];
    }),
  ])).digest('hex');
}

@Injectable()
export class AiRouteImports {
  constructor(@Inject(GeoDatabase) private readonly database: GeoDatabase) {}

  async write(input: AiRouteImport): Promise<string> {
    const routeId = routeUuid(input.routeId);
    const actorId = routeUuid(input.ownerId);
    const key = routeUuid(input.operationId);
    const snapshot = snapshotFor(input);
    const fingerprint = importFingerprint(input, snapshot);

    return this.database.transaction(async (client) => {
      const head = await readHead(client, routeId, true);
      const receipt = await readReceipt(client, routeId, actorId, key);
      if (receipt) {
        if (receipt.kind !== 'replace' || receipt.request_hash !== fingerprint) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        const { rows: [revision] } = await client.query<Revision>(
          'SELECT revision_id, version FROM geo.route_geometry_versions WHERE route_id = $1 AND version = $2 AND sealed',
          [routeId, receipt.result_version],
        );
        if (!revision) {
          throw new BffProblem('DEPENDENCY_UNAVAILABLE');
        }
        return revision.revision_id;
      }
      if (head) {
        throw new BffProblem('ROUTE_REVISION_CONFLICT', { currentRouteRevisionId: head.revision_id });
      }
      const revision = await saveSnapshot(client, routeId, null, snapshot, {
        actorId,
        key,
        fingerprint,
        kind: 'replace',
        details: { source: 'ai_preview' },
      });
      return revision.revision_id;
    });
  }
}
