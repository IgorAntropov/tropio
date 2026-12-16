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
import { GeoAccess } from '../geo-access.js';
import { GeoDatabase } from '../geo-database.js';
import {
  canReadPoi,
  fitsTripScope,
  PoiAccess,
} from './poi-access.js';
import {
  advanceHead,
  getPoiDetailRow,
  getPoiRow,
  hasVisibleTripPoiLink,
  insertRevision,
  isReadablePublicPoi,
  listOwnedPoiPublicationHistory,
  listPoiRows,
  listPublicPoiDetailRows,
  listPublicPoiEpochs,
  listPublicPoiPublicationSources,
  lockPoiRows,
  lockTripPoiLayer,
  nearbyPoiRows,
  poiView,
  requirePoiAuthorAvailable,
  searchPoiRows,
  searchPoiSelectionRow,
  storePosition,
  visibilityView,
} from './poi-data.js';
import type { PublicPoiPublicationSource } from './poi-data.js';
import { assertNewPoiLinks } from './poi-duplicate-policy.js';
import type {
  NearbyPoiRow,
  PoiRow,
  SearchPoiRow,
  SearchPoiRowsInput,
} from './poi-data.js';
import type {
  PlaceSearchScope,
  PoiAttachReview,
  PoiCreateInput,
  PoiEditInput,
  PoiListInput,
  PoiModerationInput,
  PoiRemoveInput,
  PoiScope,
  PoiVisibilityInput,
} from './poi-input.js';
import { imageType } from '../../http/image-format.js';
import { readPoiMedia } from './poi-storage.js';
import {
  normalizePoiName,
  poiMatchKind,
} from './poi-match.js';

export type PoiPublicDiscussionSource = { positionRevisionId: string; name: string; description: string | null };
type OwnedPoiStatisticsSource = {
  wasPublic: boolean;
  publication?: Pick<PublicPoiPublicationSource, 'publicEpoch' | 'positionRevisionId'>;
};

export type PoiView = ReturnType<typeof poiView>;
type VisibilityView = ReturnType<typeof visibilityView>;
type MutatingOperation = 'create' | 'edit' | 'visibility' | 'remove' | 'attach' | 'moderate';
type ReceiptResponse = PoiView | VisibilityView | null;

interface Receipt<T> {
  fingerprint: string;
  poi_id: string;
  source_trip_id: string | null;
  response: T;
}

interface Command {
  keys: [string, MutatingOperation, string, string, string];
  hash: string;
}

function fingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function command(
  actorId: string,
  operation: MutatingOperation,
  id: string,
  key: string,
  input: unknown,
  scopeId = id,
): Command {
  return { keys: [actorId, operation, id, scopeId, key], hash: fingerprint(input) };
}

function encodeCursor(signature: string, id: string): string {
  return Buffer.from(signature + id).toString('base64url');
}

function decodeCursor(signature: string, value?: string): string | null {
  if (!value) {
    return null;
  }
  const decoded = Buffer.from(value, 'base64url').toString();
  const id = decoded.slice(signature.length);
  if (!decoded.startsWith(signature) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
    || encodeCursor(signature, id) !== value) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return id;
}

async function receipt<T extends ReceiptResponse>(client: PoolClient, cmd: Command) {
  const { rows: [previous] } = await client.query<Receipt<T>>(
    `SELECT fingerprint, poi_id, source_trip_id, response
     FROM geo.poi_commands
     WHERE actor_id = $1 AND operation = $2 AND target_id = $3 AND scope_id = $4 AND idempotency_key = $5`,
    cmd.keys,
  );
  if (previous && previous.fingerprint !== cmd.hash) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  return previous;
}

async function storeReceipt(client: PoolClient, cmd: Command, row: PoiRow, response: ReceiptResponse) {
  await client.query(
    `INSERT INTO geo.poi_commands (actor_id, operation, target_id, scope_id, idempotency_key,
      fingerprint, poi_id, result_revision_id, source_trip_id, response)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
    [...cmd.keys, cmd.hash, row.poi_id, row.poi_revision_id, row.scope_trip_id, JSON.stringify(response)],
  );
}

export async function requireCategory(client: PoolClient, id: string) {
  const { rowCount } = await client.query('SELECT FROM geo.poi_categories WHERE id = $1 AND active', [id]);
  if (!rowCount) {
    throw new BffProblem('INVALID_POI_CATEGORY');
  }
}

function requireRevision(row: PoiRow, expected: string, actorId: string) {
  if (row.poi_revision_id !== expected) {
    const details = row.author_user_id === actorId ? { currentPoiRevisionId: row.poi_revision_id } : undefined;
    throw new BffProblem('POI_REVISION_CONFLICT', details);
  }
}

export function nextRevision(row: PoiRow, patch: Partial<PoiRow> = {}): PoiRow {
  return {
    ...row,
    ...patch,
    poi_revision_id: randomUUID(),
    version: (BigInt(row.version) + 1n).toString(),
  };
}

function searchHit(row: SearchPoiRow, actorId: string | null) {
  return {
    poi: poiView(row, row.author_user_id === actorId),
    category_label: row.category_label,
    ...(row.distance_m === null ? {} : { distance_m: row.distance_m }),
    in_trip: row.in_trip,
  };
}

function duplicateHit(row: NearbyPoiRow, actorId: string, kind: 'likely' | 'similar') {
  return { ...searchHit(row, actorId), distance_m: row.distance_m, kind };
}

export async function reviewDuplicates(client: PoolClient, actorId: string, input: PoiCreateInput, excludedPoiId?: string) {
  const name = normalizePoiName(input.name);
  const rows = name ? await nearbyPoiRows(client, actorId, input.scope_trip_id, input.position, input.category_id, excludedPoiId) : [];
  const candidates = rows.flatMap((row) => {
    const kind = poiMatchKind(name, row.name, row.distance_m);
    return kind ? [{ row, kind }] : [];
  }).sort((left, right) => Number(right.kind === 'likely') - Number(left.kind === 'likely'));
  return {
    items: candidates.slice(0, 12).map(({ row, kind }) => duplicateHit(row, actorId, kind)),
    review_token: fingerprint([actorId, input.visibility, input.scope_trip_id, input.category_id, name, input.position,
      ...(excludedPoiId ? [excludedPoiId] : []),
      candidates.map(({ row, kind }) => [row.poi_id, row.poi_revision_id, kind])]),
  };
}

async function requireLegacyMutation(client: PoolClient, poiId: string) {
  const { rowCount } = await client.query('SELECT FROM geo.poi_publications WHERE poi_id = $1', [poiId]);
  if (rowCount) {
    throw new BffProblem('POI_REVISION_CONFLICT');
  }
}

@Injectable()
export class PoiService {
  constructor(
    @Inject(GeoDatabase) private readonly database: GeoDatabase,
    @Inject(GeoAccess) private readonly access: GeoAccess,
    @Inject(PoiAccess) private readonly poiAccess: PoiAccess,
  ) {}

  async categories() {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ category_id: string; code: string; label: string }>(
        'SELECT id AS category_id, code, label FROM geo.poi_categories WHERE active ORDER BY code',
      );
      return { items: rows };
    });
  }

  withStableAuthorVisibility<T>(read: () => Promise<T>): Promise<T> {
    return this.database.withStablePoiAuthorVisibility(read);
  }

  async search(actorId: string | null, input: SearchPoiRowsInput) {
    if ((input.scope !== 'global' || input.trip_id) && !actorId) {
      throw new BffProblem('SESSION_REQUIRED');
    }
    if (actorId && input.trip_id) {
      await this.access.requireTrip(actorId, input.trip_id);
    }
    const name = normalizePoiName(input.q);
    if (!name) {
      return { items: [] };
    }
    const permissions = new Map<string, Promise<boolean>>();
    const canReadSourceTrip = (id: string, tripId: string) => {
      const permission = permissions.get(tripId) ?? this.access.canEditTrip(id, tripId);
      permissions.set(tripId, permission);
      return permission;
    };

    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(async (client) => {
      const items: ReturnType<typeof searchHit>[] = [];
      const batch = Math.max(input.limit, 50);
      for (let offset = 0; items.length < input.limit; offset += batch) {
        const rows = await searchPoiRows(client, actorId, input, name, offset, batch);
        const allowed = await Promise.all(rows.map(row => canReadPoi(row, actorId, canReadSourceTrip)));
        items.push(...rows.filter((_, index) => allowed[index]).map(row => searchHit(row, actorId)));
        if (rows.length < batch) {
          break;
        }
      }
      return { items: items.slice(0, input.limit) };
    }));
  }

  async duplicateCheck(actorId: string, input: PoiCreateInput) {
    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(async (client) => {
      await this.requireNewScope(actorId, input);
      await requireCategory(client, input.category_id);
      return reviewDuplicates(client, actorId, input);
    }));
  }

  async list(actorId: string | null, input: PoiListInput) {
    const viewer = input.scope === 'global' ? null : actorId;
    if (input.scope !== 'global' && !viewer) {
      throw new BffProblem('SESSION_REQUIRED');
    }
    const signature = fingerprint([viewer, input.scope, input.trip_id, input.bbox, input.q]);
    const cursor = decodeCursor(signature, input.cursor);
    const permittedTrips = new Map<string, Promise<boolean>>();
    const canReadTrip = (id: string, tripId: string) => {
      const stored = permittedTrips.get(tripId);
      if (stored) {
        return stored;
      }
      const permitted = this.access.canEditTrip(id, tripId);
      permittedTrips.set(tripId, permitted);
      return permitted;
    };
    if (viewer && input.trip_id && !await canReadTrip(viewer, input.trip_id)) {
      throw new BffProblem('NOT_FOUND');
    }

    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(async (client) => {
      const items: PoiView[] = [];
      const batch = Math.max(input.limit + 1, 50);
      let after = cursor;
      for (;;) {
        const candidates = await listPoiRows(client, viewer, input, after, batch);
        for (const row of candidates) {
          after = row.poi_id;
          if (input.trip_id && !fitsTripScope(row, input.trip_id)) {
            continue;
          }
          if (!await canReadPoi(row, viewer, canReadTrip)) {
            continue;
          }
          if (items.length === input.limit) {
            return { items, next_cursor: encodeCursor(signature, items[items.length - 1]!.poi_id) };
          }
          items.push(poiView(row, row.author_user_id === viewer));
        }
        if (candidates.length < batch) {
          return { items, next_cursor: null };
        }
      }
    }));
  }

  private async requireReadable(client: PoolClient, actorId: string | null, poiId: string, lock?: 'share') {
    const row = await getPoiRow(client, poiId, lock);
    if (!row || !await this.poiAccess.canRead(row, actorId)) {
      throw new BffProblem('NOT_FOUND');
    }
    return row;
  }

  private async requireEditor(client: PoolClient, actorId: string, poiId: string, allowDeleted = false) {
    const row = await getPoiRow(client, poiId, 'update');
    if (!row || !row.author_publicly_available || row.author_user_id !== actorId || (row.deleted && !allowDeleted)) {
      throw new BffProblem('NOT_FOUND');
    }
    if (row.scope_trip_id) {
      await this.access.requireTrip(actorId, row.scope_trip_id);
    }
    return row;
  }

  private async requireNewScope(actorId: string, input: PoiScope) {
    if (input.visibility === 'trip' && !await this.access.canEditTrip(actorId, input.scope_trip_id)) {
      throw new BffProblem('POI_SCOPE_RESTRICTED');
    }
  }

  private async requireReceiptScope(actorId: string, previous: Receipt<ReceiptResponse>) {
    if (previous.source_trip_id) {
      await this.access.requireTrip(actorId, previous.source_trip_id);
    }
  }

  async get(actorId: string | null, poiId: string, reportRevision = false) {
    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(async (client) => {
      const row = await getPoiDetailRow(client, poiId, reportRevision);
      if (!row || !await this.poiAccess.canRead(row, actorId)) {
        throw new BffProblem('NOT_FOUND');
      }
      return {
        ...poiView(row, row.author_user_id === actorId, row.primary_poi_id),
        ...(row.report_revision_id && isReadablePublicPoi(row) ? { report_revision_id: row.report_revision_id } : {}),
      };
    }));
  }

  withPublicDiscussionContext<T>(poiId: string, operation: (source: PoiPublicDiscussionSource | undefined) => Promise<T>) {
    return this.withPublicPoi(poiId, row => operation(row && {
      positionRevisionId: row.position_revision_id,
      name: row.name,
      description: row.description,
    }));
  }

  withPublicDiscussionActivityContext<T>(poiId: string, operation: (source: PublicPoiPublicationSource | undefined) => Promise<T>) {
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      await lockPoiRows(client, [poiId]);
      return operation((await listPublicPoiPublicationSources(client, [poiId])).get(poiId));
    });
  }

  withPublicPoiAccess<T>(poiId: string, operation: (authorId: string) => Promise<T>) {
    return this.withPublicPoi(poiId, (row) => {
      if (!row) {
        throw new BffProblem('NOT_FOUND');
      }
      return operation(row.author_user_id);
    });
  }

  private async ownedPoiPublicationHistory(client: PoolClient, authorId: string, ids: readonly string[]) {
    await lockPoiRows(client, ids);
    const history = await listOwnedPoiPublicationHistory(client, authorId, ids);
    if (history.size !== ids.length) {
      throw new BffProblem('NOT_FOUND');
    }
    return history;
  }

  withOwnedPoiPublicationHistory<T>(authorId: string, ids: readonly string[], operation: (history: ReadonlyMap<string, boolean>) => Promise<T>) {
    return this.database.transaction(async client => operation(await this.ownedPoiPublicationHistory(client, authorId, ids)));
  }

  withOwnedPoiStatistics<T>(authorId: string, poiId: string, operation: (source: OwnedPoiStatisticsSource) => Promise<T>) {
    const ids = [poiId];
    return this.database.transaction(async (client) => {
      const history = await this.ownedPoiPublicationHistory(client, authorId, ids);
      const wasPublic = history.get(poiId)!;
      const publication = wasPublic ? (await listPublicPoiPublicationSources(client, ids)).get(poiId) : undefined;
      return operation({ wasPublic, publication });
    });
  }

  async listPublicByIds(ids: readonly string[]) {
    if (!ids.length) {
      return new Map<string, PoiView>();
    }
    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(async (client) => {
      const rows = await listPublicPoiDetailRows(client, ids);
      return new Map(rows.map(row => [row.poi_id, poiView(row, false, row.primary_poi_id)]));
    }));
  }

  publicNotificationTargets(ids: readonly string[]) {
    if (!ids.length) {
      return Promise.resolve(new Map<string, PublicPoiPublicationSource>());
    }
    return this.database.withStablePoiAuthorVisibility(() =>
      this.database.transaction(client => listPublicPoiPublicationSources(client, ids)));
  }

  withPublicNotificationTargets<T>(
    ids: readonly string[], operation: (sources: ReadonlyMap<string, PublicPoiPublicationSource>) => Promise<T>,
  ) {
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      await client.query('SET LOCAL idle_in_transaction_session_timeout = \'10s\'');
      await client.query('SET LOCAL lock_timeout = \'2s\'');
      await lockPoiRows(client, ids);
      return operation(await listPublicPoiPublicationSources(client, ids));
    });
  }

  withPublicEpoch<T>(poiId: string, operation: (epoch: string) => Promise<T>) {
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      await lockPoiRows(client, [poiId]);
      const epoch = (await listPublicPoiEpochs(client, [poiId])).get(poiId);
      if (epoch === undefined) {
        throw new BffProblem('NOT_FOUND');
      }
      return operation(epoch);
    });
  }

  private withPublicPoi<T>(poiId: string, operation: (row: PoiRow | undefined) => Promise<T>) {
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      const row = await getPoiRow(client, poiId, 'share');
      return operation(row && isReadablePublicPoi(row) ? row : undefined);
    });
  }

  async selectForPlaceSearch(actorId: string, tripId: string, poiId: string, scope: PlaceSearchScope) {
    await this.access.requireTrip(actorId, tripId);
    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(async (client) => {
      const row = await searchPoiSelectionRow(client, actorId, tripId, poiId, scope);
      if (!row || !await this.poiAccess.canRead(row, actorId)) {
        throw new BffProblem('NOT_FOUND');
      }
      return { poi_id: row.poi_id, position: row.position, in_trip: row.in_trip };
    }));
  }

  async create(actorId: string, key: string, input: PoiCreateInput) {
    const { description, ...rest } = input;
    const cmd = command(actorId, 'create', actorId, key, { ...rest, description: description ?? null });
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`geo.poi.create:${actorId}`]);
      await requirePoiAuthorAvailable(client, actorId);
      await this.requireNewScope(actorId, input);
      const previous = await receipt<PoiView>(client, cmd);
      if (previous) {
        await this.requireEditor(client, actorId, previous.poi_id);
        await this.requireReceiptScope(actorId, previous);
        return previous.response;
      }
      await requireCategory(client, input.category_id);
      const review = await reviewDuplicates(client, actorId, input);
      const confirmation = input.duplicate_confirmation;
      const staleReview = (confirmation !== undefined || review.items.length > 0) && confirmation?.review_token !== review.review_token;
      if (staleReview || (review.items.some(item => item.kind === 'likely') && !confirmation?.reason)) {
        throw new BffProblem('POI_DUPLICATE_CONFIRMATION_REQUIRED');
      }
      const row: PoiRow = {
        poi_id: randomUUID(),
        author_user_id: actorId,
        author_publicly_available: true,
        poi_revision_id: randomUUID(),
        position_revision_id: randomUUID(),
        approved_position_revision_id: null,
        primary_media_id: null,
        version: '1',
        category_id: input.category_id,
        name: input.name,
        description: input.description ?? null,
        source: 'manual',
        position: input.position,
        visibility: input.visibility,
        scope_trip_id: input.scope_trip_id ?? null,
        moderation_status: 'pending',
        deleted: false,
        media: [],
      };
      await client.query('INSERT INTO geo.pois (id, author_user_id, head_revision_id) VALUES ($1,$2,$3)', [
        row.poi_id, actorId, row.poi_revision_id,
      ]);
      await storePosition(client, row.poi_id, row.position_revision_id, row.position);
      await insertRevision(client, row);
      const response = poiView(row, true);
      await storeReceipt(client, cmd, row, response);
      return response;
    });
  }

  async edit(actorId: string, poiId: string, key: string, input: PoiEditInput) {
    const cmd = command(actorId, 'edit', poiId, key, input);
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      const before = await this.requireEditor(client, actorId, poiId);
      await requireLegacyMutation(client, poiId);
      const previous = await receipt<PoiView>(client, cmd);
      if (previous) {
        await this.requireReceiptScope(actorId, previous);
        return previous.response;
      }
      requireRevision(before, input.poi_revision_id, actorId);
      if (input.category_id !== undefined && input.category_id !== before.category_id) {
        await requireCategory(client, input.category_id);
      }

      const { position, category_id, name, description } = input;
      const moved = position && (position.lon !== before.position.lon || position.lat !== before.position.lat);
      const next = nextRevision(before, {
        category_id: category_id ?? before.category_id,
        name: name ?? before.name,
        description: description === undefined ? before.description : description,
        ...(moved
          ? {
              position,
              position_revision_id: randomUUID(),
              approved_position_revision_id: null,
              moderation_status: 'pending',
            }
          : {}),
      });
      if (moved) {
        await storePosition(client, poiId, next.position_revision_id, next.position);
      }
      await advanceHead(client, next);
      const response = poiView(next, true);
      await storeReceipt(client, cmd, next, response);
      return response;
    });
  }

  async changeVisibility(actorId: string, poiId: string, key: string, input: PoiVisibilityInput) {
    const cmd = command(actorId, 'visibility', poiId, key, input);
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      const before = await this.requireEditor(client, actorId, poiId);
      await requireLegacyMutation(client, poiId);
      await this.requireNewScope(actorId, input);
      const previous = await receipt<VisibilityView>(client, cmd);
      if (previous) {
        await this.requireReceiptScope(actorId, previous);
        return previous.response;
      }
      requireRevision(before, input.poi_revision_id, actorId);
      const scopeTripId = input.scope_trip_id ?? null;
      const changed = before.visibility !== input.visibility || before.scope_trip_id !== scopeTripId;
      const next = changed
        ? nextRevision(before, {
            visibility: input.visibility,
            scope_trip_id: scopeTripId,
            moderation_status: 'pending',
            approved_position_revision_id: null,
          })
        : before;
      if (changed) {
        await advanceHead(client, next);
      }
      const response = visibilityView(next);
      await storeReceipt(client, cmd, next, response);
      return response;
    });
  }

  async remove(actorId: string, poiId: string, key: string, input: PoiRemoveInput): Promise<void> {
    const cmd = command(actorId, 'remove', poiId, key, input);
    await this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      const before = await this.requireEditor(client, actorId, poiId, true);
      if (await receipt<null>(client, cmd)) {
        return;
      }
      if (before.deleted) {
        throw new BffProblem('NOT_FOUND');
      }
      requireRevision(before, input.poi_revision_id, actorId);
      const next = nextRevision(before, { deleted: true, approved_position_revision_id: null, moderation_status: 'pending' });
      await advanceHead(client, next);
      await storeReceipt(client, cmd, next, null);
    });
  }

  async attach(actorId: string, tripId: string, poiId: string, key: string, expected?: PoiAttachReview): Promise<void> {
    const cmd = command(actorId, 'attach', poiId, key, expected ?? null, tripId);
    await this.access.requireTrip(actorId, tripId);
    await this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      await lockTripPoiLayer(client, tripId);
      const row = await this.requireReadable(client, actorId, poiId, 'share');
      await this.access.requireTrip(actorId, tripId);
      if (!fitsTripScope(row, tripId)) {
        throw new BffProblem('POI_SCOPE_RESTRICTED');
      }
      const lock = JSON.stringify(cmd.keys);
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lock]);
      if (await receipt<null>(client, cmd)) {
        return;
      }
      if (!await hasVisibleTripPoiLink(client, tripId, poiId)) {
        await assertNewPoiLinks(client, [poiId]);
      }
      if (expected) {
        const review = await reviewDuplicates(client, actorId, { ...expected, visibility: 'trip', scope_trip_id: tripId });
        if (review.review_token !== expected.review_token || !review.items.some(item => item.poi.poi_id === poiId)) {
          throw new BffProblem('POI_DUPLICATE_CONFIRMATION_REQUIRED');
        }
      }
      await client.query(
        'INSERT INTO geo.trip_pois (trip_id, poi_id, added_by_user_id) VALUES ($1,$2,$3) ON CONFLICT (trip_id, poi_id) DO NOTHING',
        [tripId, poiId, actorId],
      );
      await client.query('DELETE FROM geo.trip_poi_hides WHERE (trip_id, poi_id) = ($1,$2)', [tripId, poiId]);
      await storeReceipt(client, cmd, row, null);
    });
  }

  async moderate(actorId: string, poiId: string, key: string, input: PoiModerationInput) {
    if (!await this.access.canModerate(actorId)) {
      throw new BffProblem('NOT_FOUND');
    }
    const cmd = command(actorId, 'moderate', poiId, key, input);
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      const before = await getPoiRow(client, poiId, 'update');
      if (!before || !before.author_publicly_available || before.deleted || before.visibility !== 'global'
        || !await this.access.canModerate(actorId)) {
        throw new BffProblem('NOT_FOUND');
      }
      await requireLegacyMutation(client, poiId);
      const previous = await receipt<VisibilityView>(client, cmd);
      if (previous) {
        return previous.response;
      }
      requireRevision(before, input.poi_revision_id, actorId);
      const next = nextRevision(before, {
        moderation_status: input.decision,
        approved_position_revision_id: input.decision === 'approved' ? before.position_revision_id : null,
      });
      await advanceHead(client, next);
      await client.query(
        'INSERT INTO geo.poi_moderation_events (poi_id, poi_revision_id, actor_user_id, decision, reason) VALUES ($1,$2,$3,$4,$5)',
        [poiId, next.poi_revision_id, actorId, input.decision, input.reason ?? null],
      );
      const response = visibilityView(next);
      await storeReceipt(client, cmd, next, response);
      return response;
    });
  }

  private async approvedMedia(actorId: string | null, poiId: string, mediaId: string) {
    return this.database.transaction(async (client) => {
      const row = await this.requireReadable(client, actorId, poiId, 'share');
      if (!row.media.some(link => link.media_id === mediaId)) {
        throw new BffProblem('NOT_FOUND');
      }
      const { rows: [media] } = await client.query<{ object_key: string; media_type: string }>(
        `SELECT object_key, media_type FROM geo.poi_media
         WHERE poi_id = $1 AND id = $2 AND moderation_status = 'approved' AND deleted_at IS NULL`, [poiId, mediaId],
      );
      const contentType = media && imageType(media.media_type);
      if (!media || !contentType) {
        throw new BffProblem('NOT_FOUND');
      }
      return { objectKey: media.object_key, contentType };
    });
  }

  async media(actorId: string | null, poiId: string, mediaId: string) {
    const expected = await this.approvedMedia(actorId, poiId, mediaId);
    const bytes = await readPoiMedia(this.database, expected.objectKey, expected.contentType);
    const current = await this.withStableAuthorVisibility(() => this.approvedMedia(actorId, poiId, mediaId));
    if (current.objectKey !== expected.objectKey || current.contentType !== expected.contentType) {
      throw new BffProblem('NOT_FOUND');
    }
    return { contentType: current.contentType, bytes };
  }
}
