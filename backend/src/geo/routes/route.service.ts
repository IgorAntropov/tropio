import {
  createHash,
  randomUUID,
} from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { readImageUpload } from '../../http/image-upload.js';
import { GeoAccess } from '../geo-access.js';
import { GeoDatabase } from '../geo-database.js';
import { PoiAccess } from '../pois/poi-access.js';
import { lockPoiRows } from '../pois/poi-data.js';
import { assertNewPoiLinks } from '../pois/poi-duplicate-policy.js';
import { GeoProviders } from '../providers/index.js';
import {
  geometryPage,
  routeCoverage,
} from '../publication/viewport-geometry.js';
import {
  draftOverview,
  draftOverviewMode,
  draftRouteScheme,
  draftViewportRows,
} from './draft-viewport-store.js';
import {
  routeFileExport,
  routeFileImport,
  routeFilePreview,
  routeFileSnapshot,
  serializeRouteFile,
} from './route-files.js';
import {
  buildFixedRouteTrack,
  buildRouteTracks,
  cutTrack,
  finalizeDistances,
  mergeSnapshot,
  samePosition,
  splitSnapshot,
  updatePointText,
} from './route-geometry.js';
import {
  deleteTrackFromSnapshot,
  insertGapConnection,
  missingConnection,
} from './route-gaps.js';
import {
  routeDraftRevisionInput,
  routeEdit,
  routeGapConnection,
  routeMerge,
  routeObjectMedia,
  routeObjectText,
  routeReorder,
  routeRestore,
  routeSplit,
  routeTrackDeletion,
  routeUuid,
} from './route-input.js';
import { calculateMissingTrackElevations } from './route-elevation.js';
import type {
  DraftViewportQuery,
  PointInput,
  RouteReorderInput,
} from './route-input.js';
import {
  readRouteImage,
  readRouteMedia,
  selectMergedMedia,
} from './route-media-store.js';
import type { TrackMediaTransfer } from './route-media-store.js';
import { reorderSnapshot } from './route-reorder.js';
import {
  exactPointSchedule,
  hasRouteObject,
  readHead,
  readReceipt,
  readRouteDependencies,
  readSnapshot,
  revisionById,
  saveRouteElevation,
  saveRouteObjectMedia,
  saveRouteObjectText,
  saveSnapshot,
  tripModes,
} from './route-store.js';
import type {
  Dependency,
  Receipt,
  Revision,
  RoutePoint,
  RouteTrack,
  SaveOperation,
  Snapshot,
} from './route-store.js';
import { trackAttributesPayload } from './route-track-attributes.js';
import { vehicleFerryPayload } from './vehicle-ferry.js';

interface Command {
  routeId: string;
  tripId: string;
  actorId: string;
  key: string;
  fingerprint: string;
  kind: SaveOperation['kind'];
  base: string | null;
  tripRouteIds: string[];
}

interface OperationResult {
  revision: Revision;
  details?: Record<string, unknown>;
}

interface Plan {
  snapshot: Snapshot;
  poiLinks?: { lockIds: string[]; addedIds: string[] };
  details?: Record<string, unknown>;
  media?: { version?: string; track?: TrackMediaTransfer };
  write?: (client: PoolClient, operation: SaveOperation) => Promise<Revision>;
}

type Prepare = (client: PoolClient, current: Revision | null) => Promise<() => Promise<Plan>>;

function fingerprint(data: object): string {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

function reorderGeometryFingerprint({ points, tracks }: Snapshot): string {
  return fingerprint({
    points: points.map(({ point_id, position }) => [point_id, position.lon, position.lat]),
    tracks: tracks.map(({ start_point_id, end_point_id, geometry }) => [start_point_id, end_point_id, geometry.coordinates]),
  });
}

function latestRevision(current: Revision | null, expected: string | null): void {
  if ((current?.revision_id ?? null) !== expected) {
    throw new BffProblem('ROUTE_REVISION_CONFLICT', { currentRouteRevisionId: current?.revision_id });
  }
}

function restrictedGeometry(routeId: string, revision: Revision) {
  return { availability: 'geometry_restricted' as const, route_id: routeId, route_revision_id: revision.revision_id };
}

function uniqueDependencies(dependencies: Dependency[]): Dependency[] {
  return [...new Map(dependencies.map(dependency =>
    [`${dependency.poi_id}:${dependency.position_revision_id}`, dependency])).values()]
    .sort((left, right) => left.poi_id.localeCompare(right.poi_id)
      || left.position_revision_id.localeCompare(right.position_revision_id));
}

function pointPayload(point: RoutePoint) {
  const schedule = exactPointSchedule(point);
  return {
    point_id: point.point_id,
    position: point.position,
    ...(point.requested_position ? { requested_position: point.requested_position } : {}),
    ...(point.snapped_position ? { snapped_position: point.snapped_position } : {}),
    ...(point.poi_id ? { poi_id: point.poi_id } : {}),
    ...(point.name ? { name: point.name } : {}),
    ...(point.description ? { description: point.description } : {}),
    ...(schedule ? { schedule } : {}),
  };
}

function trackPayload(track: RouteTrack) {
  return {
    track_id: track.track_id,
    start_point_id: track.start_point_id,
    end_point_id: track.end_point_id,
    build_mode: track.build_mode,
    transport_mode: track.transport_mode,
    status: track.status,
    geometry: track.geometry,
    ...(track.geometry_preserved ? { geometry_preserved: true } : {}),
    distance_m: track.distance_m,
    ascent_m: track.ascent_m,
    descent_m: track.descent_m,
    min_elevation_m: track.min_elevation_m,
    max_elevation_m: track.max_elevation_m,
    ...(track.name ? { name: track.name } : {}),
    ...(track.description ? { description: track.description } : {}),
    ...trackAttributesPayload(track.difficulty, track.surface_override),
    ...(track.estimated_duration_s == null ? {} : { estimated_duration_s: track.estimated_duration_s }),
    ...(track.routing_provider ? { routing_provider: track.routing_provider } : {}),
    ...(track.route_source_version ? { route_source_version: track.route_source_version } : {}),
    ...(track.elevation_profile ? { elevation_profile: track.elevation_profile } : {}),
    ...(track.ferry ? { ferry: vehicleFerryPayload(track.ferry) } : {}),
  };
}

function assertEditableGeometry(snapshot: Snapshot, code: 'INVALID_ROUTE_TOPOLOGY' | 'INVALID_ROUTE_REORDER' = 'INVALID_ROUTE_TOPOLOGY') {
  if (snapshot.tracks.some(track => track.ferry)) {
    throw new BffProblem(code);
  }
}

@Injectable()
export class RouteService {
  constructor(
    @Inject(GeoDatabase) private readonly database: GeoDatabase,
    @Inject(GeoAccess) private readonly access: GeoAccess,
    @Inject(PoiAccess) private readonly poi: PoiAccess,
    @Inject(GeoProviders) private readonly providers: GeoProviders,
  ) {}

  private async isReadable(client: PoolClient, actorId: string, tripId: string, dependencies: Dependency[]) {
    for (const dependency of uniqueDependencies(dependencies)) {
      if (!await this.poi.canReadDependency(
        client, actorId, tripId, dependency.poi_id, dependency.position_revision_id,
      )) {
        return false;
      }
    }
    return true;
  }

  private async assertReadable(client: PoolClient, actorId: string, tripId: string, dependencies: Dependency[]) {
    if (!await this.isReadable(client, actorId, tripId, dependencies)) {
      throw new BffProblem('ROUTE_GEOMETRY_RESTRICTED');
    }
  }

  private async typeOfTrip(
    client: PoolClient, actorId: string, tripId: string, routeId: string, routeIds: string[], snapshot: Snapshot,
  ) {
    const siblings = await tripModes(client, routeIds.filter(id => id !== routeId));
    if (!await this.isReadable(client, actorId, tripId, siblings.flatMap(route => route.dependencies))) {
      return null;
    }

    const transports = new Set([
      ...snapshot.tracks.map(track => track.transport_mode),
      ...siblings.flatMap(route => route.modes),
    ]);
    const mode = transports.values().next().value;
    return transports.size > 1 || mode === 'ferry' ? 'combined' as const : mode ?? null;
  }

  private async response(
    client: PoolClient, actorId: string, tripId: string, routeId: string, routeIds: string[], current: Revision | null,
  ) {
    const snapshot = await readSnapshot(client, routeId, current?.version ?? null);
    if (current && !await this.isReadable(client, actorId, tripId, snapshot.dependencies)) {
      return restrictedGeometry(routeId, current);
    }

    return {
      availability: 'available' as const,
      route_id: routeId,
      route_revision_id: current?.revision_id ?? null,
      points: snapshot.points.map(pointPayload),
      tracks: snapshot.tracks.map(trackPayload),
      trip_type: await this.typeOfTrip(client, actorId, tripId, routeId, routeIds, snapshot),
    };
  }

  async read(actorId: string, routeId: string) {
    const tripId = await this.access.routeTrip(actorId, routeId);
    const routeIds = await this.access.tripRouteIds(actorId, tripId);
    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(async client =>
      this.response(client, actorId, tripId, routeId, routeIds, await readHead(client, routeId))));
  }

  private async readDraftProjection<T>(
    actorId: string, routeId: string, project: (client: PoolClient, tripId: string, head: Revision | null) => Promise<T>,
  ) {
    const tripId = await this.access.routeTrip(actorId, routeId);
    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const value = await project(client, tripId, await readHead(client, routeId));
      if (await this.access.routeTrip(actorId, routeId) !== tripId) {
        throw new BffProblem('NOT_FOUND');
      }
      return value;
    }));
  }

  readDraftView(actorId: string, routeId: string) {
    return this.readDraftProjection(actorId, routeId, async (client, tripId, current) => {
      if (current) {
        const summary = await draftOverviewMode(client, routeId, current.version);
        if (summary.viewport) {
          const dependencies = await readRouteDependencies(client, routeId, current.version);
          if (!await this.isReadable(client, actorId, tripId, dependencies)) {
            return { mode: 'complete' as const, draft: restrictedGeometry(routeId, current) };
          }
          return {
            mode: 'viewport' as const,
            route_id: routeId,
            route_revision_id: current.revision_id,
            transport_mode: summary.transport_mode,
            ...await draftOverview(client, routeId, current.version),
          };
        }
      }
      const routeIds = await this.access.tripRouteIds(actorId, tripId);
      return { mode: 'complete' as const, draft: await this.response(client, actorId, tripId, routeId, routeIds, current) };
    });
  }

  private readPinnedDraft<T extends object>(
    actorId: string, routeId: string, revisionId: string, project: (client: PoolClient, version: string) => Promise<T>,
  ) {
    return this.readDraftProjection(actorId, routeId, async (client, tripId, current) => {
      if (current?.revision_id !== revisionId) {
        throw new BffProblem('ROUTE_REVISION_CONFLICT', { currentRouteRevisionId: current?.revision_id });
      }
      const dependencies = await readRouteDependencies(client, routeId, current.version);
      await this.assertReadable(client, actorId, tripId, dependencies);
      return { route_id: routeId, route_revision_id: revisionId, ...await project(client, current.version) };
    });
  }

  readDraftScheme(actorId: string, routeId: string, revisionId: string) {
    return this.readPinnedDraft(actorId, routeId, revisionId, (client, version) => draftRouteScheme(client, routeId, version));
  }

  async exportFile(actorId: string, routeId: string, query: unknown) {
    const { format, revision } = routeFileExport(query);
    const { contents } = await this.readPinnedDraft(actorId, routeId, revision, async (client, version) => {
      const { tracks } = await readSnapshot(client, routeId, version);
      if (!tracks.length || tracks.some(track => track.status !== 'ready')) {
        throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
      }
      return { contents: serializeRouteFile(format, tracks) };
    });
    return { contents };
  }

  async readDraftMedia(actorId: string, routeId: string, revisionId: string) {
    const { links } = await this.readPinnedDraft(actorId, routeId, revisionId, async (client, version) => ({
      links: await readRouteMedia(client, routeId, version),
    }));
    return { items: links.map(link => ({
      ...link,
      href: `/api/v1/routes/${routeId}/media/${link.id}?route_revision_id=${revisionId}`,
    })) };
  }

  async readDraftImage(actorId: string, routeId: string, revisionId: string, mediaId: string) {
    const { file } = await this.readPinnedDraft(actorId, routeId, revisionId, async (client, version) => ({
      file: await readRouteImage(client, routeId, version, mediaId),
    }));
    if (!file) {
      throw new BffProblem('NOT_FOUND');
    }
    return file;
  }

  readDraftViewport(actorId: string, routeId: string, revisionId: string, { bbox, zoom, cursor, trackId }: DraftViewportQuery) {
    return this.readPinnedDraft(actorId, routeId, revisionId, async (client, version) => {
      const coverage = routeCoverage(bbox);
      const { points, tracks } = await draftViewportRows(client, routeId, version, coverage, trackId);
      const context = ['draft', actorId, routeId, revisionId, String(zoom)];
      if (trackId) {
        context.push(trackId);
      }
      return geometryPage(coverage, points, tracks, context, cursor);
    });
  }

  private async readOperation(client: PoolClient, command: Command, receipt: Receipt): Promise<OperationResult> {
    const { rows: [revision] } = await client.query<Revision>(
      'SELECT revision_id, version FROM geo.route_geometry_versions WHERE route_id = $1 AND version = $2 AND sealed',
      [command.routeId, receipt.result_version],
    );
    if (!revision) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }

    const dependencies = await readRouteDependencies(client, command.routeId, revision.version);
    await this.assertReadable(client, command.actorId, command.tripId, dependencies);
    if (receipt.kind !== command.kind || receipt.request_hash !== command.fingerprint) {
      throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
    }
    return { revision, details: receipt.operation_details };
  }

  private async execute(command: Command, prepare: Prepare, signal?: AbortSignal): Promise<OperationResult> {
    const initial = await this.database.transaction(async (client) => {
      const receipt = await readReceipt(client, command.routeId, command.actorId, command.key);
      if (receipt) {
        return { result: await this.readOperation(client, command, receipt) };
      }

      const head = await readHead(client, command.routeId);
      if ((head?.revision_id ?? null) !== command.base) {
        const settled = await readReceipt(client, command.routeId, command.actorId, command.key);
        if (settled) {
          return { result: await this.readOperation(client, command, settled) };
        }
      }
      latestRevision(head, command.base);
      return { calculate: await prepare(client, head) };
    });
    if ('result' in initial && initial.result) {
      return initial.result;
    }
    signal?.throwIfAborted();
    const plan = await initial.calculate();
    signal?.throwIfAborted();

    return this.database.transaction(async (client) => {
      const now = await readHead(client, command.routeId, true);
      if (await this.access.routeTrip(command.actorId, command.routeId) !== command.tripId) {
        throw new BffProblem('NOT_FOUND');
      }
      const receipt = await readReceipt(client, command.routeId, command.actorId, command.key);
      if (receipt) {
        return this.readOperation(client, command, receipt);
      }
      latestRevision(now, command.base);
      await lockPoiRows(client, plan.poiLinks?.lockIds ?? []);
      await this.assertReadable(client, command.actorId, command.tripId, plan.snapshot.dependencies);
      await assertNewPoiLinks(client, plan.poiLinks?.addedIds ?? []);
      const operation = commandOperation(command, plan.details);
      if (plan.write) {
        signal?.throwIfAborted();
        const revision = await plan.write(client, operation);
        signal?.throwIfAborted();
        return { revision, details: plan.details };
      }
      await finalizeDistances(client, plan.snapshot.tracks, command.kind);
      signal?.throwIfAborted();
      const revision = await saveSnapshot(client, command.routeId, now?.version ?? null, plan.snapshot, operation, plan.media);
      signal?.throwIfAborted();
      return { revision, details: plan.details };
    });
  }

  private async initialize(
    actorId: string, routeId: string, key: string, kind: SaveOperation['kind'], input: { route_revision_id: string | null; [field: string]: unknown },
  ): Promise<Command> {
    const tripId = await this.access.routeTrip(actorId, routeId);
    return {
      actorId,
      routeId,
      tripId,
      kind,
      key: routeUuid(key),
      base: input.route_revision_id,
      fingerprint: fingerprint(input),
      tripRouteIds: await this.access.tripRouteIds(actorId, tripId),
    };
  }

  private async preparedPoints(client: PoolClient, command: Command, input: PointInput[], previous: Snapshot) {
    const previousPoints = new Map(previous.points.map(point => [point.point_id, point]));
    const points = input.map((edit) => {
      const old = edit.point_id ? previousPoints.get(edit.point_id) : undefined;
      if (edit.point_id && !old) {
        throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
      }
      const prior = old?.requested_position ?? old?.position;
      const unchanged = !!old && (samePosition(old.position, edit.position) || (!!prior && samePosition(prior, edit.position)));
      const point: RoutePoint = {
        ...old,
        point_id: old?.point_id ?? randomUUID(),
        position: unchanged && prior ? prior : edit.position,
        requested_position: undefined,
        snapped_position: undefined,
        poi_id: edit.poi_id ?? (unchanged ? old?.poi_id : undefined),
      };
      updatePointText(point, edit);
      if (edit.schedule !== undefined) {
        point.schedule_start_date = edit.schedule?.local_date ?? null;
        point.schedule_end_date = null;
        point.schedule_start_time = edit.schedule?.local_time ?? null;
        point.schedule_end_time = null;
        point.schedule_timezone = edit.schedule?.timezone ?? null;
      }
      return point;
    });
    const linked = [...new Set(points.flatMap(point => point.poi_id ? [point.poi_id] : []))].sort();
    const resolved = new Map<string, Awaited<ReturnType<PoiAccess['resolvePoint']>>>();
    for (const poiId of linked) {
      resolved.set(poiId, await this.poi.resolvePoint(client, command.actorId, command.tripId, poiId));
    }
    const dependencies: Dependency[] = [];
    const added = new Set<string>();
    for (const point of points) {
      if (!point.poi_id) {
        continue;
      }
      const place = resolved.get(point.poi_id);
      if (!place) {
        throw new BffProblem('NOT_FOUND');
      }
      if (previousPoints.get(point.point_id)?.poi_id !== point.poi_id) {
        added.add(point.poi_id);
      }
      point.position = place.position;
      dependencies.push({ poi_id: point.poi_id, position_revision_id: place.positionRevisionId });
    }
    const addedIds = [...added];
    await assertNewPoiLinks(client, addedIds);
    return { points, dependencies, addedIds };
  }

  async replace(actorId: string, routeId: string, key: string, body: unknown) {
    const edit = routeEdit(body);
    const command = await this.initialize(actorId, routeId, key, 'replace', edit);
    const result = await this.execute(command, async (client, head) => {
      const previous = await readSnapshot(client, routeId, head?.version ?? null);
      if (edit.points.length) {
        assertEditableGeometry(previous);
      }
      const lockIds = [...new Set([
        ...previous.dependencies.map(dependency => dependency.poi_id),
        ...[...previous.points, ...edit.points].flatMap(point => point.poi_id ? [point.poi_id] : []),
      ])];
      await lockPoiRows(client, lockIds);
      const keepsEntities = edit.points.some(point => !!point.point_id) || edit.tracks.some(track => !!track.track_id);
      if (keepsEntities) {
        await this.assertReadable(client, actorId, command.tripId, previous.dependencies);
      }
      const { points, dependencies, addedIds } = await this.preparedPoints(client, command, edit.points, previous);
      return async () => {
        const { tracks, surfaces } = await this.providers.withStableGraph(providers => buildRouteTracks(providers, points, edit.tracks, previous));
        return {
          snapshot: {
            points,
            tracks,
            surfaces,
            dependencies: uniqueDependencies(keepsEntities ? [...previous.dependencies, ...dependencies] : dependencies),
          },
          poiLinks: { lockIds, addedIds },
        };
      };
    });
    return this.renderOperation(command, result);
  }

  async importFile(actorId: string, routeId: string, key: string, body: unknown, signal: AbortSignal) {
    const input = routeFileImport(body);
    const command = await this.initialize(actorId, routeId, key, 'replace', { operation: 'file-import', ...input });
    const result = await this.execute(command, async (client, head) => {
      const previous = await readSnapshot(client, routeId, head?.version ?? null);
      if (previous.points.length || previous.tracks.length) {
        throw new BffProblem('ROUTE_IMPORT_NOT_EMPTY');
      }
      return async () => ({ snapshot: routeFileSnapshot(routeFilePreview({ format: input.format, contents: input.contents }), input.transport_mode) });
    }, signal);
    return this.renderOperation(command, result);
  }

  async updateObjectText(actorId: string, routeId: string, key: string, body: unknown) {
    const edit = routeObjectText(body);
    const command = await this.initialize(actorId, routeId, key, 'text', edit);
    const result = await this.database.transaction(async (client) => {
      const head = await readHead(client, routeId, true);
      if (await this.access.routeTrip(actorId, routeId) !== command.tripId) {
        throw new BffProblem('NOT_FOUND');
      }
      const receipt = await readReceipt(client, routeId, actorId, command.key);
      if (receipt) {
        return this.readOperation(client, command, receipt);
      }
      if (head) {
        const dependencies = await readRouteDependencies(client, routeId, head.version);
        await this.assertReadable(client, actorId, command.tripId, dependencies);
      }
      latestRevision(head, command.base);
      if (!head || !await hasRouteObject(client, routeId, head.version, edit.target)) {
        throw new BffProblem('NOT_FOUND');
      }
      const details = { target: edit.target, changes: edit.changes };
      const revision = await saveRouteObjectText(client, routeId, head.version, edit.target, edit.changes, commandOperation(command, details));
      return { revision, details };
    });
    return { route_id: routeId, route_revision_id: result.revision.revision_id, ...result.details };
  }

  async addObjectMedia(actorId: string, routeId: string, key: string, body: unknown) {
    const { target, route_revision_id, ...upload } = routeObjectMedia(body);
    const command = await this.initialize(actorId, routeId, key, 'media', {
      target,
      route_revision_id,
      content_type: upload.content_type,
      imageHash: fingerprint(upload),
    });
    const { bytes, image } = await readImageUpload(upload);
    try {
      await image.stats();
    }
    catch {
      throw new BffProblem('INVALID_REQUEST');
    }
    const result = await this.database.transaction(async (client) => {
      const head = await readHead(client, routeId, true);
      if (await this.access.routeTrip(actorId, routeId) !== command.tripId) {
        throw new BffProblem('NOT_FOUND');
      }
      const receipt = await readReceipt(client, routeId, actorId, command.key);
      if (receipt) {
        return this.readOperation(client, command, receipt);
      }
      latestRevision(head, command.base);
      if (!head || !await hasRouteObject(client, routeId, head.version, target)) {
        throw new BffProblem('NOT_FOUND');
      }
      await this.assertReadable(client, actorId, command.tripId, await readRouteDependencies(client, routeId, head.version));
      return saveRouteObjectMedia(client, routeId, head.version, target, { bytes, contentType: upload.content_type }, commandOperation(command));
    });
    return { route_id: routeId, route_revision_id: result.revision.revision_id, ...result.details };
  }

  async split(actorId: string, trackId: string, key: string, body: unknown) {
    const input = routeSplit(body);
    const command = await this.initialize(actorId, input.route_id, key, 'split', { ...input, track_id: trackId });
    const result = await this.execute(command, async (client, head) => {
      if (!head) {
        throw new BffProblem('NOT_FOUND');
      }
      const snapshot = await readSnapshot(client, command.routeId, head.version);
      await this.assertReadable(client, actorId, command.tripId, snapshot.dependencies);
      if (!snapshot.tracks.some(track => track.track_id === trackId)) {
        throw new BffProblem('NOT_FOUND');
      }
      assertEditableGeometry(snapshot);
      const cut = await cutTrack(client, command.routeId, head.version, trackId, input.split_position);
      return async () => {
        const details = await splitSnapshot(this.providers, snapshot, trackId, cut);
        return { snapshot, details, media: { track: { from: trackId, to: details.track_ids[0]! } } };
      };
    });
    return { route_id: command.routeId, route_revision_id: result.revision.revision_id, ...result.details };
  }

  async merge(actorId: string, routeId: string, key: string, body: unknown) {
    const input = routeMerge(body);
    const command = await this.initialize(actorId, routeId, key, 'merge', input);
    const result = await this.execute(command, async (client, head) => {
      if (!head) {
        throw new BffProblem('NOT_FOUND');
      }
      const source = await readSnapshot(client, routeId, head.version);
      await this.assertReadable(client, actorId, command.tripId, source.dependencies);
      assertEditableGeometry(source);
      const trackIds = source.tracks
        .filter(track => track.start_point_id === input.point_id || track.end_point_id === input.point_id)
        .map(track => track.track_id);
      const media = await readRouteMedia(client, routeId, head.version);
      const mediaIds = selectMergedMedia(media, input.point_id, trackIds, input.media_ids);
      return async () => {
        const { snapshot, trackId } = await mergeSnapshot(this.providers, source, input);
        return { snapshot, details: { track_id: trackId }, media: { track: { selections: [{ mediaIds, to: trackId }] } } };
      };
    });
    return { route_id: routeId, route_revision_id: result.revision.revision_id, ...result.details };
  }

  private async preparedDeletion(client: PoolClient, actorId: string, tripId: string, routeId: string, head: Revision | null, trackId: string) {
    if (!head) {
      throw new BffProblem('NOT_FOUND');
    }
    const source = await readSnapshot(client, routeId, head.version);
    await this.assertReadable(client, actorId, tripId, source.dependencies);
    return deleteTrackFromSnapshot(source, trackId, await readRouteMedia(client, routeId, head.version));
  }

  previewTrackDeletion(actorId: string, routeId: string, trackId: string, revisionId: string) {
    return this.readDraftProjection(actorId, routeId, async (client, tripId, head) => {
      latestRevision(head, revisionId);
      const { snapshot, removedPointIds, gap } = await this.preparedDeletion(client, actorId, tripId, routeId, head, trackId);
      return {
        route_id: routeId,
        route_revision_id: revisionId,
        track_id: trackId,
        removed_point_ids: removedPointIds,
        remaining_point_ids: snapshot.points.map(point => point.point_id),
        gap,
      };
    });
  }

  async deleteTrack(actorId: string, routeId: string, key: string, body: unknown) {
    const input = routeTrackDeletion(body);
    const command = await this.initialize(actorId, routeId, key, 'delete-track', input);
    const result = await this.execute(command, async (client, head) => {
      const { snapshot } = await this.preparedDeletion(client, actorId, command.tripId, routeId, head, input.track_id);
      return async () => ({ snapshot });
    });
    return this.renderOperation(command, result);
  }

  async connectGap(actorId: string, routeId: string, key: string, body: unknown, signal: AbortSignal) {
    const input = routeGapConnection(body);
    const command = await this.initialize(actorId, routeId, key, 'connect-gap', input);
    const result = await this.execute(command, async (client, head) => {
      if (!head) {
        throw new BffProblem('NOT_FOUND');
      }
      const source = await readSnapshot(client, routeId, head.version);
      await this.assertReadable(client, actorId, command.tripId, source.dependencies);
      const { first, last, insertion } = missingConnection(source, input.start_point_id, input.end_point_id);
      return async () => {
        const settings = { build_mode: input.build_mode, transport_mode: input.transport_mode };
        const track = await this.providers.withStableGraph(providers => buildFixedRouteTrack(providers, first, last, settings, signal, 'connect-gap'));
        return { snapshot: insertGapConnection(source, insertion, track) };
      };
    }, signal);
    return this.renderOperation(command, result);
  }

  async recalculateElevation(actorId: string, routeId: string, key: string, body: unknown, signal: AbortSignal) {
    const command = await this.initialize(actorId, routeId, key, 'recalculate-elevation', { route_revision_id: routeDraftRevisionInput(body) });
    const result = await this.execute(command, async (client, head) => {
      if (!head) {
        throw new BffProblem('NOT_FOUND');
      }
      const snapshot = await readSnapshot(client, routeId, head.version);
      await this.assertReadable(client, actorId, command.tripId, snapshot.dependencies);
      return async () => {
        const profiles = await calculateMissingTrackElevations(this.providers, snapshot.tracks, signal);
        return { snapshot, write: (client, operation) => saveRouteElevation(client, routeId, head, snapshot.tracks, profiles, operation) };
      };
    }, signal);
    return this.renderOperation(command, result);
  }

  private async prepareReorder(
    client: PoolClient, actorId: string, tripId: string, routeId: string, head: Revision | null,
    input: RouteReorderInput, signal: AbortSignal,
  ) {
    if (!head) {
      throw new BffProblem('NOT_FOUND');
    }
    const source = await readSnapshot(client, routeId, head.version);
    await this.assertReadable(client, actorId, tripId, source.dependencies);
    if (source.tracks.length !== Math.max(0, source.points.length - 1)) {
      throw new BffProblem('ROUTE_HAS_GAPS');
    }
    assertEditableGeometry(source, 'INVALID_ROUTE_REORDER');
    const media = await readRouteMedia(client, routeId, head.version);
    return () => this.providers.withStableGraph(providers => reorderSnapshot(providers, source, input, media, signal));
  }

  async previewReorder(actorId: string, routeId: string, body: unknown, signal: AbortSignal) {
    const input = routeReorder(body);
    const tripId = await this.access.routeTrip(actorId, routeId);
    const calculate = await this.database.transaction(async (client) => {
      const head = await readHead(client, routeId);
      latestRevision(head, input.route_revision_id);
      return this.prepareReorder(client, actorId, tripId, routeId, head, input, signal);
    });
    signal.throwIfAborted();
    const { snapshot } = await calculate();
    signal.throwIfAborted();

    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(async (client) => {
      await finalizeDistances(client, snapshot.tracks, 'reorder');
      if (await this.access.routeTrip(actorId, routeId) !== tripId) {
        throw new BffProblem('NOT_FOUND');
      }
      await this.assertReadable(client, actorId, tripId, snapshot.dependencies);
      latestRevision(await readHead(client, routeId), input.route_revision_id);
      signal.throwIfAborted();
      return {
        route_id: routeId,
        route_revision_id: input.route_revision_id,
        geometry_fingerprint: reorderGeometryFingerprint(snapshot),
        points: snapshot.points.map(pointPayload),
        tracks: snapshot.tracks.map(trackPayload),
      };
    }));
  }

  async reorder(actorId: string, routeId: string, key: string, body: unknown, signal: AbortSignal) {
    const input = routeReorder(body);
    const command = await this.initialize(actorId, routeId, key, 'reorder', input);
    const result = await this.execute(command, async (client, head) => {
      const calculate = await this.prepareReorder(client, actorId, command.tripId, routeId, head, input, signal);
      return async () => {
        const { snapshot, mediaTransfers } = await calculate();
        if (input.preview_geometry_fingerprint && reorderGeometryFingerprint(snapshot) !== input.preview_geometry_fingerprint) {
          throw new BffProblem('ROUTE_REORDER_PREVIEW_CHANGED');
        }
        return { snapshot, media: { track: { selections: mediaTransfers } } };
      };
    }, signal);
    return this.renderOperation(command, result);
  }

  async restore(actorId: string, routeId: string, key: string, body: unknown) {
    const input = routeRestore(body);
    const command = await this.initialize(actorId, routeId, key, 'restore', input);
    const result = await this.execute(command, async (client) => {
      const revision = await revisionById(client, routeId, input.target_revision_id);
      if (!revision) {
        throw new BffProblem('NOT_FOUND');
      }
      const snapshot = await readSnapshot(client, routeId, revision.version);
      await this.assertReadable(client, actorId, command.tripId, snapshot.dependencies);
      return async () => ({ snapshot, media: { version: revision.version } });
    });
    return this.renderOperation(command, result);
  }

  private async renderOperation(command: Command, result: OperationResult) {
    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(async (client) => {
      const response = await this.response(
        client, command.actorId, command.tripId, command.routeId, command.tripRouteIds, result.revision,
      );
      if (response.availability === 'geometry_restricted') {
        throw new BffProblem('ROUTE_GEOMETRY_RESTRICTED');
      }
      return response;
    }));
  }
}

function commandOperation(command: Command, details?: Record<string, unknown>): SaveOperation {
  return {
    kind: command.kind,
    key: command.key,
    actorId: command.actorId,
    fingerprint: command.fingerprint,
    details,
  };
}
