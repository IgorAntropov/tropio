import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import type { ImageType } from '../http/image-format.js';
import { feedFingerprint } from './feed-content-input.js';
import type {
  FeedPhotoInput,
  FeedPostInput,
  FeedStoryInput,
} from './feed-content-input.js';
import {
  canRead,
  listAudience,
  readablePost,
  timestamp,
} from './feed-queries.js';
import type {
  FeedAudience,
  FeedPosition,
} from './feed-queries.js';
import { SocialDatabase } from './profile-social.js';

type Media = { id: string; url: string };
type PostPhoto = Media & { focus_x: number; focus_y: number };
export type FeedManualPost = { id: string; kind: 'post'; author_id: string; text: string; audience: FeedAudience; published_at: string; photos: PostPhoto[] };
export type FeedStoryFrame = { id: string; author_id: string; media: Media; caption: string; published_at: string; expires_at: string; seen: boolean };

type PostSelection = {
  audience: FeedAudience | 'profile';
  authorId?: string;
  limit?: number;
  since?: string;
  asOf?: string;
  after?: FeedPosition;
  includeIds?: string[];
  excludeIds?: string[];
};

type ReplayRow = { id: string; request_fingerprint: string };
type MediaUpload = { contentType: ImageType; bytes: Buffer };
const activePost = 'p.deleted_at IS NULL AND p.hidden_at IS NULL';
const activeStory = 'f.deleted_at IS NULL AND b.expires_at > clock_timestamp()';

const postQuery = `SELECT p.id, 'post' AS kind, p.author_id, p.text, p.audience, ${timestamp('p.published_at')} AS published_at,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'url', '/api/v1/feed/media/' || m.id,
    'focus_x', m.focus_x, 'focus_y', m.focus_y) ORDER BY m.position)
  FROM social.feed_media m WHERE m.post_id = p.id), '[]') AS photos
  FROM social.feed_posts p`;

const storyQuery = `SELECT f.id, b.author_id, b.caption,
  ${timestamp('b.published_at')} AS published_at, ${timestamp('b.expires_at')} AS expires_at,
  jsonb_build_object('id', m.id, 'url', '/api/v1/feed/media/' || m.id) AS media,
  EXISTS (SELECT FROM social.feed_story_seen s WHERE s.frame_id = f.id AND s.viewer_id = $1) AS seen
  FROM social.feed_story_frames f JOIN social.feed_story_batches b ON b.id = f.batch_id
  JOIN social.feed_media m ON m.story_id = f.id`;

const visibleMedia = `FROM social.feed_media m LEFT JOIN social.feed_posts p ON p.id = m.post_id
  LEFT JOIN social.feed_story_frames f ON f.id = m.story_id
  LEFT JOIN social.feed_story_batches b ON b.id = f.batch_id
  WHERE m.id = $1 AND (
    (m.owner_id = $2 AND m.post_id IS NULL AND m.story_id IS NULL AND m.uploaded_at > clock_timestamp() - interval '1 hour')
    OR (p.id IS NOT NULL AND ${activePost} AND ${canRead('p', '$2')})
    OR (f.id IS NOT NULL AND ${activeStory} AND ${canRead('b', '$2')})
  )`;

export function feedMediaReference(id: string): Media {
  return { id, url: '/api/v1/feed/media/' + id };
}

function replayId(row: ReplayRow | undefined, hash: string) {
  if (!row || row.request_fingerprint !== hash) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  return row.id;
}

async function postById(client: PoolClient, id: string, ownerId: string) {
  const { rows: [post] } = await client.query<FeedManualPost>(
    `${postQuery} WHERE p.id = $1 AND p.author_id = $2 AND ${activePost}`, [id, ownerId],
  );
  if (!post) {
    throw new BffProblem('NOT_FOUND');
  }
  return post;
}

async function lockMedia(client: PoolClient, ownerId: string, ids: string[], postId?: string) {
  if (!ids.length) {
    return;
  }
  const { rowCount } = await client.query(
    `SELECT id FROM social.feed_media
     WHERE owner_id = $1 AND id = ANY($2::uuid[]) AND story_id IS NULL
       AND (post_id = $3 OR (post_id IS NULL AND uploaded_at > clock_timestamp() - interval '1 hour'))
     ORDER BY id FOR UPDATE`,
    [ownerId, ids, postId ?? null],
  );
  if (rowCount !== ids.length) {
    throw new BffProblem('NOT_FOUND');
  }
}

async function assignPostPhotos(client: PoolClient, id: string, ownerId: string, photos: FeedPhotoInput[]) {
  const ids = photos.map(photo => photo.media_id);
  await lockMedia(client, ownerId, ids, id);
  await client.query('DELETE FROM social.feed_media WHERE post_id = $1 AND NOT id = ANY($2::uuid[])', [id, ids]);
  if (ids.length) {
    await client.query(
      `UPDATE social.feed_media m SET post_id = $1, position = input.position,
           focus_x = input.focus_x, focus_y = input.focus_y
       FROM unnest($2::uuid[], $3::smallint[], $4::smallint[]) WITH ORDINALITY AS input(id, focus_x, focus_y, position)
       WHERE m.id = input.id`,
      [id, ids, photos.map(photo => photo.focus_x ?? 50), photos.map(photo => photo.focus_y ?? 50)],
    );
  }
}

async function storyFrames(client: PoolClient, viewerId: string, batchId: string) {
  const { rows } = await client.query<FeedStoryFrame>(
    `${storyQuery} WHERE b.id = $2 AND ${activeStory} ORDER BY f.position`, [viewerId, batchId],
  );
  return rows;
}

@Injectable()
export class FeedContent {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  posts(viewerId: string, options: PostSelection) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<FeedManualPost>(
        `${postQuery} WHERE ${activePost} AND ${listAudience('p', '$2')}
           AND ($3::uuid IS NULL OR p.author_id = $3)
           AND ($4::timestamptz IS NULL OR p.published_at >= $4)
           AND ($5::timestamptz IS NULL OR p.published_at <= $5)
           AND ($6::timestamptz IS NULL OR (p.published_at, p.id) < ($6, $7::uuid))
           AND ($8::uuid[] IS NULL OR p.id = ANY($8))
           AND NOT p.id = ANY($9::uuid[])
         ORDER BY p.published_at DESC, p.id DESC LIMIT $10`,
        [
          viewerId, options.audience, options.authorId ?? null, options.since ?? null, options.asOf ?? null,
          options.after?.published_at ?? null, options.after?.id ?? null, options.includeIds ?? null,
          options.excludeIds ?? [], options.limit ?? Math.max(options.includeIds?.length ?? 0, 24),
        ],
      );
      return rows;
    });
  }

  postAuthor(id: string, viewerId: string) {
    return this.database.transaction(async client => (await readablePost(client, id, viewerId)).author_id);
  }

  async reportPost(id: string, viewerId: string, connection: PoolClient) {
    const { author_id } = await readablePost(connection, id, viewerId, true);
    const { rows: [post] } = await connection.query<{ text: string; has_photos: boolean }>(
      `SELECT p.text, EXISTS (SELECT FROM social.feed_media m WHERE m.post_id = p.id) AS has_photos
       FROM social.feed_posts p WHERE p.id = $1`,
      [id],
    );
    return { author_id, ...post! };
  }

  createPost(ownerId: string, input: FeedPostInput, key?: string) {
    return this.database.transaction(async (client) => {
      const hash = key ? feedFingerprint(input) : null;
      const { rows: [created] } = await client.query<{ id: string }>(
        `INSERT INTO social.feed_posts (author_id, text, audience, idempotency_key, request_fingerprint)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (author_id, idempotency_key) DO NOTHING RETURNING id`,
        [ownerId, input.text, input.audience, key ?? null, hash],
      );
      if (created) {
        await assignPostPhotos(client, created.id, ownerId, input.photos);
        return postById(client, created.id, ownerId);
      }
      const { rows: [prior] } = await client.query<ReplayRow>(
        'SELECT id, request_fingerprint FROM social.feed_posts WHERE author_id = $1 AND idempotency_key = $2',
        [ownerId, key],
      );
      return postById(client, replayId(prior, hash!), ownerId);
    });
  }

  updatePost(ownerId: string, id: string, input: FeedPostInput) {
    return this.database.transaction(async (client) => {
      const result = await client.query(
        `UPDATE social.feed_posts p SET text = $1, audience = $2 WHERE p.id = $3 AND p.author_id = $4 AND ${activePost}`,
        [input.text, input.audience, id, ownerId],
      );
      if (!result.rowCount) {
        throw new BffProblem('NOT_FOUND');
      }
      await assignPostPhotos(client, id, ownerId, input.photos);
      return postById(client, id, ownerId);
    });
  }

  removePost(ownerId: string, id: string) {
    return this.database.transaction(async (client) => {
      const result = await client.query(
        'UPDATE social.feed_posts SET deleted_at = clock_timestamp() WHERE id = $1 AND author_id = $2 AND deleted_at IS NULL',
        [id, ownerId],
      );
      if (!result.rowCount) {
        throw new BffProblem('NOT_FOUND');
      }
      await client.query('DELETE FROM social.feed_media WHERE post_id = $1', [id]);
    });
  }

  stories(viewerId: string, audience: FeedAudience, ids?: string[]) {
    if (ids?.length === 0) {
      return Promise.resolve([]);
    }
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<FeedStoryFrame>(
        `${storyQuery} WHERE ${activeStory} AND ${listAudience('b', '$2')}
         AND ($3::uuid[] IS NULL OR f.id = ANY($3))
         ORDER BY b.published_at, b.id, f.position`,
        [viewerId, audience, ids ?? null],
      );
      return rows;
    });
  }

  createStories(ownerId: string, input: FeedStoryInput, key?: string) {
    return this.database.transaction(async (client) => {
      const hash = key ? feedFingerprint(input) : null;
      const { rows: [batch] } = await client.query<{ id: string }>(
        `WITH instant AS (SELECT clock_timestamp() AS ts)
         INSERT INTO social.feed_story_batches (author_id,audience,caption,published_at,expires_at,idempotency_key,request_fingerprint)
         SELECT $1,$2,$3,ts,ts + interval '24 hours',$4,$5 FROM instant
         ON CONFLICT (author_id, idempotency_key) DO NOTHING RETURNING id`,
        [ownerId, input.audience, input.caption, key ?? null, hash],
      );
      if (batch) {
        await lockMedia(client, ownerId, input.media_ids);
        await client.query(
          `WITH frames AS (
             INSERT INTO social.feed_story_frames (batch_id, position)
             SELECT $1, position FROM unnest($2::uuid[]) WITH ORDINALITY AS input(media_id, position)
             RETURNING id, position
           )
           UPDATE social.feed_media m SET story_id = frames.id
           FROM frames JOIN unnest($2::uuid[]) WITH ORDINALITY AS input(media_id, position) USING (position)
           WHERE m.id = input.media_id`,
          [batch.id, input.media_ids],
        );
        return storyFrames(client, ownerId, batch.id);
      }
      const { rows: [prior] } = await client.query<ReplayRow>(
        'SELECT id, request_fingerprint FROM social.feed_story_batches WHERE author_id = $1 AND idempotency_key = $2',
        [ownerId, key],
      );
      return storyFrames(client, ownerId, replayId(prior, hash!));
    });
  }

  removeStory(ownerId: string, id: string) {
    return this.database.transaction(async (client) => {
      const result = await client.query(
        `UPDATE social.feed_story_frames f SET deleted_at = clock_timestamp()
         FROM social.feed_story_batches b WHERE f.id = $1 AND b.id = f.batch_id AND b.author_id = $2 AND f.deleted_at IS NULL`,
        [id, ownerId],
      );
      if (!result.rowCount) {
        throw new BffProblem('NOT_FOUND');
      }
      await client.query('DELETE FROM social.feed_media WHERE story_id = $1', [id]);
    });
  }

  storyAuthor(id: string, viewerId: string) {
    return this.database.transaction(async (client) => {
      const { rows: [row] } = await client.query<{ author_id: string }>(
        `SELECT b.author_id FROM social.feed_story_frames f JOIN social.feed_story_batches b ON b.id = f.batch_id
         WHERE f.id = $1 AND ${activeStory} AND ${canRead('b', '$2')}`, [id, viewerId],
      );
      if (!row) {
        throw new BffProblem('NOT_FOUND');
      }
      return row.author_id;
    });
  }

  seeStory(viewerId: string, id: string) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query(
        `WITH visible AS (
           SELECT f.id FROM social.feed_story_frames f JOIN social.feed_story_batches b ON b.id = f.batch_id
           WHERE f.id = $1 AND ${activeStory} AND ${canRead('b', '$2', true)}
           FOR SHARE OF f
         ), inserted AS (
           INSERT INTO social.feed_story_seen (frame_id, viewer_id)
           SELECT id, $2 FROM visible ON CONFLICT DO NOTHING
         )
         SELECT id FROM visible`, [id, viewerId],
      );
      if (!rows.length) {
        throw new BffProblem('NOT_FOUND');
      }
    });
  }

  uploadMedia(ownerId: string, image: MediaUpload, key?: string) {
    return this.database.transaction(async (client) => {
      const hash = createHash('sha256').update(image.contentType).update(image.bytes).digest('hex');
      await client.query(
        `DELETE FROM social.feed_media WHERE owner_id = $1 AND post_id IS NULL AND story_id IS NULL
           AND uploaded_at <= clock_timestamp() - interval '1 hour'`,
        [ownerId],
      );
      const { rows: [uploaded] } = await client.query<{ id: string }>(
        `INSERT INTO social.feed_media (owner_id,content_type,bytes,upload_key,fingerprint)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (owner_id, upload_key) DO NOTHING RETURNING id`,
        [ownerId, image.contentType, image.bytes, key ?? null, hash],
      );
      if (uploaded) {
        return feedMediaReference(uploaded.id);
      }
      const { rows: [prior] } = await client.query<ReplayRow>(
        'SELECT id, fingerprint AS request_fingerprint FROM social.feed_media WHERE owner_id = $1 AND upload_key = $2',
        [ownerId, key],
      );
      return feedMediaReference(replayId(prior, hash));
    });
  }

  mediaOwner(viewerId: string, id: string) {
    return this.database.transaction(async (client) => {
      const { rows: [row] } = await client.query<{ owner_id: string }>(
        `SELECT m.owner_id ${visibleMedia}`, [id, viewerId],
      );
      if (!row) {
        throw new BffProblem('NOT_FOUND');
      }
      return row.owner_id;
    });
  }

  readMedia(viewerId: string, id: string) {
    return this.database.transaction(async (client) => {
      const { rows: [file] } = await client.query<MediaUpload>(
        `SELECT m.bytes, m.content_type AS "contentType" ${visibleMedia}`, [id, viewerId],
      );
      if (!file) {
        throw new BffProblem('NOT_FOUND');
      }
      return file;
    });
  }
}
