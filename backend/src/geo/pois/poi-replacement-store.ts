import type { PoolClient } from 'pg';

export interface PoiReplacementPair {
  source_poi_id: string;
  target_poi_id: string;
}

export interface ReplacementRouteHead {
  route_id: string;
  revision_id: string | null;
  version: string | null;
  uses_source: boolean;
}

export interface PoiLayerLink {
  poi_id: string;
  attached: boolean;
  hidden: boolean;
}

export interface ReplacementResult {
  operation_id: string;
  poi_id: string;
  replaced_stops: number;
  routes: { route_id: string; route_revision_id: string }[];
}

export interface ReplacementHistory {
  beforeLayer: PoiLayerLink[];
  afterLayer: PoiLayerLink[];
  routes: { routeId: string; before: string; after: string }[];
  relatedCommands: string;
  implicitMembership: { source: boolean; target: boolean };
}

interface ReplacementCommand extends PoiReplacementPair {
  fingerprint: string;
  history: ReplacementHistory | null;
  result: ReplacementResult;
}

export async function lockReplacementRoutes(client: PoolClient, routeIds: string[]) {
  await client.query(
    `INSERT INTO geo.route_geometries (route_id)
     SELECT route_id FROM unnest($1::uuid[]) AS route_id ORDER BY route_id ON CONFLICT DO NOTHING`, [routeIds],
  );
  await client.query(
    'SELECT route_id FROM geo.route_geometries WHERE route_id = ANY($1::uuid[]) ORDER BY route_id FOR UPDATE', [routeIds],
  );
}

export async function replacementRouteHeads(client: PoolClient, routeIds: string[], sourceId: string) {
  const { rows } = await client.query<ReplacementRouteHead>(
    `SELECT routes.route_id, v.revision_id, v.version,
       EXISTS (SELECT FROM geo.route_points pt WHERE (pt.route_id, pt.route_version, pt.poi_id) =
         (routes.route_id, v.version, $2::uuid)) AS uses_source
     FROM unnest($1::uuid[]) WITH ORDINALITY AS routes(route_id, day_order)
     LEFT JOIN geo.route_geometries g USING (route_id)
     LEFT JOIN geo.route_geometry_versions v ON (v.route_id, v.version) = (g.route_id, g.head_version)
     ORDER BY routes.day_order`, [routeIds, sourceId],
  );
  return rows;
}

export async function readPoiLayer(client: PoolClient, tripId: string, ids: string[]) {
  const { rows } = await client.query<PoiLayerLink>(
    `SELECT places.poi_id, links.poi_id IS NOT NULL AS attached, hides.poi_id IS NOT NULL AS hidden
     FROM unnest($2::uuid[]) WITH ORDINALITY AS places(poi_id, place_order)
     LEFT JOIN geo.trip_pois links ON (links.trip_id, links.poi_id) = ($1, places.poi_id)
     LEFT JOIN geo.trip_poi_hides hides ON (hides.trip_id, hides.poi_id) = ($1, places.poi_id)
     ORDER BY places.place_order`, [tripId, ids],
  );
  return rows;
}

export async function writePoiLayer(
  client: PoolClient, tripId: string, actorId: string, before: PoiLayerLink[], after: PoiLayerLink[],
) {
  for (const [index, value] of after.entries()) {
    const previous = before[index]!;
    if (previous.attached !== value.attached) {
      await (value.attached
        ? client.query(
            'INSERT INTO geo.trip_pois (trip_id, poi_id, added_by_user_id) VALUES ($1,$2,$3)', [tripId, value.poi_id, actorId],
          )
        : client.query('DELETE FROM geo.trip_pois WHERE (trip_id, poi_id) = ($1,$2)', [tripId, value.poi_id]));
    }
    if (previous.hidden !== value.hidden) {
      await (value.hidden
        ? client.query('INSERT INTO geo.trip_poi_hides (trip_id, poi_id) VALUES ($1,$2)', [tripId, value.poi_id])
        : client.query('DELETE FROM geo.trip_poi_hides WHERE (trip_id, poi_id) = ($1,$2)', [tripId, value.poi_id]));
    }
  }
}

export async function replacementReceipt(client: PoolClient, tripId: string, actorId: string, key: string) {
  const { rows: [command] } = await client.query<ReplacementCommand>(
    `SELECT source_poi_id, target_poi_id, fingerprint, history, result
     FROM geo.poi_replacement_commands WHERE (trip_id, actor_id, idempotency_key) = ($1,$2,$3)`, [tripId, actorId, key],
  );
  return command;
}

export async function relatedReplacementCommands(client: PoolClient, tripId: string, pair: PoiReplacementPair) {
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM geo.poi_replacement_commands WHERE trip_id = $1
       AND (source_poi_id = ANY($2::uuid[]) OR target_poi_id = ANY($2::uuid[])) ORDER BY id`,
    [tripId, [pair.source_poi_id, pair.target_poi_id]],
  );
  return rows.map(({ id }) => id);
}

export async function replacementToUndo(client: PoolClient, tripId: string, operationId: string, actorId: string) {
  const { rows: [command] } = await client.query<ReplacementCommand & { undone: boolean }>(
    `SELECT source_poi_id, target_poi_id, fingerprint, history, result,
       EXISTS (SELECT FROM geo.poi_replacement_commands u WHERE u.undo_of = c.id) AS undone
     FROM geo.poi_replacement_commands c WHERE (c.trip_id, c.id, c.actor_id) = ($1,$2,$3) AND c.undo_of IS NULL`,
    [tripId, operationId, actorId],
  );
  return command;
}

export async function saveReplacementCommand(
  client: PoolClient, tripId: string, actorId: string, key: string, input: PoiReplacementPair, fingerprint: string,
  result: ReplacementResult, history: ReplacementHistory | null, undoOf: string | null,
) {
  await client.query(
    `INSERT INTO geo.poi_replacement_commands
       (id, trip_id, actor_id, idempotency_key, source_poi_id, target_poi_id, fingerprint, result, history, undo_of)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)`,
    [result.operation_id, tripId, actorId, key, input.source_poi_id, input.target_poi_id, fingerprint, JSON.stringify(result),
      history ? JSON.stringify(history) : null, undoOf],
  );
}
