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

interface ImportStop {
  name: string;
  sourceUrl?: string;
  category?: string;
  position: LonLat;
  visitMinutes?: number;
}

interface ImportSegment {
  geometry: GeoLine;
  distance_m: number;
  duration_s: number;
  transportMode?: 'car' | 'bicycle';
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
    || (segment.transportMode !== undefined && segment.transportMode !== 'car' && segment.transportMode !== 'bicycle')) {
    throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
  }
  return segment;
}

function snapshotFor(input: AiRouteImport): Snapshot {
  if (!Array.isArray(input.stops) || input.stops.length < 2 || input.stops.length > 9
    || !Array.isArray(input.segments) || input.segments.length !== input.stops.length - 1 || typeof input.graphVersion !== 'string'
    || !input.graphVersion.trim() || input.graphVersion.length > 256 || /\p{C}/u.test(input.graphVersion)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const segments = input.segments.map(readSegment);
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
    if (!stop || (stop.category === 'current_location'
      ? index !== 0 || stop.sourceUrl !== undefined
      : typeof stop.sourceUrl !== 'string' || !sourceUrlPattern.test(stop.sourceUrl))
    || typeof stop.name !== 'string' || !stop.name.trim() || stop.name.length > 120 || /[<>\p{C}]/u.test(stop.name)
    || (stop.visitMinutes !== undefined && (!Number.isInteger(stop.visitMinutes) || stop.visitMinutes < 1 || stop.visitMinutes > 1440))) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const [lon, lat] = vertices[index]!;
    const snapped = { lon, lat };
    if (!stop.position || !validCoordinate(stop.position) || distanceBetween(stop.position, snapped) > 50) {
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
      build_mode: 'automatic',
      transport_mode: segment.transportMode ?? 'foot',
      status: 'ready',
      distance_m: segment.distance_m,
      estimated_duration_s: Math.round(segment.duration_s),
      routing_provider: 'valhalla',
      route_source_version: input.graphVersion,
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

function importFingerprint(input: AiRouteImport): string {
  return createHash('sha256').update(JSON.stringify([
    'ai-preview-import',
    input.graphVersion,
    input.stops.map(({ name, sourceUrl, position, visitMinutes }) => [name, sourceUrl, position.lon, position.lat,
      ...(visitMinutes === undefined ? [] : [visitMinutes]),
    ]),
    input.segments.map(({ geometry, distance_m, duration_s, transportMode }) => transportMode ? [geometry, distance_m, duration_s, transportMode] : [geometry, distance_m, duration_s]),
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
    const fingerprint = importFingerprint(input);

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
