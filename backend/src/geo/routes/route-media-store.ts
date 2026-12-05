import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import type { ImageType } from '../../http/image-format.js';
import type { RouteObjectTarget } from './route-input.js';

export interface GeoImage {
  bytes: Buffer;
  contentType: ImageType;
}

export interface RouteMediaLink {
  id: string;
  source: RouteObjectTarget['kind'];
  object_id: string;
}

export function readRouteMedia(client: PoolClient, routeId: string, version: string) {
  return client.query<RouteMediaLink>(
    `SELECT m.media_id AS id, CASE WHEN m.point_id IS NOT NULL THEN 'point' ELSE 'track' END AS source,
       COALESCE(m.point_id, m.track_id) AS object_id
     FROM geo.route_revision_media m
     LEFT JOIN geo.route_points p ON (p.route_id,p.route_version,p.point_id) = (m.route_id,m.route_version,m.point_id)
     LEFT JOIN geo.tracks t ON (t.route_id,t.route_version,t.track_id) = (m.route_id,m.route_version,m.track_id)
     WHERE (m.route_id,m.route_version) = ($1,$2)
     ORDER BY COALESCE(p.position * 2, t.position * 2 + 1), m.position`,
    [routeId, version],
  ).then(({ rows }) => rows);
}

export async function readRouteImage(client: PoolClient, routeId: string, version: string, mediaId: string) {
  const { rows: [row] } = await client.query<GeoImage>(
    `SELECT f.content_type AS "contentType", f.bytes
     FROM geo.route_revision_media m JOIN geo.route_media f ON (f.route_id,f.id) = (m.route_id,m.media_id)
     WHERE (m.route_id,m.route_version,m.media_id) = ($1,$2,$3)`,
    [routeId, version, mediaId],
  );
  return row;
}

export interface TrackMediaSelection {
  mediaIds: readonly string[];
  to: string;
}

export type TrackMediaTransfer = { from: string; to: string } | { selections: readonly TrackMediaSelection[] };

export function selectMergedMedia(
  media: readonly RouteMediaLink[], pointId: string, trackIds: readonly string[], selected: readonly string[],
) {
  if (media.some(link => link.source === 'point' && link.object_id === pointId)) {
    throw new BffProblem('ROUTE_MERGE_POINT_HAS_DATA');
  }
  const choices = media.filter(link => link.source === 'track' && trackIds.includes(link.object_id));
  const selectedIds = new Set(selected);
  const ordered = choices.filter(link => selectedIds.has(link.id)).map(link => link.id);
  if (ordered.length !== selectedIds.size || (choices.length <= 20 && ordered.length !== choices.length)) {
    throw new BffProblem('INVALID_ROUTE_MERGE');
  }
  return ordered;
}

export async function copyRouteMedia(
  client: PoolClient, routeId: string, fromVersion: string, toVersion: string, track?: TrackMediaTransfer,
) {
  const split = track && 'from' in track ? track : undefined;
  await client.query(
    `INSERT INTO geo.route_revision_media (route_id, route_version, media_id, point_id, track_id, position)
     SELECT m.route_id, $3, m.media_id, p.point_id, t.track_id, m.position
     FROM geo.route_revision_media m
     LEFT JOIN geo.route_points p ON (p.route_id,p.route_version,p.point_id) = (m.route_id,$3,m.point_id)
     LEFT JOIN geo.tracks t ON (t.route_id,t.route_version,t.track_id) = (
       m.route_id,$3,CASE WHEN m.track_id = $4::uuid THEN $5::uuid ELSE m.track_id END
     )
     WHERE (m.route_id,m.route_version) = ($1,$2) AND (p.point_id IS NOT NULL OR t.track_id IS NOT NULL)`,
    [routeId, fromVersion, toVersion, split?.from ?? null, split?.to ?? null],
  );
  const selected = track && 'selections' in track
    ? track.selections.flatMap(({ to, mediaIds }) => mediaIds.map((media_id, position) => ({ media_id, track_id: to, position })))
    : [];
  if (selected.length) {
    const { rowCount } = await client.query(
      `INSERT INTO geo.route_revision_media (route_id, route_version, media_id, track_id, position)
       SELECT $1, $3, s.media_id, s.track_id, s.position
       FROM jsonb_to_recordset($4::jsonb) AS s(media_id uuid, track_id uuid, position integer)
       JOIN geo.route_revision_media m ON (m.route_id, m.route_version, m.media_id) = ($1, $2, s.media_id)
       WHERE m.track_id IS NOT NULL`,
      [routeId, fromVersion, toVersion, JSON.stringify(selected)],
    );
    if (rowCount !== selected.length) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
  }
}

export async function insertRouteMedia(
  client: PoolClient, routeId: string, version: string, target: RouteObjectTarget, image: GeoImage,
) {
  const { rows: [file] } = await client.query<{ id: string }>(
    'INSERT INTO geo.route_media (route_id,content_type,bytes) VALUES ($1,$2,$3) RETURNING id',
    [routeId, image.contentType, image.bytes],
  );
  const { rowCount } = await client.query(
    `INSERT INTO geo.route_revision_media (route_id,route_version,media_id,point_id,track_id,position)
     SELECT $1, $2, $3, $4::uuid, $5::uuid, COALESCE(max(position) + 1, 0)
     FROM geo.route_revision_media WHERE (route_id,route_version) = ($1,$2)
       AND (point_id = $4 OR track_id = $5)
     HAVING count(*) < 20`,
    [routeId, version, file!.id, target.kind === 'point' ? target.id : null, target.kind === 'track' ? target.id : null],
  );
  if (!rowCount) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return file!.id;
}
