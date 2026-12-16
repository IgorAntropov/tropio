import {
  createHash,
  randomUUID,
} from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { imageType } from '../../http/image-format.js';
import { readImageUpload } from '../../http/image-upload.js';
import { GeoAccess } from '../geo-access.js';
import { GeoDatabase } from '../geo-database.js';
import { getPoiRow } from './poi-data.js';
import { readPoiMedia } from './poi-storage.js';

type Operation = 'upload' | 'remove';

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function link(poiId: string, mediaId: string) {
  return { media_id: mediaId, href: `/api/v1/pois/${poiId}/publication/draft-media/${mediaId}` };
}

async function requireOwner(client: PoolClient, actorId: string, poiId: string) {
  const poi = await getPoiRow(client, poiId, 'update');
  if (!poi || !poi.author_publicly_available || poi.deleted || poi.visibility === 'trip' || poi.author_user_id !== actorId) {
    throw new BffProblem('NOT_FOUND');
  }
}

async function readCommand(client: PoolClient, poiId: string, operation: Operation, key: string, fingerprint: string) {
  const { rows: [found] } = await client.query<{ media_id: string; fingerprint: string }>(
    'SELECT media_id, fingerprint FROM geo.poi_publication_media_commands WHERE (poi_id, operation, idempotency_key) = ($1,$2,$3)',
    [poiId, operation, key],
  );
  if (found && found.fingerprint !== fingerprint) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  return found?.media_id;
}

async function storeCommand(client: PoolClient, poiId: string, mediaId: string, operation: Operation, key: string, fingerprint: string) {
  await client.query(
    'INSERT INTO geo.poi_publication_media_commands (poi_id,media_id,operation,idempotency_key,fingerprint) VALUES ($1,$2,$3,$4,$5)',
    [poiId, mediaId, operation, key, fingerprint],
  );
}

@Injectable()
export class PoiPublicationMediaService {
  constructor(
    @Inject(GeoDatabase) private readonly database: GeoDatabase,
    @Inject(GeoAccess) private readonly access: GeoAccess,
  ) {}

  async upload(actorId: string, poiId: string, key: string, body: unknown) {
    if (typeof body !== 'object' || body === null || Array.isArray(body) || Object.keys(body).length !== 2
      || !('content_type' in body) || !('data_base64' in body) || typeof body.data_base64 !== 'string') {
      throw new BffProblem('INVALID_REQUEST');
    }
    const type = imageType(body.content_type);
    if (!type) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const { image } = await readImageUpload({ content_type: type, data_base64: body.data_base64 });
    const bytes = await image.rotate().resize(1800, 1800, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86 }).toBuffer().catch(() => undefined);
    if (!bytes || bytes.length > 2 * 1024 * 1024) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const fingerprint = hash(type + body.data_base64);
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      await requireOwner(client, actorId, poiId);
      const previous = await readCommand(client, poiId, 'upload', key, fingerprint);
      if (previous) {
        const { rowCount } = await client.query(
          `SELECT 1 FROM geo.poi_media WHERE (poi_id,id) = ($1,$2) AND deleted_at IS NULL
           AND moderation_status IN ('pending', 'approved')`, [poiId, previous],
        );
        if (!rowCount) {
          throw new BffProblem('NOT_FOUND');
        }
        return link(poiId, previous);
      }
      const { rowCount: pending } = await client.query(
        'SELECT 1 FROM geo.poi_publications WHERE poi_id = $1 AND state = \'pending\'', [poiId],
      );
      if (pending) {
        throw new BffProblem('POI_REVISION_CONFLICT');
      }
      const { rows: [placement] } = await client.query<{ next: number; count: number }>(
        `SELECT coalesce(max(position) + 1, 0) AS next,
           (count(*) FILTER (WHERE moderation_status = 'pending'))::int AS count
         FROM geo.poi_media WHERE poi_id = $1 AND deleted_at IS NULL`,
        [poiId],
      );
      if (!placement || placement.count >= 20) {
        throw new BffProblem('INVALID_REQUEST');
      }
      const mediaId = randomUUID();
      await client.query(
        `INSERT INTO geo.poi_media (id,poi_id,object_key,media_type,position)
         VALUES ($1,$2,$3,'image/webp',$4)`,
        [mediaId, poiId, 'poi-publication/' + mediaId, placement.next],
      );
      await client.query('INSERT INTO geo.poi_publication_media_blobs (poi_id,media_id,bytes) VALUES ($1,$2,$3)', [poiId, mediaId, bytes]);
      await storeCommand(client, poiId, mediaId, 'upload', key, fingerprint);
      return link(poiId, mediaId);
    });
  }

  private async readable(actorId: string, poiId: string, mediaId: string, moderation: boolean) {
    return this.database.transaction(async (client) => {
      if (moderation && !await this.access.canModerate(actorId)) {
        throw new BffProblem('NOT_FOUND');
      }
      const { rows: [media] } = await client.query<{ object_key: string; media_type: string }>(
        `SELECT m.object_key, m.media_type
         FROM geo.poi_media m
         JOIN geo.pois p ON p.id = m.poi_id
         JOIN geo.poi_revisions r ON (r.poi_id,r.id) = (p.id,p.head_revision_id)
         WHERE (m.poi_id,m.id) = ($1,$2) AND m.deleted_at IS NULL AND r.deleted_at IS NULL AND r.visibility <> 'trip'
         AND geo.poi_author_publicly_available(p.author_user_id)
         AND m.moderation_status IN ('pending', 'approved')
         AND (CASE WHEN $4::boolean THEN EXISTS (
           SELECT FROM geo.poi_publications w WHERE w.poi_id = p.id AND w.state = 'pending' AND m.id = ANY(w.media_ids)
         ) ELSE p.author_user_id = $3 END)`,
        [poiId, mediaId, actorId, moderation],
      );
      const type = media && imageType(media.media_type);
      if (!media || !type) {
        throw new BffProblem('NOT_FOUND');
      }
      return { key: media.object_key, type };
    });
  }

  async get(actorId: string, poiId: string, mediaId: string, moderation: boolean) {
    const expected = await this.readable(actorId, poiId, mediaId, moderation);
    const bytes = await readPoiMedia(this.database, expected.key, expected.type);
    const current = await this.database.withStablePoiAuthorVisibility(() => this.readable(actorId, poiId, mediaId, moderation));
    if (current.key !== expected.key || current.type !== expected.type) {
      throw new BffProblem('NOT_FOUND');
    }
    return { bytes, contentType: current.type };
  }

  async remove(actorId: string, poiId: string, mediaId: string, revision: string | null, key: string) {
    const fingerprint = hash(JSON.stringify([mediaId, revision]));
    await this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      await requireOwner(client, actorId, poiId);
      if (await readCommand(client, poiId, 'remove', key, fingerprint)) {
        return;
      }
      const { rows: [workflow] } = await client.query<{ revision_id: string }>(
        'SELECT revision_id FROM geo.poi_publications WHERE poi_id = $1', [poiId],
      );
      if ((workflow?.revision_id ?? null) !== revision) {
        throw new BffProblem('POI_REVISION_CONFLICT');
      }
      const { rowCount } = await client.query(
        `UPDATE geo.poi_media SET deleted_at = clock_timestamp() WHERE (poi_id,id) = ($1,$2) AND deleted_at IS NULL
         AND moderation_status IN ('pending', 'approved')`,
        [poiId, mediaId],
      );
      if (!rowCount) {
        throw new BffProblem('NOT_FOUND');
      }
      await client.query(
        `UPDATE geo.poi_publications SET media_ids = array_remove(media_ids, $2),
           revision_id = $3, updated_at = clock_timestamp(),
           state = CASE WHEN state = 'published' THEN state ELSE 'draft' END, reason = NULL
         WHERE poi_id = $1 AND $2 = ANY(media_ids)`,
        [poiId, mediaId, randomUUID()],
      );
      await storeCommand(client, poiId, mediaId, 'remove', key, fingerprint);
    });
  }
}
