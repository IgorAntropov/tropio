import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { TripDraftCopies } from '../../travel/trip-draft-copies.js';
import { GeoDatabase } from '../geo-database.js';
import {
  getPoiRows,
  lockTripPoiLayer,
} from '../pois/poi-data.js';
import { findMergedPoiIds } from '../pois/poi-duplicate-policy.js';
import {
  copyDayGeometry,
  copyDayPhotos,
  readRouteCopyDependencies,
} from './route-day-copy-store.js';
import type {
  GeometryStatus,
  PhotoOrigin,
} from './route-day-copy-store.js';
import {
  assertRouteCopyPois,
  selectTripCopyPois,
} from './route-copy-poi-policy.js';
import {
  readHead,
  sealRevision,
} from './route-store.js';
import {
  assertUnusedTripCopyRoutes,
  attachTripCopyPois,
  captureTripRoutes,
  readTripRouteCopy,
  storeTripRouteCopy,
  tripCopyVersions,
} from './trip-route-copy-store.js';
import type { SourceRouteHead } from './trip-route-copy-store.js';

type RoutePair = { sourceRouteId: string; targetRouteId: string; dayNumber: number };

export type TripRouteCopyScope = {
  actorId: string;
  operationId: string;
  sourceTripId: string;
  targetTripId: string;
  includePhotos: boolean;
  routes: RoutePair[];
};

type CopiedRoute = { targetRouteId: string; routeRevisionId: string | null; geometryStatus: GeometryStatus | 'empty' };

export type TripRouteCopyResult = {
  routes: CopiedRoute[];
  omittedPoiCount: number;
  copiedPhotoCount: number;
  omittedPhotoCount: number;
  ferryDayNumbers: number[];
};

type RouteVersion = { dayNumber: number; routeId: string; version: string };

function fingerprint(scope: TripRouteCopyScope): string {
  const { sourceTripId, targetTripId, includePhotos, routes } = scope;
  return createHash('sha256').update(JSON.stringify([
    sourceTripId, targetTripId, includePhotos, routes.map(({ sourceRouteId, targetRouteId, dayNumber }) => [sourceRouteId, targetRouteId, dayNumber]),
  ])).digest('hex');
}

async function checkTripCopyPois(client: PoolClient, variants: readonly RouteVersion[], actorId: string, optionalIds: readonly string[] = []) {
  const dependencies = await readRouteCopyDependencies(client, variants);
  const grouped = new Map<string, typeof dependencies>();
  for (const dependency of dependencies) {
    const sameRoute = grouped.get(dependency.route_id);
    if (sameRoute) {
      sameRoute.push(dependency);
    }
    else {
      grouped.set(dependency.route_id, [dependency]);
    }
  }
  const ids = [...new Set([...optionalIds, ...dependencies.map(({ poi_id }) => poi_id)])];
  const places = await getPoiRows(client, ids, true);
  for (const { routeId, dayNumber } of variants) {
    assertRouteCopyPois(grouped.get(routeId) ?? [], places, actorId, dayNumber);
  }
  return { places, grouped, dependencies };
}

async function copyTripDay(
  client: PoolClient, scope: TripRouteCopyScope, pair: RoutePair, head: SourceRouteHead, requestHash: string,
): Promise<{ route: CopiedRoute; copiedPhotos: number; omittedPhotos: number }> {
  const { targetRouteId, sourceRouteId } = pair;
  if (!head.version) {
    return { route: { targetRouteId, routeRevisionId: null, geometryStatus: 'empty' }, copiedPhotos: 0, omittedPhotos: 0 };
  }
  if (await readHead(client, targetRouteId, true)) {
    throw new BffProblem('ROUTE_REVISION_CONFLICT');
  }
  const revision = await copyDayGeometry(client, sourceRouteId, head.version, targetRouteId, true);
  const photos: { photo_origins: PhotoOrigin[]; source_count: number } = scope.includePhotos
    ? await copyDayPhotos(client, sourceRouteId, head.version, targetRouteId, revision.version, scope.actorId)
    : { photo_origins: [], source_count: 0 };
  await sealRevision(client, targetRouteId, null, revision, {
    actorId: scope.actorId,
    key: scope.operationId,
    kind: 'trip-copy',
    fingerprint: requestHash,
    details: { source_route_id: sourceRouteId, photo_origins: photos.photo_origins },
  });
  return {
    route: { targetRouteId, routeRevisionId: revision.revision_id, geometryStatus: head.hasTracks ? revision.status : 'empty' },
    copiedPhotos: photos.photo_origins.length,
    omittedPhotos: photos.source_count - photos.photo_origins.length,
  };
}

@Injectable()
export class TripRouteCopies {
  constructor(
    @Inject(GeoDatabase) private readonly database: GeoDatabase,
    @Inject(TripDraftCopies) private readonly travel: TripDraftCopies,
  ) {}

  async prepare(scope: TripRouteCopyScope): Promise<TripRouteCopyResult> {
    await this.travel.assertAccess(scope);
    const requestHash = fingerprint(scope);
    return this.database.transaction(async (client) => {
      await lockTripPoiLayer(client, scope.targetTripId);
      const previous = await readTripRouteCopy(client, scope, requestHash);
      if (previous) {
        await this.checkPrepared(client, scope, previous);
        return previous;
      }
      await assertUnusedTripCopyRoutes(client, scope.routes.map(({ targetRouteId }) => targetRouteId));
      const capture = await captureTripRoutes(client, scope.routes.map(({ sourceRouteId }) => sourceRouteId), scope.sourceTripId);
      const variants = capture.heads.flatMap((head, index) => head.version
        ? [{ dayNumber: scope.routes[index]!.dayNumber, routeId: head.routeId, version: head.version }]
        : []);
      const { places, grouped, dependencies } = await checkTripCopyPois(client, variants, scope.actorId, capture.selection);
      const { copiedIds, omittedPoiCount } = selectTripCopyPois(capture.selection, places, scope.actorId, scope.sourceTripId);
      const merged = await findMergedPoiIds(client, [...dependencies.map(({ poi_id }) => poi_id), ...copiedIds]);
      const blocked = variants.find(({ routeId }) => grouped.get(routeId)?.some(({ poi_id }) => merged.has(poi_id)));
      if (blocked) {
        throw new BffProblem('ROUTE_GEOMETRY_RESTRICTED', { blockedDayNumber: blocked.dayNumber });
      }
      const selectedIds = copiedIds.filter(poiId => !merged.has(poiId));
      await this.travel.assertAccess(scope);
      const result: TripRouteCopyResult = {
        routes: [],
        omittedPoiCount: omittedPoiCount + copiedIds.length - selectedIds.length,
        copiedPhotoCount: 0,
        omittedPhotoCount: 0,
        ferryDayNumbers: [],
      };
      for (const [index, pair] of scope.routes.entries()) {
        const head = capture.heads[index]!;
        const day = await copyTripDay(client, scope, pair, head, requestHash);
        result.routes.push(day.route);
        result.copiedPhotoCount += day.copiedPhotos;
        result.omittedPhotoCount += day.omittedPhotos;
        if (head.hasFerry) {
          result.ferryDayNumbers.push(pair.dayNumber);
        }
      }
      await attachTripCopyPois(client, scope.actorId, scope.targetTripId, selectedIds);
      await storeTripRouteCopy(client, scope, requestHash, capture.heads, result);
      return result;
    });
  }

  async confirm<T>(scope: TripRouteCopyScope, finish: () => Promise<T>): Promise<T> {
    await this.travel.assertAccess(scope);
    return this.database.transaction(async (client) => {
      await client.query('SET LOCAL idle_in_transaction_session_timeout = 0');
      const previous = await readTripRouteCopy(client, scope, fingerprint(scope));
      if (!previous) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      await this.checkPrepared(client, scope, previous);
      return finish();
    });
  }

  private async checkPrepared(client: PoolClient, scope: TripRouteCopyScope, result: TripRouteCopyResult) {
    const versions = new Map((await tripCopyVersions(client, result.routes)).map(({ routeId, version }) => [routeId, version]));
    const variants = scope.routes.flatMap(({ targetRouteId, dayNumber }) => {
      const version = versions.get(targetRouteId);
      return version ? [{ dayNumber, routeId: targetRouteId, version }] : [];
    });
    await checkTripCopyPois(client, variants, scope.actorId);
    await this.travel.assertAccess(scope);
  }
}
