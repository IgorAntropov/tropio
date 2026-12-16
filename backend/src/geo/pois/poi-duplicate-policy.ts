import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';

export function globalPoiRevisionSql(revision: 'r' | 'primary_revision' | 'previous_revision') {
  return `(${revision}.deleted_at IS NULL AND ${revision}.visibility = 'global' AND ${revision}.moderation_status = 'approved'
    AND ${revision}.approved_position_revision_id = ${revision}.position_revision_id)`;
}

export function poiAuthorAvailableSql(poi: 'p' | 'primary_poi') {
  return `geo.poi_author_publicly_available(${poi}.author_user_id)`;
}

export const noActiveDuplicateLinkSql = `NOT EXISTS (
  SELECT FROM geo.poi_duplicate_links duplicate_link WHERE duplicate_link.duplicate_poi_id = p.id
)`;

export const duplicatePrimaryJoins = `
  LEFT JOIN geo.poi_duplicate_links duplicate_link ON duplicate_link.duplicate_poi_id = p.id
  LEFT JOIN geo.pois primary_poi ON primary_poi.id = duplicate_link.primary_poi_id
  LEFT JOIN geo.poi_revisions primary_revision ON (primary_revision.poi_id, primary_revision.id) = (primary_poi.id, primary_poi.head_revision_id)
`;

export const duplicatePrimarySql = `CASE WHEN ${globalPoiRevisionSql('r')} AND ${globalPoiRevisionSql('primary_revision')}
  AND ${poiAuthorAvailableSql('p')} AND ${poiAuthorAvailableSql('primary_poi')}
  AND p.duplicate_conditions_revision_id = duplicate_link.duplicate_conditions_revision_id
  AND primary_poi.duplicate_conditions_revision_id = duplicate_link.primary_conditions_revision_id
  THEN duplicate_link.primary_poi_id END`;

export async function assertNewPoiLinks(client: PoolClient, poiIds: readonly string[]): Promise<void> {
  if (!poiIds.length) {
    return;
  }
  const { rows: [duplicate] } = await client.query<{ primary_poi_id: string | null }>(
    `SELECT ${duplicatePrimarySql} AS primary_poi_id
     FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
     ${duplicatePrimaryJoins}
     WHERE duplicate_link.duplicate_poi_id = ANY($1::uuid[]) ORDER BY p.id LIMIT 1`,
    [poiIds],
  );
  if (duplicate) {
    throw new BffProblem('POI_MERGED', duplicate.primary_poi_id ? { primaryPoiId: duplicate.primary_poi_id } : undefined);
  }
}

export async function findMergedPoiIds(client: PoolClient, poiIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (!poiIds.length) {
    return new Set();
  }
  const { rows } = await client.query<{ duplicate_poi_id: string }>(
    'SELECT duplicate_poi_id FROM geo.poi_duplicate_links WHERE duplicate_poi_id = ANY($1::uuid[])', [poiIds],
  );
  return new Set(rows.map(({ duplicate_poi_id }) => duplicate_poi_id));
}
