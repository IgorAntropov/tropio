import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import type { Revision } from './route-store.js';

export type GeometryStatus = 'ready' | 'needs_rebuild';

export type PhotoOrigin = { media_id: string; source_route_id: string; source_media_id: string };

export function readDayCopyDependencies(client: PoolClient, routeId: string, version: string) {
  return readRouteCopyDependencies(client, [{ routeId, version }]);
}

export async function readRouteCopyDependencies(client: PoolClient, routes: readonly { routeId: string; version: string }[]) {
  const { rows } = await client.query<{ route_id: string; poi_id: string; position_revision_id: string | null }>(
    `WITH requested AS (
       SELECT * FROM unnest($1::uuid[], $2::bigint[]) AS route(route_id, route_version)
     ), dependencies AS (
       SELECT d.route_id, d.poi_id, d.position_revision_id
       FROM geo.route_poi_dependencies d JOIN requested USING (route_id, route_version)
     )
     SELECT route_id, poi_id, position_revision_id FROM dependencies
     UNION ALL
     SELECT DISTINCT point.route_id, point.poi_id, NULL::uuid
     FROM geo.route_points point JOIN requested USING (route_id, route_version)
     WHERE point.poi_id IS NOT NULL
       AND NOT EXISTS (SELECT FROM dependencies WHERE dependencies.route_id = point.route_id AND dependencies.poi_id = point.poi_id)`,
    [routes.map(({ routeId }) => routeId), routes.map(({ version }) => version)],
  );
  return rows;
}

export async function copyDayGeometry(
  client: PoolClient, sourceRouteId: string, sourceVersion: string, targetRouteId: string, allowEmpty = false,
) {
  const { rows: [revision] } = await client.query<Revision & { status: GeometryStatus }>(
    `INSERT INTO geo.route_geometry_versions (route_id, version, status, distance_m, ascent_m, descent_m)
     SELECT $3, 1, status, distance_m, ascent_m, descent_m
     FROM geo.route_geometry_versions WHERE (route_id, version) = ($1, $2) AND sealed
       AND ($4::boolean OR EXISTS (SELECT FROM geo.tracks WHERE (route_id, route_version) = ($1, $2)))
     RETURNING revision_id, version, status`,
    [sourceRouteId, sourceVersion, targetRouteId, allowEmpty],
  );
  if (!revision) {
    throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
  }
  const args = [sourceRouteId, sourceVersion, targetRouteId, revision.version];
  await client.query(
    `INSERT INTO geo.route_points (route_id, route_version, position, geom, requested_geom, snapped_geom, name, description,
       point_type, poi_id, schedule_start_time, schedule_end_time, schedule_timezone)
     SELECT $3, $4, position, geom, requested_geom, snapped_geom, name, description, point_type, poi_id,
       schedule_start_time, schedule_end_time, schedule_timezone
     FROM geo.route_points WHERE (route_id, route_version) = ($1, $2)`, args,
  );
  await client.query(
    `INSERT INTO geo.tracks (route_id, route_version, position, start_point_id, end_point_id, geom, geometry_preserved, build_mode,
       transport_mode, status, name, description, difficulty, distance_m, estimated_duration_s, ascent_m, descent_m,
       min_elevation_m, max_elevation_m, surface_override, routing_provider, route_source_version, elevation_profile, ferry,
       schedule_start_time, schedule_end_time, schedule_timezone)
     SELECT $3, $4, t.position, target_start.point_id, target_end.point_id, t.geom, t.geometry_preserved, t.build_mode,
       t.transport_mode, t.status, t.name, t.description, t.difficulty, t.distance_m, t.estimated_duration_s, t.ascent_m, t.descent_m,
       t.min_elevation_m, t.max_elevation_m, t.surface_override, t.routing_provider, t.route_source_version, t.elevation_profile, t.ferry,
       t.schedule_start_time, t.schedule_end_time, t.schedule_timezone
     FROM geo.tracks t
     JOIN geo.route_points source_start
       ON (source_start.route_id, source_start.route_version, source_start.point_id) = ($1, $2, t.start_point_id)
     JOIN geo.route_points source_end
       ON (source_end.route_id, source_end.route_version, source_end.point_id) = ($1, $2, t.end_point_id)
     JOIN geo.route_points target_start
       ON (target_start.route_id, target_start.route_version, target_start.position) = ($3, $4, source_start.position)
     JOIN geo.route_points target_end
       ON (target_end.route_id, target_end.route_version, target_end.position) = ($3, $4, source_end.position)
     WHERE (t.route_id, t.route_version) = ($1, $2)`, args,
  );
  await client.query(
    `INSERT INTO geo.track_surfaces (route_id, route_version, track_id, position, from_fraction, to_fraction, surface_type, source)
     SELECT $3, $4, target.track_id, s.position, s.from_fraction, s.to_fraction, s.surface_type, s.source
     FROM geo.track_surfaces s
     JOIN geo.tracks original ON (original.route_id, original.route_version, original.track_id) = ($1, $2, s.track_id)
     JOIN geo.tracks target ON (target.route_id, target.route_version, target.position) = ($3, $4, original.position)
     WHERE (s.route_id, s.route_version) = ($1, $2)`, args,
  );
  await client.query(
    `INSERT INTO geo.route_poi_dependencies (route_id, route_version, poi_id, position_revision_id)
     SELECT $3, $4, poi_id, position_revision_id
     FROM geo.route_poi_dependencies WHERE (route_id, route_version) = ($1, $2)`, args,
  );
  return revision;
}

export function attachCopiedDayPois(client: PoolClient, targetTripId: string, targetRouteId: string, version: string, actorId: string) {
  return client.query(
    `INSERT INTO geo.trip_pois (trip_id, poi_id, added_by_user_id)
     SELECT DISTINCT $1::uuid, poi_id, $4::uuid FROM geo.route_points
     WHERE (route_id, route_version) = ($2, $3) AND poi_id IS NOT NULL
     ON CONFLICT (trip_id, poi_id) DO NOTHING`,
    [targetTripId, targetRouteId, version, actorId],
  );
}

export async function copyDayPhotos(
  client: PoolClient, sourceRouteId: string, sourceVersion: string, targetRouteId: string, version: string, actorId: string,
) {
  const { rows: [result] } = await client.query<{ photo_origins: PhotoOrigin[]; source_count: number }>(
    `WITH origins AS (
       SELECT (edit.operation_details->>'media_id')::uuid AS media_id, edit.route_id AS source_route_id,
         (edit.operation_details->>'media_id')::uuid AS source_media_id
       FROM geo.route_edit_operations edit
       WHERE edit.route_id = $1 AND edit.actor_user_id = $5 AND edit.kind = 'media'
       UNION ALL
       SELECT origin.media_id, origin.source_route_id, origin.source_media_id
       FROM geo.route_edit_operations copied
       CROSS JOIN LATERAL jsonb_to_recordset(copied.operation_details->'photo_origins')
         AS origin(media_id uuid, source_route_id uuid, source_media_id uuid)
       JOIN geo.route_edit_operations upload ON upload.route_id = origin.source_route_id AND upload.actor_user_id = $5
         AND upload.kind = 'media' AND upload.operation_details->>'media_id' = origin.source_media_id::text
       WHERE copied.route_id = $1 AND copied.kind IN ('day-copy', 'trip-copy')
     ), eligible AS (
       SELECT gen_random_uuid() AS id, target_point.point_id, target_track.track_id, image.content_type, image.bytes,
         (row_number() OVER (PARTITION BY media.point_id, media.track_id ORDER BY media.position) - 1)::integer AS position,
         origin.source_route_id, origin.source_media_id
       FROM geo.route_revision_media media
       JOIN origins origin USING (media_id)
       JOIN geo.route_media image ON (image.route_id, image.id) = (media.route_id, media.media_id)
       LEFT JOIN geo.route_points source_point ON (source_point.route_id, source_point.route_version, source_point.point_id) = ($1, $2, media.point_id)
       LEFT JOIN geo.tracks source_track ON (source_track.route_id, source_track.route_version, source_track.track_id) = ($1, $2, media.track_id)
       LEFT JOIN geo.route_points target_point ON (target_point.route_id, target_point.route_version, target_point.position) = ($3, $4, source_point.position)
       LEFT JOIN geo.tracks target_track ON (target_track.route_id, target_track.route_version, target_track.position) = ($3, $4, source_track.position)
       WHERE (media.route_id, media.route_version) = ($1, $2)
     ), files AS (
       INSERT INTO geo.route_media (route_id, id, content_type, bytes)
       SELECT $3, id, content_type, bytes FROM eligible RETURNING id
     ), links AS (
       INSERT INTO geo.route_revision_media (route_id, route_version, media_id, point_id, track_id, position)
       SELECT $3, $4, id, point_id, track_id, position FROM eligible JOIN files USING (id) RETURNING media_id
     )
     SELECT coalesce(jsonb_agg(jsonb_build_object('media_id', id, 'source_route_id', source_route_id,
         'source_media_id', source_media_id)), '[]'::jsonb) AS photo_origins,
       (SELECT count(*)::integer FROM geo.route_revision_media WHERE (route_id, route_version) = ($1, $2)) AS source_count
     FROM eligible JOIN links ON links.media_id = eligible.id`,
    [sourceRouteId, sourceVersion, targetRouteId, version, actorId],
  );
  return result!;
}
