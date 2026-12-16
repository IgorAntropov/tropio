import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { imageType } from '../../http/image-format.js';
import type { viewPoiReportPhotoInput } from './poi-reports.input.js';
import type { ReportCase } from './poi-reports.store.js';

const sensitivity = `EXISTS (
  SELECT FROM geo.poi_report_cases linked
  WHERE (linked.poi_id,linked.target_media_id) = (m.poi_id,m.id) AND linked.reason = 'privacy_disclosure'
)`;

export async function readPoiReportPhoto(client: PoolClient, item: ReportCase, currentlyPublic: boolean) {
  if (item.closed_at || item.target_kind !== 'photo') {
    return undefined;
  }
  const { rows: [row] } = await client.query<{
    object_key: string;
    media_type: string;
    sensitive: boolean;
    hidden_at: Date | null;
  }>(
    `SELECT m.object_key, m.media_type, coalesce(h.sensitive, false) OR ${sensitivity} AS sensitive, h.hidden_at
     FROM geo.poi_media m LEFT JOIN geo.poi_report_hidden_media h ON (h.poi_id,h.media_id) = (m.poi_id,m.id)
     WHERE (m.poi_id,m.id) = ($1,$2) AND m.deleted_at IS NULL
       AND CASE WHEN h.media_id IS NOT NULL THEN h.purged_at IS NULL AND h.purge_after > clock_timestamp()
           ELSE $3::boolean AND m.moderation_status = 'approved' END`,
    [item.poi_id, item.target_media_id, currentlyPublic],
  );
  const type = row && imageType(row.media_type);
  return row && type
    ? {
        objectKey: row.object_key,
        contentType: type,
        sensitive: row.sensitive,
        hiddenAt: row.hidden_at?.toISOString() ?? null,
      }
    : undefined;
}

export async function markReportPhotoHidden(client: PoolClient, poiId: string, mediaId: string) {
  await client.query(
    `INSERT INTO geo.poi_report_hidden_media (poi_id,media_id,hidden_at,purge_after,sensitive)
     SELECT classified.poi_id, classified.media_id, hidden_at,
         hidden_at + CASE WHEN classified.sensitive THEN interval '7 days' ELSE interval '30 days' END,
         classified.sensitive
     FROM (SELECT m.poi_id, m.id AS media_id, ${sensitivity} AS sensitive, statement_timestamp() AS hidden_at
           FROM geo.poi_media m WHERE (m.poi_id,m.id) = ($1,$2)) classified`,
    [poiId, mediaId],
  );
}

export function requireEvidenceBasis(sensitive: boolean, input: ReturnType<typeof viewPoiReportPhotoInput>) {
  if (sensitive && !input.basis) {
    throw new BffProblem('INVALID_REQUEST');
  }
}

export async function recordReportPhotoView(
  client: PoolClient, item: ReportCase, actor: string, mediaId: string, input: ReturnType<typeof viewPoiReportPhotoInput>, sensitive: boolean,
) {
  const { rows: [view] } = await client.query<{ id: string }>(
    `INSERT INTO geo.poi_report_photo_views (case_id,actor_id,poi_id,media_id,variant,basis_recorded,sensitive)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [item.case_id, actor, item.poi_id, mediaId, input.variant, Boolean(input.basis), sensitive],
  );
  if (input.basis) {
    await client.query('INSERT INTO geo.poi_report_photo_view_materials (view_id,basis) VALUES ($1,$2)', [view!.id, input.basis]);
  }
}
