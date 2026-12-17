import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import {
  duplicatePrimaryJoins,
  duplicatePrimarySql,
  globalPoiRevisionSql,
  noActiveDuplicateLinkSql,
  poiAuthorAvailableSql,
} from './poi-duplicate-policy.js';
import type {
  PlaceSearchScope,
  PoiListInput,
  PoiPosition,
  PoiScope,
  PoiSearchInput,
} from './poi-input.js';

export type ModerationStatus = 'pending' | 'approved' | 'rejected';

interface MediaLink {
  media_id: string;
  href: string;
}

export interface PoiRow {
  poi_id: string;
  author_user_id: string;
  author_publicly_available: boolean;
  poi_revision_id: string;
  version: string;
  position_revision_id: string;
  approved_position_revision_id: string | null;
  category_id: string;
  name: string;
  description: string | null;
  source: string;
  position: PoiPosition;
  visibility: PoiScope['visibility'];
  scope_trip_id: string | null;
  moderation_status: ModerationStatus;
  primary_media_id: string | null;
  deleted: boolean;
  media: MediaLink[];
  updated_at?: Date;
}

const poiFields = `
       p.id AS poi_id, p.author_user_id, r.id AS poi_revision_id, r.version,
       ${poiAuthorAvailableSql('p')} AS author_publicly_available,
       r.position_revision_id, r.approved_position_revision_id, r.category_id, r.name, r.description, r.source,
       jsonb_build_object('lon', public.ST_X(pos.geom), 'lat', public.ST_Y(pos.geom)) AS position,
       r.visibility, r.scope_trip_id, r.moderation_status, r.primary_media_id, r.deleted_at IS NOT NULL AS deleted, r.created_at AS updated_at,
       coalesce((
         SELECT jsonb_agg(
           jsonb_build_object('media_id', m.id, 'href', '/api/v1/pois/' || p.id || '/media/' || m.id)
           ORDER BY m.position
         )
         FROM geo.poi_media m
         WHERE m.poi_id = p.id AND m.deleted_at IS NULL AND m.moderation_status = 'approved'
           AND m.media_type IN ('image/png', 'image/jpeg', 'image/webp')
       ), '[]'::jsonb) AS media`;
const poiRevisions = `
FROM geo.pois p
JOIN geo.poi_revisions r ON r.poi_id = p.id AND r.id = p.head_revision_id
JOIN geo.poi_position_revisions pos ON pos.poi_id = p.id AND pos.id = r.position_revision_id
`;
const candidate = `SELECT ${poiFields} ${poiRevisions}`;

const publiclyReadable = `(${globalPoiRevisionSql('r')} AND ${poiAuthorAvailableSql('p')})`;
export const globallyDiscoverable = `(${publiclyReadable} AND ${noActiveDuplicateLinkSql})`;
export const poiAuthorSourceVersionSql = `coalesce((SELECT source_version FROM geo.place_expert_sources WHERE author_id = $1), 0)::text`;
const notWithdrawnGlobal = `(r.visibility <> 'global' OR ${poiAuthorAvailableSql('p')})`;
const publicEpoch = 'geo.poi_publication_epoch(p.id, r.version)';

export async function requirePoiAuthorAvailable(client: PoolClient, authorId: string) {
  const { rows: [result] } = await client.query<{ available: boolean }>(
    'SELECT geo.poi_author_publicly_available($1) AS available', [authorId],
  );
  if (!result?.available) {
    throw new BffProblem('NOT_FOUND');
  }
}

export function visibleTripPoiSql(trip: string, poi = 'p.id') {
  return `NOT EXISTS (SELECT FROM geo.trip_poi_hides h WHERE (h.trip_id, h.poi_id) = (${trip}, ${poi}))`;
}

function tripPoiMembershipSql(trip: string) {
  return `(coalesce(r.scope_trip_id = ${trip}, false) OR EXISTS (
    SELECT FROM geo.trip_pois tp WHERE (tp.trip_id, tp.poi_id) = (${trip}, p.id)
  )) AND ${visibleTripPoiSql(trip)}`;
}

const inTrip = tripPoiMembershipSql('$2::uuid');
const matchingColumns = `${poiFields}, c.label AS category_label, (${inTrip}) AS in_trip`;
const matchingSource = `${poiRevisions} JOIN geo.poi_categories c ON c.id = r.category_id`;
const referencePosition = 'public.ST_SetSRID(public.ST_MakePoint($3::float8, $4::float8), 4326)::public.geography';
const poiDistance = `public.ST_Distance(pos.geom::public.geography, ${referencePosition})`;
const searchName = `btrim(regexp_replace(translate(lower(normalize(r.name)), 'ё', 'е'), '[[:space:]"''«»„“”‘’–—-]+', ' ', 'g'))`;

interface PoiMatchingRow extends PoiRow {
  category_label: string;
  in_trip: boolean;
}

export type NearbyPoiRow = PoiMatchingRow & { distance_m: number };
export type SearchPoiRow = PoiMatchingRow & { distance_m: number | null };
export type SearchPoiRowsInput = Omit<PoiSearchInput, 'scope'> & { scope: PlaceSearchScope };

function searchScopeSql(scope: '$3' | '$5') {
  return `r.deleted_at IS NULL
       AND ${notWithdrawnGlobal}
       AND ($2::uuid IS NULL OR r.visibility <> 'trip' OR r.scope_trip_id = $2::uuid)
       AND ((${scope} IN ('global', 'all') AND ${globallyDiscoverable})
         OR (${scope} IN ('mine', 'all') AND p.author_user_id = $1::uuid)
         OR (${scope} IN ('trip', 'all') AND (${inTrip}) AND (${publiclyReadable} OR p.author_user_id = $1::uuid OR r.scope_trip_id = $2::uuid)))`;
}

export async function searchPoiRows(
  client: PoolClient, actorId: string | null, input: SearchPoiRowsInput,
  normalizedName: string, offset: number, batch: number,
) {
  const { rows } = await client.query<SearchPoiRow>(
    `SELECT ${matchingColumns}, ${poiDistance} AS distance_m
     ${matchingSource}
     CROSS JOIN LATERAL (SELECT ${searchName} AS value) AS normalized
     WHERE ${searchScopeSql('$5')}
       AND strpos(normalized.value, $6) > 0
       AND ($7::float8 IS NULL OR (
         ($7 <= $9 AND pos.geom OPERATOR(public.&&) public.ST_MakeEnvelope($7, $8, $9, $10, 4326))
         OR ($7 > $9 AND (pos.geom OPERATOR(public.&&) public.ST_MakeEnvelope($7, $8, 180, $10, 4326)
           OR pos.geom OPERATOR(public.&&) public.ST_MakeEnvelope(-180, $8, $9, $10, 4326)))
       ))
     ORDER BY CASE WHEN normalized.value = $6 THEN 0 WHEN strpos(' ' || normalized.value, ' ' || $6) > 0 THEN 1 ELSE 2 END,
       distance_m NULLS LAST, p.id
     OFFSET $11 LIMIT $12`,
    [actorId, input.trip_id ?? null, input.near?.lon ?? null, input.near?.lat ?? null, input.scope,
      normalizedName, ...(input.bbox ?? [null, null, null, null]), offset, batch],
  );
  return rows;
}

export async function searchPoiSelectionRow(
  client: PoolClient, actorId: string, tripId: string, poiId: string, scope: PlaceSearchScope,
) {
  const { rows: [row] } = await client.query<PoiMatchingRow>(
    `SELECT ${matchingColumns} ${matchingSource} WHERE ${searchScopeSql('$3')} AND p.id = $4`,
    [actorId, tripId, scope, poiId],
  );
  return row;
}

export async function nearbyPoiRows(
  client: PoolClient, actorId: string, tripId: string | undefined, point: PoiPosition, categoryId: string, excludedPoiId?: string,
) {
  const { rows } = await client.query<NearbyPoiRow>(
    `SELECT ${matchingColumns}, ${poiDistance} AS distance_m
     ${matchingSource}
     WHERE r.deleted_at IS NULL AND ${notWithdrawnGlobal} AND r.category_id = $5::uuid
       AND (r.visibility <> 'trip' OR r.scope_trip_id = $2::uuid)
       AND (${publiclyReadable} OR ($6::uuid IS NULL AND (p.author_user_id = $1::uuid OR r.scope_trip_id = $2::uuid)))
       AND ($6::uuid IS NULL OR p.id <> $6)
       AND ${noActiveDuplicateLinkSql}
       AND public.ST_DWithin(pos.geom::public.geography, ${referencePosition}, 100)
     ORDER BY distance_m, p.id`,
    [actorId, tripId ?? null, point.lon, point.lat, categoryId, excludedPoiId ?? null],
  );
  return rows;
}

export type PublicAuthorOrder = { poi_id: string; published_at: string | null; order_name: string };
type PublicAuthorRow = PoiRow & PublicAuthorOrder & { category_label: string };

export async function listPublicAuthorPoiRows(client: PoolClient, authorId: string, after: PublicAuthorOrder | null, limit: number) {
  const { rows: [result] } = await client.query<{ total: number; items: PublicAuthorRow[] }>(
    `WITH visible AS MATERIALIZED (
       SELECT p.id, coalesce(fact.first_published_at, history.first_approval) AS published_at,
         CASE WHEN coalesce(fact.first_published_at, history.first_approval) IS NULL
           THEN replace(lower(normalize(r.name)), 'ё', 'е') ELSE '' END COLLATE "C" AS order_name
       FROM geo.pois p JOIN geo.poi_revisions r ON r.poi_id = p.id AND r.id = p.head_revision_id
       LEFT JOIN geo.poi_author_publication_facts fact ON fact.poi_id = p.id
       LEFT JOIN LATERAL (
         SELECT min(r.created_at) FILTER (WHERE ${globalPoiRevisionSql('r')}) AS first_approval
         FROM geo.poi_revisions r WHERE r.poi_id = p.id
         HAVING min(r.version) = 1 AND count(*) = max(r.version)
       ) history ON fact.first_published_at IS NULL
       WHERE p.author_user_id = $1 AND ${globallyDiscoverable}
     ), selected AS (
       SELECT * FROM visible
       WHERE $2::uuid IS NULL
         OR coalesce(published_at, '-infinity') < coalesce($3::timestamptz, '-infinity')
         OR (published_at IS NOT DISTINCT FROM $3::timestamptz AND (order_name, id) > ($4::text COLLATE "C", $2::uuid))
       ORDER BY published_at DESC NULLS LAST, order_name, id LIMIT $5
     )
     SELECT (SELECT count(*)::int FROM visible) AS total, coalesce((
       SELECT jsonb_agg(to_jsonb(item) ORDER BY selected.published_at DESC NULLS LAST, selected.order_name, selected.id)
       FROM selected JOIN LATERAL (
         SELECT ${poiFields}, category.label AS category_label,
           to_char(selected.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
           selected.order_name
         ${poiRevisions} JOIN geo.poi_categories category ON category.id = r.category_id
         WHERE p.id = selected.id
       ) item ON true
     ), '[]'::jsonb) AS items`,
    [authorId, after?.poi_id ?? null, after?.published_at ?? null, after?.order_name ?? '', limit],
  );
  return result!;
}

export async function getPoiRow(client: PoolClient, poiId: string, lock?: 'share' | 'update') {
  if (lock) {
    const { rowCount } = await client.query(
      `SELECT id FROM geo.pois WHERE id = $1 ${lock === 'share' ? 'FOR SHARE' : 'FOR UPDATE'}`,
      [poiId],
    );
    if (!rowCount) {
      return undefined;
    }
  }
  const { rows: [row] } = await client.query<PoiRow>(`${candidate} WHERE p.id = $1`, [poiId]);
  return row;
}

export async function getPoiDetailRow(client: PoolClient, poiId: string, reportRevision = false) {
  const { rows: [row] } = await client.query<PoiRow & { primary_poi_id: string | null; report_revision_id?: string | null }>(
    `SELECT ${poiFields}, ${duplicatePrimarySql} AS primary_poi_id
     ${reportRevision ? ', rr.revision_id AS report_revision_id' : ''}
     ${poiRevisions} ${duplicatePrimaryJoins}
     ${reportRevision ? 'LEFT JOIN geo.poi_report_public_revisions rr ON rr.poi_id = p.id' : ''}
     WHERE p.id = $1`, [poiId],
  );
  return row;
}

export async function listPublicPoiDetailRows(client: PoolClient, ids: readonly string[]) {
  const { rows } = await client.query<PoiRow & { primary_poi_id: string | null }>(
    `SELECT ${poiFields}, ${duplicatePrimarySql} AS primary_poi_id ${poiRevisions} ${duplicatePrimaryJoins}
     WHERE p.id = ANY($1::uuid[]) AND ${publiclyReadable}`, [ids],
  );
  return rows;
}

export type PublicPoiPublicationSource = { publicEpoch: string; authorId: string; name: string; positionRevisionId: string };

export async function listPublicPoiPublicationSources(client: PoolClient, ids: readonly string[]): Promise<Map<string, PublicPoiPublicationSource>> {
  const { rows } = await client.query<Omit<PublicPoiPublicationSource, 'publicEpoch'> & { poi_id: string; publicEpoch: string | null }>(
    `SELECT p.id AS poi_id, ${publicEpoch} AS "publicEpoch",
       p.author_user_id AS "authorId", r.name, r.position_revision_id AS "positionRevisionId"
     FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
     WHERE p.id = ANY($1::uuid[]) AND ${publiclyReadable}`,
    [ids],
  );
  return new Map(rows.flatMap(({ poi_id, publicEpoch, ...source }) => publicEpoch ? [[poi_id, { ...source, publicEpoch }]] : []));
}

export async function listPublicPoiEpochs(client: PoolClient, ids: readonly string[]) {
  const sources = await listPublicPoiPublicationSources(client, ids);
  return new Map([...sources].map(([id, source]) => [id, source.publicEpoch]));
}

export async function listOwnedPoiPublicationHistory(client: PoolClient, authorId: string, ids: readonly string[]) {
  const { rows } = await client.query<{ poi_id: string; was_public: boolean }>(
    `SELECT p.id AS poi_id, EXISTS (
       SELECT FROM geo.poi_revisions previous_revision
       WHERE previous_revision.poi_id = p.id AND ${globalPoiRevisionSql('previous_revision')}
     ) AS was_public
     FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
     WHERE p.author_user_id = $1 AND p.id = ANY($2::uuid[])
       AND r.deleted_at IS NULL AND r.visibility IN ('global', 'private')`,
    [authorId, ids],
  );
  return new Map(rows.map(({ poi_id, was_public }) => [poi_id, was_public]));
}

export async function lockPoiRows(client: PoolClient, ids: readonly string[]): Promise<void> {
  if (ids.length) {
    await client.query('SELECT id FROM geo.pois WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE', [ids]);
  }
}

export async function getPoiRows(client: PoolClient, ids: string[], lock: boolean) {
  if (lock) {
    await lockPoiRows(client, ids);
  }
  const { rows } = await client.query<PoiRow & { category_label: string }>(
    `SELECT ${poiFields}, c.label AS category_label ${matchingSource} WHERE p.id = ANY($1::uuid[])`, [ids],
  );
  return new Map(rows.map(row => [row.poi_id, row]));
}

export async function lockTripPoiLayer(client: PoolClient, tripId: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`geo.trip_pois:${tripId}`]);
}

export async function hasVisibleTripPoiLink(client: PoolClient, tripId: string, poiId: string) {
  const { rowCount } = await client.query(
    `SELECT FROM geo.trip_pois WHERE (trip_id, poi_id) = ($1, $2) AND ${visibleTripPoiSql('$1', '$2')}`, [tripId, poiId],
  );
  return Boolean(rowCount);
}

export async function listPoiRows(
  client: PoolClient,
  actorId: string | null,
  input: PoiListInput,
  after: string | null,
  batch: number,
) {
  const { scope, trip_id: tripId, q, bbox } = input;
  const { rows } = await client.query<PoiRow>(
    `${candidate}
    WHERE r.deleted_at IS NULL
      AND ${notWithdrawnGlobal}
      AND ($1::uuid IS NULL OR p.id > $1)
      AND (
        ($2::text = 'global' AND ${globallyDiscoverable})
        OR ($2 = 'mine' AND p.author_user_id = $3::uuid)
        OR ($2 = 'trip' AND (${tripPoiMembershipSql('$4::uuid')}))
      )
      AND ($5::text IS NULL OR strpos(lower(r.name), lower($5)) > 0)
      AND ($6::float8 IS NULL OR pos.geom OPERATOR(public.&&) public.ST_MakeEnvelope($6, $7, $8, $9, 4326))
    ORDER BY p.id LIMIT $10`,
    [after, scope, actorId, tripId ?? null, q ?? null, ...(bbox ?? [null, null, null, null]), batch],
  );
  return rows;
}

export function poiView(row: PoiRow, editable: boolean, primaryPoiId?: string | null) {
  return {
    poi_id: row.poi_id,
    category_id: row.category_id,
    name: row.name,
    ...(row.description !== null ? { description: row.description } : {}),
    ...(primaryPoiId ? { primary_poi_id: primaryPoiId } : {}),
    ...(isReadablePublicPoi(row) ? { author_user_id: row.author_user_id } : {}),
    position: row.position,
    ...(editable
      ? {
          poi_revision_id: row.poi_revision_id,
          visibility: row.visibility,
          moderation_status: row.moderation_status,
          ...(row.scope_trip_id ? { scope_trip_id: row.scope_trip_id } : {}),
        }
      : {}),
    media: row.media,
  };
}

export function isPublicPoi(row: PoiRow) {
  return !row.deleted && row.visibility === 'global' && row.moderation_status === 'approved'
    && row.approved_position_revision_id === row.position_revision_id;
}

export function isReadablePublicPoi(row: PoiRow) {
  return row.author_publicly_available && isPublicPoi(row);
}

export function isWithdrawnGlobalPoi(row: PoiRow) {
  return row.visibility === 'global' && !row.author_publicly_available;
}

export async function listPublicationPoiRows<T>(client: PoolClient, authorId: string | null, after: string | null, limit: number) {
  const { rows } = await client.query<PoiRow & { workflow: T | null }>(
    `SELECT ${poiFields}, CASE WHEN w.poi_id IS NOT NULL THEN to_jsonb(w) END AS workflow
       ${poiRevisions} LEFT JOIN geo.poi_publications w ON w.poi_id = p.id
       WHERE ($2::uuid IS NULL OR p.id > $2) AND r.visibility IN ('global', 'private') AND r.deleted_at IS NULL
         AND ${poiAuthorAvailableSql('p')}
         AND (($1::uuid IS NOT NULL AND p.author_user_id = $1) OR ($1::uuid IS NULL AND w.state = 'pending'))
       ORDER BY p.id LIMIT $3`,
    [authorId, after, limit],
  );
  return rows;
}

export function visibilityView(row: PoiRow) {
  return {
    poi_id: row.poi_id,
    poi_revision_id: row.poi_revision_id,
    visibility: row.visibility,
    moderation_status: row.moderation_status,
  };
}

export async function storePosition(client: PoolClient, poiId: string, id: string, position: PoiPosition) {
  await client.query(
    'INSERT INTO geo.poi_position_revisions (poi_id, id, geom) VALUES ($1, $2, public.ST_SetSRID(public.ST_MakePoint($3,$4),4326))',
    [poiId, id, position.lon, position.lat],
  );
}

export async function insertRevision(client: PoolClient, row: PoiRow) {
  await client.query(
    `INSERT INTO geo.poi_revisions (
       poi_id, id, version, position_revision_id, approved_position_revision_id,
       category_id, name, description, source, visibility, scope_trip_id,
       moderation_status, primary_media_id, deleted_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,CASE WHEN $14 THEN now() END)`,
    [row.poi_id, row.poi_revision_id, row.version, row.position_revision_id, row.approved_position_revision_id,
      row.category_id, row.name, row.description, row.source, row.visibility, row.scope_trip_id, row.moderation_status,
      row.primary_media_id, row.deleted],
  );
}

export async function advanceHead(client: PoolClient, row: PoiRow) {
  await insertRevision(client, row);
  await client.query('UPDATE geo.pois SET head_revision_id = $2 WHERE id = $1', [row.poi_id, row.poi_revision_id]);
}
