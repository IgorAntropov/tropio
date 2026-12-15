import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { feedFingerprint } from './feed-content-input.js';
import { timestamp } from './feed-queries.js';
import { lockPoiBookmarkOwner } from './poi-collection-lock.js';
import type { PoiBookmarkActor } from './poi-collection-lock.js';
import { SocialDatabase } from './profile-social.js';

export type PoiCollection = { collection_id: string; name: string };
export type PoiCollectionPosition = PoiCollection & { created_at: string };
export type PoiCollectionPlacePosition = { poi_id: string; added_at: string };

function collectionName(value: string) {
  const name = value.trim();
  if (!name || Array.from(name).length > 80 || /[\0\uD800-\uDFFF]/u.test(name)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return name;
}

async function ownedCollection(client: PoolClient, ownerId: string, collectionId: string) {
  const { rows: [collection] } = await client.query<PoiCollection>(
    'SELECT collection_id, name FROM social.poi_collections WHERE (owner_user_id, collection_id) = ($1, $2)',
    [ownerId, collectionId],
  );
  if (!collection) {
    throw new BffProblem('NOT_FOUND');
  }
  return collection;
}

@Injectable()
export class PoiCollections {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  list(ownerId: string, after: Pick<PoiCollectionPosition, 'collection_id' | 'created_at'> | null, limit: number): Promise<PoiCollectionPosition[]> {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<PoiCollectionPosition>(
        `SELECT collection_id, name, ${timestamp('created_at')} AS created_at
         FROM social.poi_collections
         WHERE owner_user_id = $1 AND ($2::timestamptz IS NULL OR (created_at, collection_id) < ($2, $3::uuid))
         ORDER BY poi_collections.created_at DESC, collection_id DESC LIMIT $4`,
        [ownerId, after?.created_at ?? null, after?.collection_id ?? null, limit],
      );
      return rows;
    });
  }

  get(ownerId: string, collectionId: string): Promise<PoiCollection> {
    return this.database.transaction(client => ownedCollection(client, ownerId, collectionId));
  }

  listPlaces(ownerId: string, collectionId: string, after: PoiCollectionPlacePosition | null, limit: number): Promise<PoiCollectionPlacePosition[]> {
    return this.database.transaction(async (client) => {
      await ownedCollection(client, ownerId, collectionId);
      const { rows } = await client.query<PoiCollectionPlacePosition>(
        `SELECT poi_id, ${timestamp('added_at')} AS added_at FROM social.poi_collection_places
         WHERE (owner_user_id, collection_id) = ($1, $2)
           AND ($3::timestamptz IS NULL OR (added_at, poi_id) < ($3, $4::uuid))
         ORDER BY poi_collection_places.added_at DESC, poi_id DESC LIMIT $5`,
        [ownerId, collectionId, after?.added_at ?? null, after?.poi_id ?? null, limit],
      );
      return rows;
    });
  }

  create(actor: PoiBookmarkActor, key: string, value: string): Promise<PoiCollection> {
    const name = collectionName(value);
    const fingerprint = feedFingerprint(name);
    return this.write(actor, async (client) => {
      const { rows: [receipt] } = await client.query<{ collection_id: string; fingerprint: string }>(
        'SELECT collection_id, fingerprint FROM social.poi_collection_commands WHERE (owner_user_id, idempotency_key) = ($1, $2)',
        [actor.userId, key],
      );
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        return ownedCollection(client, actor.userId, receipt.collection_id);
      }

      const { rows: [created] } = await client.query<PoiCollection>(
        'INSERT INTO social.poi_collections (owner_user_id, name) VALUES ($1, $2) RETURNING collection_id, name',
        [actor.userId, name],
      );
      await client.query(
        'INSERT INTO social.poi_collection_commands (owner_user_id, idempotency_key, fingerprint, collection_id) VALUES ($1, $2, $3, $4)',
        [actor.userId, key, fingerprint, created!.collection_id],
      );
      return created!;
    });
  }

  rename(actor: PoiBookmarkActor, collectionId: string, value: string): Promise<PoiCollection> {
    const name = collectionName(value);
    return this.write(actor, async (client) => {
      const { rows: [updated] } = await client.query<PoiCollection>(
        `UPDATE social.poi_collections SET name = $3, updated_at = clock_timestamp()
         WHERE (owner_user_id, collection_id) = ($1, $2) RETURNING collection_id, name`,
        [actor.userId, collectionId, name],
      );
      if (!updated) {
        throw new BffProblem('NOT_FOUND');
      }
      return updated;
    });
  }

  remove(actor: PoiBookmarkActor, collectionId: string): Promise<void> {
    return this.write(actor, async (client) => {
      const { rowCount } = await client.query(
        'DELETE FROM social.poi_collections WHERE (owner_user_id, collection_id) = ($1, $2)',
        [actor.userId, collectionId],
      );
      if (!rowCount) {
        throw new BffProblem('NOT_FOUND');
      }
    });
  }

  addPlace(actor: PoiBookmarkActor, collectionId: string, poiId: string): Promise<void> {
    return this.insertPlace(actor, collectionId, poiId);
  }

  seedPlaceForDemo(actor: PoiBookmarkActor, key: string, collectionId: string, poiId: string): Promise<void> {
    return this.insertPlace(actor, collectionId, poiId, key);
  }

  removePlace(actor: PoiBookmarkActor, collectionId: string, poiId: string): Promise<void> {
    return this.write(actor, async (client) => {
      await ownedCollection(client, actor.userId, collectionId);
      await client.query(
        'DELETE FROM social.poi_collection_places WHERE (owner_user_id, collection_id, poi_id) = ($1, $2, $3)',
        [actor.userId, collectionId, poiId],
      );
    });
  }

  private insertPlace(actor: PoiBookmarkActor, collectionId: string, poiId: string, seedKey?: string): Promise<void> {
    return this.write(actor, async (client) => {
      await ownedCollection(client, actor.userId, collectionId);
      const { rowCount } = await client.query(
        'SELECT FROM social.poi_saves WHERE (user_id, poi_id) = ($1, $2)',
        [actor.userId, poiId],
      );
      if (!rowCount) {
        throw new BffProblem('NOT_FOUND');
      }
      if (seedKey !== undefined) {
        const receipt = await client.query(
          'INSERT INTO social.local_demo_poi_collection_place_seeds (owner_user_id, seed_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [actor.userId, seedKey],
        );
        if (!receipt.rowCount) {
          return;
        }
      }
      await client.query(
        'INSERT INTO social.poi_collection_places (owner_user_id, collection_id, poi_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [actor.userId, collectionId, poiId],
      );
    });
  }

  private write<T>(actor: PoiBookmarkActor, run: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.database.transaction(async (client) => {
      await lockPoiBookmarkOwner(client, actor.userId);
      const result = await run(client);
      await actor.confirmSession();
      return result;
    });
  }
}
