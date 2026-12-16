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
import { uuid } from '../../identity/identity-input.js';
import { GeoAccess } from '../geo-access.js';
import { GeoDatabase } from '../geo-database.js';
import { distanceBetween } from '../providers/geometry.js';
import { GeoProviders } from '../providers/index.js';
import { finalizeDistances } from '../routes/route-geometry.js';
import { buildPoiReplacement } from '../routes/route-poi-replacement.js';
import {
  readRouteDependencies,
  readSnapshot,
  revisionById,
  saveSnapshot,
} from '../routes/route-store.js';
import type {
  Dependency,
  Snapshot,
} from '../routes/route-store.js';
import {
  fitsTripScope,
  PoiAccess,
} from './poi-access.js';
import {
  getPoiRows,
  lockTripPoiLayer,
  poiView,
} from './poi-data.js';
import type { PoiRow } from './poi-data.js';
import { assertNewPoiLinks } from './poi-duplicate-policy.js';
import {
  lockReplacementRoutes,
  readPoiLayer,
  relatedReplacementCommands,
  replacementReceipt,
  replacementRouteHeads,
  replacementToUndo,
  saveReplacementCommand,
  writePoiLayer,
} from './poi-replacement-store.js';
import type {
  PoiLayerLink,
  PoiReplacementPair,
  ReplacementHistory,
  ReplacementResult,
  ReplacementRouteHead,
} from './poi-replacement-store.js';

type Context = PoiReplacementPair & { tripId: string; actorId: string };
type PoiCard = PoiRow & { category_label: string };
type Cards = Map<string, PoiCard>;
type SourceRoute = { routeId: string; revisionId: string; version: string; snapshot: Snapshot };
type PreviewRoute = { source: SourceRoute; changes: Awaited<ReturnType<typeof buildPoiReplacement>> };
type Action = 'preview' | 'apply';

export function poiReplacementInput(value: unknown, apply: true): PoiReplacementPair & { preview_token: string };
export function poiReplacementInput(value: unknown, apply?: false): PoiReplacementPair;
export function poiReplacementInput(value: unknown, apply = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const body = value as Record<string, unknown>;
  const allowed = apply ? ['source_poi_id', 'target_poi_id', 'preview_token'] : ['source_poi_id', 'target_poi_id'];
  if (Object.keys(body).some(name => !allowed.includes(name))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const source = uuid(body.source_poi_id).toLowerCase();
  const target = uuid(body.target_poi_id).toLowerCase();
  const token = body.preview_token;
  if (source === target || (apply && (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { source_poi_id: source, target_poi_id: target, ...(apply ? { preview_token: token } : {}) };
}

function fingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function sameLayer(first: PoiLayerLink[], second: PoiLayerLink[]) {
  return first.length === second.length && first.every((value, index) => {
    const other = second[index]!;
    return value.poi_id === other.poi_id && value.attached === other.attached && value.hidden === other.hidden;
  });
}

function replacementHit(row: PoiCard, actorId: string, inTrip: boolean, distance: number) {
  return {
    poi: poiView(row, actorId === row.author_user_id),
    category_label: row.category_label,
    in_trip: inTrip,
    distance_m: distance,
  };
}

function inTrip(layer: PoiLayerLink, row: PoiRow, tripId: string) {
  return !layer.hidden && (layer.attached || row.scope_trip_id === tripId);
}

function implicitMembership(tripId: string, source: PoiRow, target: PoiRow) {
  return { source: source.scope_trip_id === tripId, target: target.scope_trip_id === tripId };
}

function changed() {
  return new BffProblem('POI_REPLACEMENT_PREVIEW_CHANGED');
}

function conflict() {
  return new BffProblem('POI_REPLACEMENT_CONFLICT');
}

function cardIds(ctx: PoiReplacementPair, dependencies: Dependency[]) {
  return [...new Set([ctx.source_poi_id, ctx.target_poi_id, ...dependencies.map(item => item.poi_id)])].sort();
}

function restrictsPublication(dependencies: Dependency[], cards: Cards) {
  return dependencies.some(({ poi_id, position_revision_id }) => {
    const row = cards.get(poi_id);
    return !row || row.deleted || !row.author_publicly_available || row.visibility !== 'global' || row.moderation_status !== 'approved'
      || row.position_revision_id !== position_revision_id || row.approved_position_revision_id !== position_revision_id;
  });
}

async function sourceRoutes(client: PoolClient, heads: ReplacementRouteHead[]): Promise<SourceRoute[]> {
  const routes: SourceRoute[] = [];
  for (const head of heads) {
    if (head.uses_source && head.revision_id && head.version) {
      routes.push({
        routeId: head.route_id,
        revisionId: head.revision_id,
        version: head.version,
        snapshot: await readSnapshot(client, head.route_id, head.version),
      });
    }
  }
  return routes;
}

@Injectable()
export class PoiReplacementService {
  constructor(
    @Inject(GeoDatabase) private readonly database: GeoDatabase,
    @Inject(GeoAccess) private readonly access: GeoAccess,
    @Inject(PoiAccess) private readonly poi: PoiAccess,
    @Inject(GeoProviders) private readonly providers: GeoProviders,
  ) {}

  private async pair(ctx: Context, cards: Cards) {
    const source = cards.get(ctx.source_poi_id);
    const target = cards.get(ctx.target_poi_id);
    if (!source || !target || !await this.poi.canRead(source, ctx.actorId) || !await this.poi.canRead(target, ctx.actorId)) {
      throw new BffProblem('NOT_FOUND');
    }
    if (!fitsTripScope(source, ctx.tripId) || !fitsTripScope(target, ctx.tripId)) {
      throw new BffProblem('POI_SCOPE_RESTRICTED');
    }
    return { source, target };
  }

  private async requireDependencies(ctx: Context, cards: Cards, dependencies: Dependency[]) {
    const positions = new Map(dependencies.map(item => [`${item.poi_id}:${item.position_revision_id}`, item]));
    for (const { poi_id, position_revision_id } of positions.values()) {
      const row = cards.get(poi_id);
      if (!row || row.position_revision_id !== position_revision_id || !fitsTripScope(row, ctx.tripId) || !await this.poi.canRead(row, ctx.actorId)) {
        throw new BffProblem('ROUTE_GEOMETRY_RESTRICTED');
      }
    }
  }

  private async readContext(
    client: PoolClient, ctx: Context, action: Action, routeIds: string[],
    expected?: { stamp: string; routes: SourceRoute[] }, lock = false,
  ) {
    if (!expected) {
      await this.pair(ctx, await getPoiRows(client, cardIds(ctx, []), false));
    }
    const heads = await replacementRouteHeads(client, routeIds, ctx.source_poi_id);
    const routes = expected?.routes ?? await sourceRoutes(client, heads);
    const dependencies = routes.flatMap(route => route.snapshot.dependencies);
    const ids = cardIds(ctx, dependencies);
    const cards = await getPoiRows(client, ids, lock);
    const layer = await readPoiLayer(client, ctx.tripId, [ctx.source_poi_id, ctx.target_poi_id]);
    const { source, target } = await this.pair(ctx, cards);
    const stamp = fingerprint([ctx, heads, layer, ids.map(id => cards.get(id)?.poi_revision_id)]);
    if (expected && stamp !== expected.stamp) {
      throw changed();
    }
    const replacesMarker = inTrip(layer[0]!, source, ctx.tripId);
    if (!replacesMarker && !routes.length) {
      throw action === 'apply' ? changed() : new BffProblem('NOT_FOUND');
    }
    await this.requireDependencies(ctx, cards, dependencies);
    await assertNewPoiLinks(client, [target.poi_id]);
    return {
      cards,
      layer,
      routes,
      source,
      target,
      replacesMarker,
      stamp,
    };
  }

  private async readCurrent(ctx: Context, action: Action, expected?: { stamp: string; routes: SourceRoute[] }) {
    const routeIds = await this.access.tripRouteIds(ctx.actorId, ctx.tripId);
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      return this.readContext(client, ctx, action, routeIds, expected);
    });
  }

  private async build(ctx: Context, action: Action, signal: AbortSignal) {
    const base = await this.readCurrent(ctx, action);
    signal.throwIfAborted();
    const days = await this.providers.withStableGraph(async (providers) => {
      const plans: PreviewRoute[] = [];
      for (const source of base.routes) {
        signal.throwIfAborted();
        const changes = await buildPoiReplacement(providers, source.snapshot, ctx.source_poi_id, {
          poiId: base.target.poi_id,
          position: base.target.position,
          positionRevisionId: base.target.position_revision_id,
        }, signal);
        plans.push({ source, changes });
      }
      return plans;
    });
    const token = days.some(item => item.changes.issue)
      ? undefined
      : fingerprint([base.stamp, days.map(({ changes }) => [changes.snapshot.points, changes.snapshot.dependencies, changes.tracks])]);
    signal.throwIfAborted();
    return { base, days, token };
  }

  async preview(actorId: string, tripId: string, input: PoiReplacementPair, signal: AbortSignal) {
    const ctx = { actorId, tripId, ...input };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await this.previewAttempt(ctx, signal);
      }
      catch (error) {
        if (!(error instanceof BffProblem) || error.code !== 'POI_REPLACEMENT_PREVIEW_CHANGED') {
          throw error;
        }
        signal.throwIfAborted();
      }
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  private async previewAttempt(ctx: Context, signal: AbortSignal) {
    const { base, days, token } = await this.build(ctx, 'preview', signal);
    await this.readCurrent(ctx, 'preview', base);
    signal.throwIfAborted();
    return {
      source: replacementHit(base.source, ctx.actorId, base.replacesMarker, 0),
      target: replacementHit(base.target, ctx.actorId, inTrip(base.layer[1]!, base.target, ctx.tripId), distanceBetween(base.source.position, base.target.position)),
      replaces_marker: base.replacesMarker,
      days: days.map(({ source, changes }) => ({
        route_id: source.routeId,
        route_revision_id: source.revisionId,
        points: changes.points,
        tracks: changes.tracks,
        publication_restricted: restrictsPublication(changes.snapshot.dependencies, base.cards),
        ...(changes.issue
          ? {
              issue: changes.issue,
              issue_points: source.snapshot.points.flatMap((point, index) => point.point_id === changes.issue?.start_point_id
                || point.point_id === changes.issue?.end_point_id
                ? [{ point_id: point.point_id, number: index + 1, ...(point.name && { name: point.name }) }]
                : []),
            }
          : {}),
      })),
      ...(token ? { preview_token: token } : {}),
    };
  }

  private async settled(client: PoolClient, tripId: string, actorId: string, key: string, hash: string) {
    const command = await replacementReceipt(client, tripId, actorId, key);
    if (!command) {
      return undefined;
    }
    const routeIds = await this.access.tripRouteIds(actorId, tripId);
    const ctx: Context = {
      tripId,
      actorId,
      source_poi_id: command.source_poi_id,
      target_poi_id: command.target_poi_id,
    };
    const dependencies: Dependency[] = [];
    for (const route of command.result.routes) {
      if (!routeIds.includes(route.route_id)) {
        throw new BffProblem('NOT_FOUND');
      }
      const revision = await revisionById(client, route.route_id, route.route_revision_id);
      if (!revision) {
        throw new BffProblem('NOT_FOUND');
      }
      dependencies.push(...await readRouteDependencies(client, route.route_id, revision.version));
    }
    const cards = await getPoiRows(client, cardIds(ctx, dependencies), false);
    await this.pair(ctx, cards);
    await this.requireDependencies(ctx, cards, dependencies);
    if (command.fingerprint !== hash) {
      throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
    }
    return command.result;
  }

  async apply(actorId: string, tripId: string, key: string, input: PoiReplacementPair & { preview_token: string }, signal: AbortSignal) {
    const { preview_token, ...pair } = input;
    const ctx = { actorId, tripId, ...pair };
    const hash = fingerprint(['apply', input]);
    await this.access.requireTrip(actorId, tripId);
    const settled = await this.database.transaction(client => this.settled(client, tripId, actorId, key, hash));
    if (settled) {
      return settled;
    }
    let plan;
    try {
      plan = await this.build(ctx, 'apply', signal);
    }
    catch (error) {
      signal.throwIfAborted();
      const completed = await this.database.transaction(client => this.settled(client, tripId, actorId, key, hash));
      if (completed) {
        return completed;
      }
      throw error;
    }
    return this.database.transaction(async (client) => {
      await lockTripPoiLayer(client, tripId);
      const previous = await this.settled(client, tripId, actorId, key, hash);
      if (previous) {
        return previous;
      }
      if (plan.token !== preview_token) {
        throw changed();
      }
      const routes = await this.access.tripRouteIds(actorId, tripId);
      await lockReplacementRoutes(client, routes);
      const currentRoutes = await this.access.tripRouteIds(actorId, tripId);
      if (JSON.stringify(routes) !== JSON.stringify(currentRoutes)) {
        throw changed();
      }
      const current = await this.readContext(client, ctx, 'apply', currentRoutes, plan.base, true);
      signal.throwIfAborted();
      const result = await this.write(client, ctx, key, hash, plan.days, current);
      signal.throwIfAborted();
      return result;
    });
  }

  private async write(
    client: PoolClient, ctx: Context, key: string, hash: string, days: PreviewRoute[],
    state: { layer: PoiLayerLink[]; source: PoiCard; target: PoiCard; replacesMarker: boolean },
  ) {
    const operationId = randomUUID();
    const routes: ReplacementResult['routes'] = [];
    const changes: { routeId: string; before: string; after: string }[] = [];
    let replacedStops = 0;
    for (const { source, changes: update } of days) {
      await finalizeDistances(client, update.snapshot.tracks, 'poi-replacement');
      const revision = await saveSnapshot(client, source.routeId, source.version, update.snapshot, {
        actorId: ctx.actorId,
        key: operationId,
        kind: 'poi-replacement',
        fingerprint: hash,
      });
      routes.push({ route_id: source.routeId, route_revision_id: revision.revision_id });
      changes.push({ routeId: source.routeId, before: source.revisionId, after: revision.revision_id });
      replacedStops += update.points.length;
    }
    const [sourceLayer, targetLayer] = state.layer;
    const afterLayer = state.replacesMarker
      ? [{ ...sourceLayer!, hidden: true }, { ...targetLayer!, attached: targetLayer!.attached || state.target.scope_trip_id !== ctx.tripId, hidden: false }]
      : state.layer;
    await writePoiLayer(client, ctx.tripId, ctx.actorId, state.layer, afterLayer);
    const related = await relatedReplacementCommands(client, ctx.tripId, ctx);
    const result = {
      operation_id: operationId,
      poi_id: ctx.target_poi_id,
      replaced_stops: replacedStops,
      routes,
    };
    await saveReplacementCommand(client, ctx.tripId, ctx.actorId, key, ctx, hash, result, {
      beforeLayer: state.layer,
      afterLayer,
      routes: changes,
      relatedCommands: fingerprint([...related, operationId].sort()),
      implicitMembership: implicitMembership(ctx.tripId, state.source, state.target),
    }, null);
    return result;
  }

  async undo(actorId: string, tripId: string, key: string, operationId: string, signal: AbortSignal) {
    const hash = fingerprint(['undo', operationId]);
    await this.access.requireTrip(actorId, tripId);
    return this.database.transaction(async (client) => {
      await lockTripPoiLayer(client, tripId);
      const previous = await this.settled(client, tripId, actorId, key, hash);
      if (previous) {
        return previous;
      }
      const command = await replacementToUndo(client, tripId, operationId, actorId);
      if (!command?.history) {
        throw new BffProblem('NOT_FOUND');
      }
      const ctx: Context = {
        tripId,
        actorId,
        source_poi_id: command.source_poi_id,
        target_poi_id: command.target_poi_id,
      };
      await this.pair(ctx, await getPoiRows(client, cardIds(ctx, []), false));
      const { beforeLayer, afterLayer, routes, relatedCommands } = command.history;
      const changedIds = routes.map(route => route.routeId);
      await lockReplacementRoutes(client, changedIds);
      const routeIds = await this.access.tripRouteIds(actorId, tripId);
      if (changedIds.some(id => !routeIds.includes(id))) {
        throw conflict();
      }
      const heads = await replacementRouteHeads(client, changedIds, ctx.source_poi_id);
      const layer = await readPoiLayer(client, tripId, [ctx.source_poi_id, ctx.target_poi_id]);
      const related = await relatedReplacementCommands(client, tripId, ctx);
      if (command.undone || relatedCommands !== fingerprint(related) || !sameLayer(layer, afterLayer)
        || routes.some((route, index) => heads[index]?.revision_id !== route.after)) {
        throw conflict();
      }
      const restores = await this.restoreRoutes(client, ctx, routes, command.history.implicitMembership);
      signal.throwIfAborted();
      const undoId = randomUUID();
      const revisions: ReplacementResult['routes'] = [];
      for (const [index, restore] of restores.entries()) {
        const revision = await saveSnapshot(client, restore.routeId, heads[index]!.version, restore.snapshot, {
          actorId,
          key: undoId,
          kind: 'poi-replacement-undo',
          fingerprint: hash,
        }, { version: restore.version });
        revisions.push({ route_id: restore.routeId, route_revision_id: revision.revision_id });
      }
      await writePoiLayer(client, tripId, actorId, layer, beforeLayer);
      const result = {
        operation_id: undoId,
        poi_id: ctx.source_poi_id,
        replaced_stops: command.result.replaced_stops,
        routes: revisions,
      };
      await saveReplacementCommand(client, tripId, actorId, key, ctx, hash, result, null, operationId);
      signal.throwIfAborted();
      return result;
    });
  }

  private async restoreRoutes(
    client: PoolClient, ctx: Context, routes: ReplacementHistory['routes'], expected: ReplacementHistory['implicitMembership'],
  ) {
    const restored: { routeId: string; version: string; snapshot: Snapshot }[] = [];
    const dependencies: Dependency[] = [];
    for (const route of routes) {
      const before = await revisionById(client, route.routeId, route.before);
      const after = await revisionById(client, route.routeId, route.after);
      if (!before || !after) {
        throw conflict();
      }
      const snapshot = await readSnapshot(client, route.routeId, before.version);
      dependencies.push(...snapshot.dependencies, ...await readRouteDependencies(client, route.routeId, after.version));
      restored.push({ routeId: route.routeId, version: before.version, snapshot });
    }
    const cards = await getPoiRows(client, cardIds(ctx, dependencies), true);
    const { source, target } = await this.pair(ctx, cards);
    await this.requireDependencies(ctx, cards, dependencies);
    const current = implicitMembership(ctx.tripId, source, target);
    if (expected?.source !== current.source || expected.target !== current.target) {
      throw conflict();
    }
    return restored;
  }
}
