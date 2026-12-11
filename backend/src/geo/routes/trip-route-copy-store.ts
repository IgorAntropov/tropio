import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import type {
  TripRouteCopyResult,
  TripRouteCopyScope,
} from './trip-route-copies.js';

export type SourceRouteHead = {
  routeId: string;
  version: string | null;
  revisionId: string | null;
  hasTracks: boolean;
  hasFerry: boolean;
};

export async function captureTripRoutes(client: PoolClient, routeIds: readonly string[], sourceTripId: string) {
  const { rows: [capture] } = await client.query<{ heads: SourceRouteHead[]; selection: string[] }>(
    `WITH routes AS (
       SELECT source.route_id, source.position, v.version, v.revision_id
       FROM unnest($1::uuid[]) WITH ORDINALITY AS source(route_id, position)
       LEFT JOIN geo.route_geometries head USING (route_id)
       LEFT JOIN geo.route_geometry_versions v ON (v.route_id, v.version) = (head.route_id, head.head_version) AND v.sealed
     ), chosen_pois AS (
       SELECT poi_id FROM geo.trip_pois WHERE trip_id = $2
       UNION
       SELECT p.id FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
       WHERE r.scope_trip_id = $2 AND r.visibility = 'trip' AND r.deleted_at IS NULL
     )
     SELECT coalesce(jsonb_agg(jsonb_build_object('routeId', route_id, 'version', version::text, 'revisionId', revision_id,
       'hasTracks', EXISTS (SELECT FROM geo.tracks t WHERE (t.route_id, t.route_version) = (routes.route_id, routes.version)),
       'hasFerry', EXISTS (SELECT FROM geo.tracks t WHERE (t.route_id, t.route_version) = (routes.route_id, routes.version)
         AND (t.build_mode = 'verified' OR t.ferry IS NOT NULL))) ORDER BY routes.position), '[]'::jsonb) AS heads,
       ARRAY(SELECT chosen_pois.poi_id FROM chosen_pois WHERE NOT EXISTS (
         SELECT FROM geo.trip_poi_hides h WHERE (h.trip_id, h.poi_id) = ($2, chosen_pois.poi_id)
       ) ORDER BY chosen_pois.poi_id) AS selection
     FROM routes`,
    [routeIds, sourceTripId],
  );
  return capture!;
}

export async function assertUnusedTripCopyRoutes(client: PoolClient, targetRouteIds: readonly string[]) {
  const result = await client.query(
    `SELECT 1 FROM geo.route_geometries WHERE route_id = ANY($1::uuid[]) AND head_version IS NOT NULL LIMIT 1`,
    [targetRouteIds],
  );
  if (result.rowCount) {
    throw new BffProblem('ROUTE_REVISION_CONFLICT');
  }
}

export async function tripCopyVersions(client: PoolClient, routes: TripRouteCopyResult['routes']) {
  const expected = routes.flatMap(route => route.routeRevisionId ? [{ routeId: route.targetRouteId, revisionId: route.routeRevisionId }] : []);
  if (!expected.length) {
    return [];
  }
  const { rows } = await client.query<{ routeId: string; version: string }>(
    `SELECT saved.route_id AS "routeId", saved.version FROM geo.route_geometry_versions saved
     JOIN unnest($1::uuid[], $2::uuid[]) AS expected(route_id, revision_id) USING (route_id, revision_id)
     WHERE saved.sealed`,
    [expected.map(({ routeId }) => routeId), expected.map(({ revisionId }) => revisionId)],
  );
  if (rows.length !== expected.length) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return rows;
}

export async function attachTripCopyPois(client: PoolClient, actorId: string, tripId: string, poiIds: readonly string[]) {
  if (poiIds.length) {
    await client.query(
      `INSERT INTO geo.trip_pois (trip_id, poi_id, added_by_user_id)
       SELECT $1, poi_id, $2 FROM unnest($3::uuid[]) AS places(poi_id)
       ON CONFLICT (trip_id, poi_id) DO NOTHING`,
      [tripId, actorId, poiIds],
    );
  }
}

export async function readTripRouteCopy(client: PoolClient, scope: TripRouteCopyScope, requestHash: string) {
  const { rows: [receipt] } = await client.query<{
    operation_id: string; actor_user_id: string; source_trip_id: string; target_trip_id: string; request_hash: string; result: TripRouteCopyResult;
  }>(
    `SELECT operation_id, actor_user_id, source_trip_id, target_trip_id, request_hash, result
     FROM geo.trip_route_copy_batches WHERE operation_id = $1 OR target_trip_id = $2`,
    [scope.operationId, scope.targetTripId],
  );
  if (!receipt) {
    return undefined;
  }
  if (receipt.operation_id !== scope.operationId || receipt.actor_user_id !== scope.actorId || receipt.source_trip_id !== scope.sourceTripId
    || receipt.target_trip_id !== scope.targetTripId || receipt.request_hash !== requestHash) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  return receipt.result;
}

export async function storeTripRouteCopy(
  client: PoolClient, scope: TripRouteCopyScope, requestHash: string, sourceHeads: readonly SourceRouteHead[], result: TripRouteCopyResult,
) {
  await client.query(
    `INSERT INTO geo.trip_route_copy_batches (operation_id, actor_user_id, source_trip_id, target_trip_id, request_hash, source_heads, result)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [scope.operationId, scope.actorId, scope.sourceTripId, scope.targetTripId, requestHash, JSON.stringify(sourceHeads), JSON.stringify(result)],
  );
}
