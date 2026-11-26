import type { PoolClient } from 'pg';
import type { ImageType } from '../../http/image-format.js';
import {
  heldSummaries,
  publicPoiRevisionSql,
} from './publication-store.js';
import type { GeoManifest } from './publication-store.js';

export interface GeoFeedMedia {
  id: string;
  source: 'point' | 'track' | 'poi';
}

export type FeedMediaRow = { id: string } & (
  { source: 'point' | 'track'; route_id: string; route_version: string }
  | { source: 'poi'; poi_id: string; object_key: string; content_type: ImageType }
);

export async function feedMediaRows(client: PoolClient, manifest: GeoManifest, mediaId?: string) {
  const [summary] = await heldSummaries(client, [manifest]);
  if (!summary) {
    return [];
  }

  const { rows } = await client.query<FeedMediaRow>(
    `WITH held AS (
       SELECT h.route_id,h.route_version, route.position
       FROM unnest($2::uuid[]) WITH ORDINALITY AS route(id,position)
       JOIN geo.route_geometry_holds h ON h.route_id = route.id AND h.travel_operation_id = $1
     ), poi_ids AS (
       SELECT unnest($3::uuid[]) AS poi_id
       UNION
       SELECT d.poi_id FROM geo.route_poi_dependencies d JOIN held h USING (route_id,route_version)
     )
     SELECT m.media_id AS id, CASE WHEN m.point_id IS NOT NULL THEN 'point' ELSE 'track' END AS source,
       h.route_id, h.route_version, NULL::uuid AS poi_id, NULL::text AS object_key, NULL::text AS content_type,
       h.position AS day_order, COALESCE(p.position * 2, t.position * 2 + 1) AS object_order, m.position
     FROM held h JOIN geo.route_revision_media m USING (route_id,route_version)
     LEFT JOIN geo.route_points p ON (p.route_id,p.route_version,p.point_id) = (m.route_id,m.route_version,m.point_id)
     LEFT JOIN geo.tracks t ON (t.route_id,t.route_version,t.track_id) = (m.route_id,m.route_version,m.track_id)
     WHERE ($4::uuid IS NULL OR m.media_id = $4)
     UNION ALL
     SELECT m.id, 'poi', NULL, NULL, p.id, m.object_key, m.media_type, NULL, NULL, m.position
     FROM poi_ids s JOIN geo.pois p ON p.id = s.poi_id
     JOIN geo.poi_revisions r ON (r.poi_id,r.id) = (p.id,p.head_revision_id)
     JOIN geo.poi_media m ON m.poi_id = p.id
     WHERE ${publicPoiRevisionSql}
       AND m.deleted_at IS NULL AND m.moderation_status = 'approved'
       AND m.media_type IN ('image/jpeg','image/png','image/webp')
       AND ($4::uuid IS NULL OR m.id = $4)
     ORDER BY day_order NULLS LAST, object_order, poi_id, position, id`,
    [manifest.operationId, manifest.routes.map(route => route.route_id), manifest.poiIds, mediaId ?? null],
  );
  return rows;
}
