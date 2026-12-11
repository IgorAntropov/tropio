import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { RouteDraftCopies } from '../../travel/route-draft-copies.js';
import { GeoDatabase } from '../geo-database.js';
import {
  getPoiRows,
  lockTripPoiLayer,
} from '../pois/poi-data.js';
import type { PoiRow } from '../pois/poi-data.js';
import {
  attachCopiedDayPois,
  copyDayGeometry,
  copyDayPhotos,
  readDayCopyDependencies,
} from './route-day-copy-store.js';
import type {
  GeometryStatus,
  PhotoOrigin,
} from './route-day-copy-store.js';
import {
  readHead,
  readReceipt,
  sealRevision,
} from './route-store.js';
import type { Receipt } from './route-store.js';

type DayCopyTarget = { actorId: string; operationId: string; sourceTripId: string; targetTripId: string; targetRouteId: string };

type DayCopyRequest = DayCopyTarget & { sourceRouteId: string; sourceRevisionId: string; includePhotos: boolean };

type DayCopyResult = {
  routeRevisionId: string;
  geometryStatus: GeometryStatus;
  omittedPoiCount: number;
  copiedPhotoCount: number;
  omittedPhotoCount: number;
};

type CopyPoi = Pick<PoiRow, 'deleted' | 'position_revision_id' | 'visibility' | 'moderation_status' | 'approved_position_revision_id' | 'author_user_id'>;

export function canCopyRoutePoi(row: CopyPoi, actorId: string, revisionId: string): boolean {
  if (row.deleted || row.position_revision_id !== revisionId) {
    return false;
  }
  return (row.visibility === 'global' && row.moderation_status === 'approved' && row.approved_position_revision_id === revisionId)
    || (row.visibility === 'private' && row.author_user_id === actorId);
}

async function assertDependencies(client: PoolClient, routeId: string, version: string, actorId: string) {
  const dependencies = await readDayCopyDependencies(client, routeId, version);
  if (!dependencies.length) {
    return;
  }
  const places = await getPoiRows(client, [...new Set(dependencies.map(({ poi_id }) => poi_id))], true);
  for (const { poi_id, position_revision_id } of dependencies) {
    const place = places.get(poi_id);
    if (!place || !position_revision_id || !canCopyRoutePoi(place, actorId, position_revision_id)) {
      throw new BffProblem('ROUTE_GEOMETRY_RESTRICTED');
    }
  }
}

function fingerprint(input: DayCopyRequest): string {
  const { sourceTripId, sourceRouteId, sourceRevisionId, targetTripId, includePhotos } = input;
  return createHash('sha256').update(JSON.stringify([sourceTripId, sourceRouteId, sourceRevisionId, targetTripId, includePhotos])).digest('hex');
}

function storedResult({ operation_details: details }: Receipt) {
  const { source_route_id, route_revision_id, geometry_status, copied_photo_count, omitted_photo_count } = details;
  if (typeof source_route_id !== 'string' || typeof route_revision_id !== 'string'
    || (geometry_status !== 'ready' && geometry_status !== 'needs_rebuild')
    || typeof copied_photo_count !== 'number' || typeof omitted_photo_count !== 'number') {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return {
    sourceRouteId: source_route_id,
    result: {
      routeRevisionId: route_revision_id,
      geometryStatus: geometry_status,
      omittedPoiCount: 0,
      copiedPhotoCount: copied_photo_count,
      omittedPhotoCount: omitted_photo_count,
    } satisfies DayCopyResult,
  };
}

@Injectable()
export class RouteDayCopies {
  constructor(
    @Inject(GeoDatabase) private readonly database: GeoDatabase,
    @Inject(RouteDraftCopies) private readonly travel: RouteDraftCopies,
  ) {}

  async prepare(input: DayCopyRequest): Promise<DayCopyResult> {
    await this.travel.assertAccess(input);
    const { actorId, operationId, sourceRouteId, sourceRevisionId, targetTripId, targetRouteId, includePhotos } = input;
    const requestHash = fingerprint(input);
    return this.database.transaction(async (client) => {
      await lockTripPoiLayer(client, targetTripId);
      const target = await readHead(client, targetRouteId, true);
      const receipt = await readReceipt(client, targetRouteId, actorId, operationId);
      if (receipt) {
        if (receipt.kind !== 'day-copy' || receipt.request_hash !== requestHash) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        await assertDependencies(client, targetRouteId, receipt.result_version, actorId);
        await this.travel.assertAccess(input);
        return storedResult(receipt).result;
      }
      if (target) {
        throw new BffProblem('ROUTE_REVISION_CONFLICT', { currentRouteRevisionId: target.revision_id });
      }
      await client.query('SELECT route_id FROM geo.route_geometries WHERE route_id = $1 FOR SHARE', [sourceRouteId]);
      const source = await readHead(client, sourceRouteId);
      if (!source || source.revision_id !== sourceRevisionId) {
        throw new BffProblem('ROUTE_REVISION_CONFLICT', { currentRouteRevisionId: source?.revision_id });
      }
      await assertDependencies(client, sourceRouteId, source.version, actorId);
      await this.travel.assertAccess(input);
      const revision = await copyDayGeometry(client, sourceRouteId, source.version, targetRouteId);
      await attachCopiedDayPois(client, targetTripId, targetRouteId, revision.version, actorId);
      const photos: { photo_origins: PhotoOrigin[]; source_count: number } = includePhotos
        ? await copyDayPhotos(client, sourceRouteId, source.version, targetRouteId, revision.version, actorId)
        : { photo_origins: [], source_count: 0 };
      const copiedPhotoCount = photos.photo_origins.length;
      const omittedPhotoCount = photos.source_count - copiedPhotoCount;
      await sealRevision(client, targetRouteId, null, revision, {
        actorId,
        key: operationId,
        kind: 'day-copy',
        fingerprint: requestHash,
        details: {
          source_route_id: sourceRouteId,
          route_revision_id: revision.revision_id,
          geometry_status: revision.status,
          copied_photo_count: copiedPhotoCount,
          omitted_photo_count: omittedPhotoCount,
          photo_origins: photos.photo_origins,
        },
      });
      return {
        routeRevisionId: revision.revision_id,
        geometryStatus: revision.status,
        omittedPoiCount: 0,
        copiedPhotoCount,
        omittedPhotoCount,
      };
    });
  }

  async revalidate(input: DayCopyTarget & { routeRevisionId: string }): Promise<void> {
    const { targetRouteId, actorId, routeRevisionId, operationId } = input;
    await this.database.transaction(async (client) => {
      const receipt = await readReceipt(client, targetRouteId, actorId, operationId);
      if (receipt?.kind !== 'day-copy') {
        throw new BffProblem('NOT_FOUND');
      }
      const { sourceRouteId, result } = storedResult(receipt);
      await this.travel.assertAccess({ ...input, sourceRouteId });
      if (result.routeRevisionId !== routeRevisionId) {
        throw new BffProblem('ROUTE_REVISION_CONFLICT');
      }
      await assertDependencies(client, targetRouteId, receipt.result_version, actorId);
    });
  }
}
