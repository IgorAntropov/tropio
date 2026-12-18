import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { GeoDatabase } from '../geo-database.js';
import { readPoiMedia } from '../pois/poi-storage.js';
import { readRouteImage } from '../routes/route-media-store.js';
import type { GeoImage } from '../routes/route-media-store.js';
import {
  adoptRescheduledHeads,
  assertRescheduleSource,
  checkPreparedReschedule,
  lockReschedulePublication,
  prepareReschedule,
} from './departure-reschedule-store.js';
import { feedMediaRows } from './feed-media-store.js';
import type { GeoFeedMedia } from './feed-media-store.js';
import {
  countMappedTrips,
  heldStartSchedule,
  heldSummaries,
  lockBatch,
  manifestHash,
  mappedRouteDates,
  ownedRouteSummaries,
  publicDays,
  retainRoutes,
  selectedPois,
  tripType,
} from './publication-store.js';
import type {
  GeoManifest,
  OwnedRouteSet,
  OwnedRouteSummary,
} from './publication-store.js';
import {
  geometryPage,
  routeCoverage,
} from './viewport-geometry.js';
import type { RouteBounds } from './viewport-geometry.js';
import {
  exactRouteTrack,
  needsViewport,
  overviewDays,
  routeScheme,
  routeViewportRows,
} from './viewport-store.js';

export type { GeoManifest } from './publication-store.js';

interface GeometryRequest {
  bbox: RouteBounds;
  zoom: number;
  cursor?: string;
}

const maximumGeometryPages = 64;

async function verifyHeldManifest(client: PoolClient, manifest: GeoManifest) {
  const [summary] = await heldSummaries(client, [manifest], true);
  if (!summary) {
    throw new BffProblem('POI_PUBLICATION_RESTRICTED');
  }
  await selectedPois(client, manifest, true);
  const startSchedule = await heldStartSchedule(client, manifest);
  return { start: summary.start, tripType: await tripType(client, manifest.operationId), ...(startSchedule ? { startSchedule } : {}) };
}

@Injectable()
export class GeoPublicationService {
  private readonly geometryPages = new Map<string, ReturnType<typeof geometryPage>>();

  constructor(@Inject(GeoDatabase) private readonly database: GeoDatabase) {}

  countMappedTrips(routes: { route_id: string; trip_id: string }[]) {
    return this.snapshot(client => countMappedTrips(client, routes));
  }

  mappedRouteDates(routeIds: string[]) {
    return routeIds.length ? this.snapshot(client => mappedRouteDates(client, routeIds)) : Promise.resolve([]);
  }

  async prepare(manifest: GeoManifest) {
    const { operationId, tripId, routes, poiIds } = manifest;
    if (!routes.length || new Set(routes.map(r => r.route_id)).size !== routes.length
      || new Set(routes.map(r => r.day_id)).size !== routes.length || new Set(poiIds).size !== poiIds.length) {
      throw new BffProblem('PUBLICATION_PRECONDITION_FAILED');
    }
    await this.database.transaction(async (client) => {
      const { rowCount } = await client.query(
        `INSERT INTO geo.route_hold_batches (travel_operation_id, trip_id, manifest_hash)
         VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
        [operationId, tripId, manifestHash(manifest)],
      );
      if (!rowCount) {
        await lockBatch(client, operationId, tripId);
        await heldSummaries(client, [manifest], true);
        return;
      }
      await retainRoutes(client, manifest);
      await selectedPois(client, manifest, true);
      await client.query(
        'INSERT INTO geo.route_hold_batch_pois (travel_operation_id, poi_id) SELECT $1, unnest($2::uuid[])',
        [operationId, poiIds],
      );
    });
  }

  private async snapshot<T>(read: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      return read(client);
    });
  }

  withStablePoiAuthorVisibility<T>(read: () => Promise<T>): Promise<T> {
    return this.database.withStablePoiAuthorVisibility(read);
  }

  private publicSnapshot<T>(read: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.withStablePoiAuthorVisibility(() => this.snapshot(read));
  }

  async verify(manifest: GeoManifest) {
    return this.publicSnapshot(client => verifyHeldManifest(client, manifest));
  }

  async assertDepartureRescheduleSource(source: GeoManifest) {
    await this.publicSnapshot(client => assertRescheduleSource(client, source));
  }

  prepareDepartureReschedule(source: GeoManifest, targetOperationId: string, calendarDays: number, timeZone: string) {
    return this.database.poiAuthorVisibilityTransaction('shared', client => prepareReschedule(client, source, targetOperationId, calendarDays, timeZone));
  }

  commitDepartureReschedule(
    source: GeoManifest,
    target: GeoManifest,
    commit: (verified: Awaited<ReturnType<typeof verifyHeldManifest>>, assertGeoHeld: () => Promise<void>) => Promise<boolean>,
  ) {
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      const lease = new AbortController();
      const disconnected = () => lease.abort(new BffProblem('DEPENDENCY_UNAVAILABLE'));
      client.on('error', disconnected);
      client.on('end', disconnected);
      try {
        await checkPreparedReschedule(client, source, target);
        await lockReschedulePublication(client, source, target);
        const verified = await verifyHeldManifest(client, target);
        await client.query('SET LOCAL idle_in_transaction_session_timeout = 0');
        const assertGeoHeld = async () => {
          lease.signal.throwIfAborted();
          await client.query('SELECT 1');
          lease.signal.throwIfAborted();
        };
        const committed = await commit(verified, assertGeoHeld);
        if (committed) {
          await adoptRescheduledHeads(client, source, target);
        }
        return committed;
      }
      finally {
        client.off('error', disconnected);
        client.off('end', disconnected);
      }
    });
  }

  adoptDepartureReschedule(source: GeoManifest, target: GeoManifest) {
    return this.database.transaction(async (client) => {
      await checkPreparedReschedule(client, source, target);
      await adoptRescheduledHeads(client, source, target);
    });
  }

  async release(operationId: string, tripId: string) {
    await this.database.transaction(async (client) => {
      await client.query(
        `INSERT INTO geo.route_hold_batches (travel_operation_id, trip_id, released_at)
         VALUES ($1,$2,clock_timestamp()) ON CONFLICT DO NOTHING`,
        [operationId, tripId],
      );
      const batch = await lockBatch(client, operationId, tripId);
      if (!batch.active) {
        return;
      }
      await client.query('DELETE FROM geo.route_geometry_holds WHERE travel_operation_id = $1', [operationId]);
      await client.query('DELETE FROM geo.route_hold_batch_pois WHERE travel_operation_id = $1', [operationId]);
      await client.query(
        'UPDATE geo.route_hold_batches SET released_at = greatest(created_at, clock_timestamp()) WHERE travel_operation_id = $1',
        [operationId],
      );
    });
  }

  async read(manifest: GeoManifest) {
    return this.publicSnapshot(async (client) => {
      const [summary] = await heldSummaries(client, [manifest]);
      if (!summary) {
        return null;
      }
      const days = await publicDays(client, manifest);
      const pois = await selectedPois(client, manifest, false);
      return { ...summary, days, pois };
    });
  }

  async readRouteView(manifest: GeoManifest) {
    return this.publicSnapshot(async (client) => {
      const [summary] = await heldSummaries(client, [manifest]);
      if (!summary) {
        return null;
      }
      const pois = await selectedPois(client, manifest, false);
      if (await needsViewport(client, manifest.operationId)) {
        return {
          ...summary,
          mode: 'viewport' as const,
          days: await overviewDays(client, manifest),
          pois,
        };
      }
      return {
        ...summary,
        mode: 'complete' as const,
        days: await publicDays(client, manifest),
        pois,
      };
    });
  }

  private async readPinnedRoute<T extends object>(
    manifest: GeoManifest, routeId: string, revisionId: string, read: (client: PoolClient) => Promise<T | null>,
  ) {
    if (!manifest.routes.some(route => route.route_id === routeId && route.route_revision_id === revisionId)) {
      return null;
    }
    return this.publicSnapshot(async (client) => {
      const [summary] = await heldSummaries(client, [manifest]);
      if (!summary) {
        return null;
      }
      const result = await read(client);
      return result && { ...result, route_id: routeId, route_revision_id: revisionId };
    });
  }

  readRouteScheme(manifest: GeoManifest, routeId: string, revisionId: string) {
    return this.readPinnedRoute(manifest, routeId, revisionId, client => routeScheme(client, manifest.operationId, routeId));
  }

  readRouteGeometry(manifest: GeoManifest, routeId: string, revisionId: string, { bbox, zoom, cursor }: GeometryRequest) {
    return this.readPinnedRoute(manifest, routeId, revisionId, async (client) => {
      const coverage = routeCoverage(bbox);
      const context = [manifest.operationId, routeId, revisionId, String(zoom)];
      const key = JSON.stringify([coverage, context, cursor]);
      const cached = this.geometryPages.get(key);
      if (cached) {
        this.geometryPages.delete(key);
        this.geometryPages.set(key, cached);
        return cached;
      }
      const { points, tracks } = await routeViewportRows(client, manifest.operationId, routeId, coverage);
      const page = geometryPage(coverage, points, tracks, context, cursor);
      this.geometryPages.set(key, page);
      if (this.geometryPages.size > maximumGeometryPages) {
        const oldest = this.geometryPages.keys().next().value!;
        this.geometryPages.delete(oldest);
      }
      return page;
    });
  }

  readRouteTrack(manifest: GeoManifest, routeId: string, revisionId: string, trackId: string) {
    return this.readPinnedRoute(manifest, routeId, revisionId, client => exactRouteTrack(client, manifest.operationId, routeId, trackId));
  }

  async readOwnedSummaries(userId: string, trips: OwnedRouteSet[]) {
    const routes = trips.filter(trip => trip.route_ids.length);
    if (!routes.length) {
      return new Map<string, OwnedRouteSummary>();
    }
    return this.publicSnapshot(client => ownedRouteSummaries(client, userId, routes.map(({ trip_id, route_ids, archived }) => ({ trip_id, route_ids, archived }))));
  }

  async readSummaries(manifests: GeoManifest[]) {
    return this.publicSnapshot(client => heldSummaries(client, manifests));
  }

  async readFeedMedia(manifest: GeoManifest): Promise<GeoFeedMedia[]> {
    const rows = await this.publicSnapshot(client => feedMediaRows(client, manifest));
    return rows.map(({ id, source }) => ({ id, source }));
  }

  async readFeedImage(manifest: GeoManifest, mediaId: string): Promise<GeoImage> {
    const image = await this.publicSnapshot(async (client) => {
      const [row] = await feedMediaRows(client, manifest, mediaId);
      if (!row) {
        throw new BffProblem('NOT_FOUND');
      }
      if (row.source === 'poi') {
        return row;
      }
      const file = await readRouteImage(client, row.route_id, row.route_version, mediaId);
      if (!file) {
        throw new BffProblem('NOT_FOUND');
      }
      return file;
    });
    if ('bytes' in image) {
      return image;
    }
    const bytes = await readPoiMedia(this.database, image.object_key, image.content_type);
    const [current] = await this.publicSnapshot(client => feedMediaRows(client, manifest, mediaId));
    if (current?.source !== 'poi' || current.poi_id !== image.poi_id
      || current.object_key !== image.object_key || current.content_type !== image.content_type) {
      throw new BffProblem('NOT_FOUND');
    }
    return { bytes, contentType: current.content_type };
  }
}
