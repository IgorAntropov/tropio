import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { isReadablePublicPoi } from './poi-data.js';
import type { PoiRow } from './poi-data.js';
import type { PoiPosition } from './poi-input.js';

export type PublicationOperation = 'save' | 'submit' | 'decide' | 'withdraw' | 'cancel';
export type PublicationState = 'draft' | 'pending' | 'rejected' | 'published';

export interface PublicationRow {
  poi_id: string;
  revision_id: string;
  state: PublicationState;
  category_id: string;
  name: string;
  description: string | null;
  lon: number;
  lat: number;
  media_ids: string[];
  reason: string | null;
  duplicate_reason: string | null;
  updated_at: string | Date;
}

export function publicationDraft(head: PoiRow, workflow?: PublicationRow | null) {
  const position: PoiPosition = workflow ? { lon: workflow.lon, lat: workflow.lat } : head.position;
  const fields = workflow ?? head;
  return {
    category_id: fields.category_id,
    name: fields.name,
    description: fields.description,
    position,
    media_ids: workflow?.media_ids ?? head.media.map(item => item.media_id),
  };
}

export function publicationView(head: PoiRow, workflow: PublicationRow | undefined | null, moderator = false) {
  const published = isReadablePublicPoi(head);
  const { media_ids, ...fields } = publicationDraft(head, workflow);
  const state: PublicationState = workflow?.state ?? (published ? 'published' : 'draft');
  const route = `/api/v1/pois/${head.poi_id}`;
  const date = workflow?.updated_at ?? head.updated_at;
  return {
    poi_id: head.poi_id,
    workflow_revision_id: workflow?.revision_id ?? null,
    state,
    draft: {
      ...fields,
      media: media_ids.map(media_id => ({
        media_id,
        href: state === 'published'
          ? `${route}/media/${media_id}`
          : `${route}/publication/draft-media/${media_id}${moderator ? '?scope=moderation' : ''}`,
      })),
    },
    has_publication: published,
    ...(!moderator && published ? { public_media_ids: head.media.map(photo => photo.media_id) } : {}),
    reason: workflow?.reason ?? null,
    duplicate_reason: workflow?.duplicate_reason ?? null,
    updated_at: typeof date === 'string' ? new Date(date).toISOString() : date!.toISOString(),
  };
}

type PublicationView = ReturnType<typeof publicationView>;
type PublicationReceipt = { fingerprint: string; response: PublicationView };
type PublicationCommand = Readonly<[actorId: string, operation: PublicationOperation, poiId: string, key: string]>;

export async function readWorkflow(client: PoolClient, poiId: string) {
  const { rows: [item] } = await client.query<PublicationRow>('SELECT * FROM geo.poi_publications WHERE poi_id = $1', [poiId]);
  return item;
}

export async function writeWorkflow(client: PoolClient, input: Omit<PublicationRow, 'updated_at'>) {
  const { rows: [item] } = await client.query<PublicationRow>(
    `INSERT INTO geo.poi_publications (poi_id, revision_id, state, category_id, name, description, lon, lat, media_ids, reason, duplicate_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (poi_id) DO UPDATE SET revision_id = EXCLUDED.revision_id, state = EXCLUDED.state,
         category_id = EXCLUDED.category_id, name = EXCLUDED.name, description = EXCLUDED.description,
         lon = EXCLUDED.lon, lat = EXCLUDED.lat, media_ids = EXCLUDED.media_ids, reason = EXCLUDED.reason, duplicate_reason = EXCLUDED.duplicate_reason,
         updated_at = clock_timestamp()
       RETURNING *`,
    [input.poi_id, input.revision_id, input.state, input.category_id, input.name, input.description,
      input.lon, input.lat, input.media_ids, input.reason, input.duplicate_reason],
  );
  return item!;
}

function fingerprint(input: unknown) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

export async function publicationReceipt(client: PoolClient, command: PublicationCommand, input: unknown) {
  const { rows: [receipt] } = await client.query<PublicationReceipt>(
    `SELECT fingerprint, response FROM geo.poi_publication_commands
       WHERE (actor_id, operation, poi_id, idempotency_key) = ($1,$2,$3,$4)`, [...command],
  );
  if (receipt && receipt.fingerprint !== fingerprint(input)) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  return receipt?.response;
}

export async function storePublicationReceipt(client: PoolClient, command: PublicationCommand, input: unknown, view: PublicationView) {
  await client.query(
    `INSERT INTO geo.poi_publication_commands (actor_id, operation, poi_id, idempotency_key, fingerprint, response)
       VALUES ($1,$2,$3,$4,$5,$6)`, [...command, fingerprint(input), JSON.stringify(view)],
  );
}

export async function publicationReceiptWithoutHiddenPhotos(client: PoolClient, view: PublicationView) {
  const photos = new Set([...view.draft.media.map(photo => photo.media_id), ...(view.public_media_ids ?? [])]);
  if (!photos.size) {
    return view;
  }
  const { rows } = await client.query<{ media_id: string }>(
    'SELECT media_id FROM geo.poi_report_hidden_media WHERE poi_id = $1 AND media_id = ANY($2::uuid[])',
    [view.poi_id, [...photos]],
  );
  if (!rows.length) {
    return view;
  }
  const hidden = new Set(rows.map(photo => photo.media_id));
  return {
    ...view,
    draft: { ...view.draft, media: view.draft.media.filter(photo => !hidden.has(photo.media_id)) },
    ...(view.public_media_ids ? { public_media_ids: view.public_media_ids.filter(id => !hidden.has(id)) } : {}),
  };
}

export async function requirePublicationMedia(client: PoolClient, poiId: string, ids: string[]) {
  const { rowCount } = await client.query(
    `SELECT FROM geo.poi_media WHERE poi_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL
       AND moderation_status IN ('pending', 'approved') AND media_type IN ('image/png','image/jpeg','image/webp')`, [poiId, ids],
  );
  if (rowCount !== ids.length) {
    throw new BffProblem('POI_REVISION_CONFLICT');
  }
}

export async function promotePublicationMedia(client: PoolClient, poiId: string, ids: string[]) {
  await requirePublicationMedia(client, poiId, ids);
  await client.query(
    `UPDATE geo.poi_media SET deleted_at = clock_timestamp()
       WHERE poi_id = $1 AND deleted_at IS NULL AND moderation_status = 'approved' AND NOT (id = ANY($2::uuid[]))`, [poiId, ids],
  );
  await client.query(
    `WITH next_image AS (
       SELECT coalesce(max(position), -1) AS previous FROM geo.poi_media WHERE poi_id = $1 AND deleted_at IS NULL
     )
     UPDATE geo.poi_media m SET moderation_status = 'approved', position = next_image.previous + selected.ordinality
       FROM next_image, unnest($2::uuid[]) WITH ORDINALITY AS selected(id, ordinality)
       WHERE m.poi_id = $1 AND m.id = selected.id`, [poiId, ids],
  );
}
