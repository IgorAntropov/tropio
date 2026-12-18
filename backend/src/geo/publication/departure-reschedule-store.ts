import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { lockTripPoiLayer } from '../pois/poi-data.js';
import { deriveRescheduledRoute } from '../routes/route-store.js';
import type { Revision } from '../routes/route-store.js';
import {
  heldSummaries,
  lockBatch,
  manifestHash,
  selectedPois,
} from './publication-store.js';
import type { GeoManifest } from './publication-store.js';

type HeldRevision = Revision & { route_id: string };

interface Preparation {
  source_operation_id: string;
  source_manifest_hash: string;
  request_hash: string;
  manifest_hash: string | null;
  active: boolean;
  trip_id: string;
}

async function preparation(client: PoolClient, operationId: string) {
  const { rows: [result] } = await client.query<Preparation>(
    `SELECT p.source_operation_id, p.source_manifest_hash, p.request_hash, b.manifest_hash, b.active, b.trip_id
     FROM geo.route_hold_batches b LEFT JOIN geo.departure_reschedule_preparations p ON p.operation_id = b.travel_operation_id
     WHERE b.travel_operation_id = $1 FOR UPDATE OF b`, [operationId],
  );
  if (result && !result.active) {
    throw new BffProblem('PUBLICATION_CANCELLED');
  }
  return result;
}

function assertPreparation(prepared: Preparation | undefined, source: GeoManifest) {
  if (prepared?.trip_id !== source.tripId || prepared.source_operation_id !== source.operationId
    || prepared.source_manifest_hash !== manifestHash(source)) {
    throw new BffProblem('PUBLICATION_PRECONDITION_FAILED');
  }
  return prepared;
}

async function exactHeads(client: PoolClient, source: GeoManifest, lock: boolean) {
  const routeIds = source.routes.map(route => route.route_id);
  if (lock) {
    await client.query('SELECT route_id FROM geo.route_geometries WHERE route_id = ANY($1::uuid[]) ORDER BY route_id FOR UPDATE', [routeIds]);
  }
  const { rows } = await client.query<HeldRevision>(
    `SELECT g.route_id, v.version, v.revision_id FROM geo.route_geometries g
     JOIN geo.route_geometry_versions v ON (v.route_id, v.version) = (g.route_id, g.head_version)
     WHERE g.route_id = ANY($1::uuid[])`, [routeIds],
  );
  const byId = new Map(rows.map(row => [row.route_id, row]));
  return source.routes.map((route) => {
    const head = byId.get(route.route_id);
    if (head?.revision_id !== route.route_revision_id) {
      throw new BffProblem('ROUTE_REVISION_CONFLICT');
    }
    return head;
  });
}

async function heldManifest(client: PoolClient, source: GeoManifest) {
  const [summary] = await heldSummaries(client, [source], true);
  if (!summary) {
    throw new BffProblem('POI_PUBLICATION_RESTRICTED');
  }
  await selectedPois(client, source, true);
}

export async function assertRescheduleSource(client: PoolClient, source: GeoManifest, lock = false) {
  const heads = await exactHeads(client, source, lock);
  await heldManifest(client, source);
  return heads;
}

async function existingTarget(client: PoolClient, source: GeoManifest, targetId: string) {
  const { rows } = await client.query<HeldRevision>(
    `SELECT h.route_id, h.route_version AS version, v.revision_id FROM geo.route_geometry_holds h
     JOIN geo.route_geometry_versions v ON (v.route_id, v.version) = (h.route_id, h.route_version)
     WHERE h.travel_operation_id = $1`, [targetId],
  );
  const byId = new Map(rows.map(row => [row.route_id, row.revision_id]));
  return {
    ...source,
    operationId: targetId,
    routes: source.routes.map((route) => {
      const revisionId = byId.get(route.route_id);
      if (!revisionId) {
        throw new BffProblem('PUBLICATION_PRECONDITION_FAILED');
      }
      return { ...route, route_revision_id: revisionId };
    }),
  };
}

export async function prepareReschedule(
  client: PoolClient, source: GeoManifest, targetId: string, calendarDays: number, timeZone: string,
): Promise<GeoManifest> {
  if (source.operationId === targetId || !Number.isSafeInteger(calendarDays) || calendarDays === 0) {
    throw new BffProblem('PUBLICATION_PRECONDITION_FAILED');
  }
  const sourceHash = manifestHash(source);
  const requestHash = createHash('sha256').update(JSON.stringify([source.operationId, sourceHash, calendarDays, timeZone])).digest('hex');
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`geo.departure-reschedule.${targetId}`]);
  const previous = await preparation(client, targetId);
  if (previous) {
    assertPreparation(previous, source);
    if (previous.request_hash !== requestHash) {
      throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
    }
    const target = await existingTarget(client, source, targetId);
    await heldManifest(client, target);
    return target;
  }

  const heads = await assertRescheduleSource(client, source, true);
  const routes: GeoManifest['routes'] = [];
  const revisions: { route_id: string; version: string }[] = [];
  for (const [index, route] of source.routes.entries()) {
    const revision = await deriveRescheduledRoute(client, route.route_id, heads[index]!, calendarDays, timeZone);
    routes.push({ ...route, route_revision_id: revision.revision_id });
    revisions.push({ route_id: route.route_id, version: revision.version });
  }
  const target = { ...source, operationId: targetId, routes };
  const { rowCount } = await client.query(
    `INSERT INTO geo.route_hold_batches (travel_operation_id, trip_id, manifest_hash)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [targetId, source.tripId, manifestHash(target)],
  );
  if (!rowCount) {
    const batch = await lockBatch(client, targetId, source.tripId);
    throw new BffProblem(batch.active ? 'PUBLICATION_PRECONDITION_FAILED' : 'PUBLICATION_CANCELLED');
  }
  await client.query(
    `INSERT INTO geo.route_geometry_holds (travel_operation_id, route_id, route_version)
     SELECT $1, route_id, version FROM jsonb_to_recordset($2::jsonb) AS r(route_id uuid, version bigint)`, [targetId, JSON.stringify(revisions)],
  );
  await client.query(
    'INSERT INTO geo.route_hold_batch_pois (travel_operation_id, poi_id) SELECT $1, unnest($2::uuid[])', [targetId, target.poiIds],
  );
  await client.query(
    `INSERT INTO geo.departure_reschedule_preparations (operation_id, source_operation_id, source_manifest_hash, request_hash)
     VALUES ($1, $2, $3, $4)`, [targetId, source.operationId, sourceHash, requestHash],
  );
  await heldManifest(client, target);
  return target;
}

export async function checkPreparedReschedule(client: PoolClient, source: GeoManifest, target: GeoManifest) {
  const prepared = assertPreparation(await preparation(client, target.operationId), source);
  if (target.tripId !== source.tripId || prepared.manifest_hash !== manifestHash(target)) {
    throw new BffProblem('PUBLICATION_PRECONDITION_FAILED');
  }
}

export async function lockReschedulePublication(client: PoolClient, source: GeoManifest, target: GeoManifest) {
  await lockTripPoiLayer(client, target.tripId);
  await exactHeads(client, source, true);
  await client.query(
    `SELECT id FROM geo.pois WHERE id IN (
       SELECT unnest($1::uuid[]) UNION
       SELECT d.poi_id FROM geo.route_geometry_holds h JOIN geo.route_poi_dependencies d
         ON (d.route_id, d.route_version) = (h.route_id, h.route_version) WHERE h.travel_operation_id = $2
     ) ORDER BY id FOR SHARE`, [target.poiIds, target.operationId],
  );
  await heldManifest(client, source);
}

export async function adoptRescheduledHeads(client: PoolClient, source: GeoManifest, target: GeoManifest) {
  const previous = source.routes.map(({ route_id, route_revision_id }) => ({ route_id, route_revision_id }));
  await client.query(
    `SELECT route_id FROM geo.route_geometries WHERE route_id = ANY($1::uuid[]) ORDER BY route_id FOR UPDATE`,
    [source.routes.map(route => route.route_id)],
  );
  await client.query(
    `UPDATE geo.route_geometries g SET head_version = next.route_version
     FROM jsonb_to_recordset($2::jsonb) AS r(route_id uuid, route_revision_id uuid)
     JOIN geo.route_geometry_versions v ON (v.route_id, v.revision_id) = (r.route_id, r.route_revision_id)
     JOIN geo.route_geometry_holds next ON next.route_id = r.route_id AND next.travel_operation_id = $1
     WHERE (g.route_id, g.head_version) = (v.route_id, v.version) AND g.head_version <> next.route_version`,
    [target.operationId, JSON.stringify(previous)],
  );
}
