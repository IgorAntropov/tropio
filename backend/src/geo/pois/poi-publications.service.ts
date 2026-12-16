import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { GeoAccess } from '../geo-access.js';
import { GeoDatabase } from '../geo-database.js';
import {
  advanceHead,
  getPoiRow,
  listPublicationPoiRows,
  listPublicAuthorPoiRows,
  poiView,
  requirePoiAuthorAvailable,
  storePosition,
} from './poi-data.js';
import type {
  PoiRow,
  PublicAuthorOrder,
} from './poi-data.js';
import { revokePoiPublication } from './poi-publication-moderation.js';
import type {
  publicationDecisionInput,
  publicationDraftInput,
  publicationListInput,
  publicationRevisionInput,
  PublicationScope,
  publicationSubmitInput,
  publicAuthorPublicationListInput,
} from './poi-publications.input.js';
import {
  promotePublicationMedia,
  publicationDraft,
  publicationReceipt,
  publicationReceiptWithoutHiddenPhotos,
  publicationView,
  readWorkflow,
  requirePublicationMedia,
  storePublicationReceipt,
  writeWorkflow,
} from './poi-publications.store.js';
import {
  listPoiReportAuthorFeedback,
  listPoiReportCorrections,
  resolvePoiReportCorrections,
} from './poi-reports.store.js';
import type {
  PublicationOperation,
  PublicationRow,
  PublicationState,
} from './poi-publications.store.js';
import {
  nextRevision,
  requireCategory,
  reviewDuplicates,
} from './poi.service.js';

type VersionedInput = { workflow_revision_id: string | null };
type Update = (client: PoolClient, before: PoiRow, workflow: PublicationRow | undefined) => Promise<{
  head: PoiRow;
  workflow: PublicationRow;
}>;

function cursorFor(scope: string, id: string) {
  return Buffer.from(`${scope}:${id}`).toString('base64url');
}

function readCursor(scope: string, cursor?: string) {
  if (!cursor) {
    return null;
  }
  const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
  const id = decoded.slice(scope.length + 1);
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u.test(id) || cursorFor(scope, id) !== cursor) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return id;
}

function page<T extends { poi_id: string }>(scope: string, items: T[], limit: number) {
  const visible = items.slice(0, limit);
  return {
    items: visible,
    next_cursor: items.length > limit ? cursorFor(scope, visible.at(-1)!.poi_id) : null,
  };
}

function authorCursor(author: string, row: PublicAuthorOrder) {
  return Buffer.from(JSON.stringify([1, author, row.poi_id, row.published_at, row.order_name])).toString('base64url');
}

function readAuthorCursor(author: string, cursor?: string): PublicAuthorOrder | null {
  if (!cursor) {
    return null;
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  }
  catch {
    throw new BffProblem('INVALID_REQUEST');
  }
  if (!Array.isArray(decoded) || decoded.length !== 5) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const [version, owner, poi_id, published_at, order_name] = decoded;
  const date = typeof published_at === 'string' ? new Date(published_at) : undefined;
  const dateValid = date && Number.isFinite(date.valueOf()) && date.getUTCFullYear() > 0
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u.test(published_at)
    && date.toISOString().slice(0, 23) === published_at.slice(0, 23);
  if (version !== 1 || owner !== author || typeof poi_id !== 'string'
    || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u.test(poi_id) || (published_at !== null && !dateValid)
    || typeof order_name !== 'string' || order_name.includes('\0') || (published_at !== null && order_name !== '')) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const result = { poi_id, published_at, order_name };
  if (authorCursor(author, result) !== cursor) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return result;
}

function transition(row: PublicationRow, state: PublicationState, reason: string | null = null) {
  return {
    ...row,
    revision_id: randomUUID(),
    state,
    reason,
  };
}

function requireWorkflow(workflow: PublicationRow | undefined, ...states: PublicationState[]) {
  if (!workflow || !states.includes(workflow.state)) {
    throw new BffProblem('POI_REVISION_CONFLICT');
  }
  return workflow;
}

function moved(head: PoiRow, draft: PublicationRow) {
  return draft.lon !== head.position.lon || draft.lat !== head.position.lat;
}

async function promoteHead(client: PoolClient, before: PoiRow, pending: PublicationRow) {
  await promotePublicationMedia(client, before.poi_id, pending.media_ids);
  const position = { lon: pending.lon, lat: pending.lat };
  const positionId = moved(before, pending) ? randomUUID() : before.position_revision_id;
  if (positionId !== before.position_revision_id) {
    await storePosition(client, before.poi_id, positionId, position);
  }
  const head = nextRevision(before, {
    position,
    position_revision_id: positionId,
    approved_position_revision_id: positionId,
    name: pending.name,
    description: pending.description,
    category_id: pending.category_id,
    visibility: 'global',
    moderation_status: 'approved',
    primary_media_id: pending.media_ids[0] ?? null,
  });
  await advanceHead(client, head);
  return head;
}

@Injectable()
export class PoiPublicationsService {
  constructor(
    @Inject(GeoDatabase) private readonly database: GeoDatabase,
    @Inject(GeoAccess) private readonly access: GeoAccess,
  ) {}

  private async requireHead(client: PoolClient, actorId: string, poiId: string, scope: PublicationScope, lock: 'share' | 'update') {
    if (scope === 'moderation' && !await this.access.canModerate(actorId)) {
      throw new BffProblem('NOT_FOUND');
    }
    const head = await getPoiRow(client, poiId, lock);
    if (!head || !head.author_publicly_available || head.deleted || head.visibility === 'trip'
      || (scope === 'mine' && head.author_user_id !== actorId)) {
      throw new BffProblem('NOT_FOUND');
    }
    return head;
  }

  async list(actorId: string, input: ReturnType<typeof publicationListInput>) {
    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(async (client) => {
      const moderation = input.scope === 'moderation';
      if (moderation && !await this.access.canModerate(actorId)) {
        throw new BffProblem('NOT_FOUND');
      }
      const scope = `${input.scope}:${actorId}`;
      const rows = await listPublicationPoiRows<PublicationRow>(client, moderation ? null : actorId,
        readCursor(scope, input.cursor), input.limit + 1);
      return page(scope, rows.map(row => publicationView(row, row.workflow, moderation)), input.limit);
    }));
  }

  async author(authorId: string, input: ReturnType<typeof publicAuthorPublicationListInput>) {
    return this.database.withStablePoiAuthorVisibility(async () => {
      await this.access.requirePublicProfile(authorId);
      const { total, items } = await this.database.transaction(async (client) => {
        await requirePoiAuthorAvailable(client, authorId);
        return listPublicAuthorPoiRows(client, authorId, readAuthorCursor(authorId, input.cursor), input.limit + 1);
      });
      await this.access.requirePublicProfile(authorId);
      const visible = items.slice(0, input.limit);
      return {
        total,
        items: visible.map((row) => {
          const cover = row.media.find(item => item.media_id === row.primary_media_id) ?? row.media[0];
          return { ...poiView(row, false), category_label: row.category_label, ...(cover ? { cover } : {}) };
        }),
        next_cursor: items.length > input.limit ? authorCursor(authorId, visible.at(-1)!) : null,
      };
    });
  }

  async get(actorId: string, poiId: string, scope: PublicationScope = 'mine') {
    return this.database.withStablePoiAuthorVisibility(() => this.database.transaction(async (client) => {
      const head = await this.requireHead(client, actorId, poiId, scope, 'share');
      const workflow = await readWorkflow(client, poiId);
      if (scope === 'moderation' && workflow?.state !== 'pending') {
        throw new BffProblem('NOT_FOUND');
      }
      const current = publicationView(head, workflow, scope === 'moderation');
      if (scope === 'moderation') {
        const corrections = await listPoiReportCorrections(client, poiId);
        if (!await this.access.canModerate(actorId)) {
          throw new BffProblem('NOT_FOUND');
        }
        return corrections.length ? { ...current, report_corrections: corrections } : current;
      }
      const feedback = await listPoiReportAuthorFeedback(client, poiId);
      const view = feedback.length ? { ...current, moderation_feedback: feedback } : current;
      if (workflow?.state === 'pending') {
        return view;
      }
      const { rows } = await client.query<{ media_id: string }>(
        `SELECT id AS media_id FROM geo.poi_media WHERE poi_id = $1 AND deleted_at IS NULL
         AND moderation_status = 'pending' AND NOT (id = ANY($2::uuid[]))
         ORDER BY position`,
        [poiId, current.draft.media.map(photo => photo.media_id)],
      );
      if (!rows.length) {
        return view;
      }
      return {
        ...view,
        unattached_media: rows.map(photo => ({
          media_id: photo.media_id,
          href: `/api/v1/pois/${poiId}/publication/draft-media/${photo.media_id}`,
        })),
      };
    }));
  }

  private async execute(
    actorId: string, poiId: string, key: string, operation: PublicationOperation, input: VersionedInput, update: Update,
  ) {
    const moderator = operation === 'decide';
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      const head = await this.requireHead(client, actorId, poiId, moderator ? 'moderation' : 'mine', 'update');
      const workflow = await readWorkflow(client, poiId);
      const command = [actorId, operation, poiId, key] as const;
      if (moderator && !await this.access.canModerate(actorId)) {
        throw new BffProblem('NOT_FOUND');
      }
      const previous = await publicationReceipt(client, command, input);
      if (previous) {
        if (moderator && workflow?.revision_id !== previous.workflow_revision_id) {
          throw new BffProblem('NOT_FOUND');
        }
        return publicationReceiptWithoutHiddenPhotos(client, previous);
      }
      if ((workflow?.revision_id ?? null) !== input.workflow_revision_id) {
        throw new BffProblem('POI_REVISION_CONFLICT');
      }
      const next = await update(client, head, workflow);
      const view = publicationView(next.head, next.workflow, moderator);
      await storePublicationReceipt(client, command, input, view);
      return view;
    });
  }

  save(actorId: string, poiId: string, key: string, input: ReturnType<typeof publicationDraftInput>) {
    return this.execute(actorId, poiId, key, 'save', input, async (client, head, workflow) => {
      if (workflow?.state === 'pending') {
        throw new BffProblem('POI_REVISION_CONFLICT');
      }
      await requireCategory(client, input.category_id);
      const mediaIds = input.media_ids ?? publicationDraft(head, workflow).media_ids;
      await requirePublicationMedia(client, poiId, mediaIds);
      const saved = await writeWorkflow(client, {
        poi_id: poiId,
        revision_id: randomUUID(),
        category_id: input.category_id,
        name: input.name,
        description: input.description,
        lon: input.position.lon,
        lat: input.position.lat,
        media_ids: mediaIds,
        state: 'draft',
        reason: null,
        duplicate_reason: null,
      });
      return { head, workflow: saved };
    });
  }

  async duplicateCheck(actorId: string, poiId: string) {
    return this.database.transaction(async (client) => {
      const head = await this.requireHead(client, actorId, poiId, 'mine', 'share');
      const draft = requireWorkflow(await readWorkflow(client, poiId), 'draft', 'rejected');
      return reviewDuplicates(client, actorId, { ...publicationDraft(head, draft), visibility: 'global' }, poiId);
    });
  }

  submit(actorId: string, poiId: string, key: string, input: ReturnType<typeof publicationSubmitInput>) {
    return this.execute(actorId, poiId, key, 'submit', input, async (client, before, workflow) => {
      const draft = requireWorkflow(workflow, 'draft', 'rejected');
      await requireCategory(client, draft.category_id);
      await requirePublicationMedia(client, poiId, draft.media_ids);
      const review = await reviewDuplicates(client, actorId, { ...publicationDraft(before, draft), visibility: 'global' }, poiId);
      const confirmation = input.duplicate_confirmation;
      if (((confirmation || review.items.length) && confirmation?.review_token !== review.review_token)
        || (review.items.some(item => item.kind === 'likely') && !confirmation?.reason)) {
        throw new BffProblem('POI_DUPLICATE_CONFIRMATION_REQUIRED');
      }
      const head = moved(before, draft) ? await revokePoiPublication(client, before, true) : before;
      return {
        head,
        workflow: await writeWorkflow(client, {
          ...transition(draft, 'pending'),
          duplicate_reason: confirmation?.reason ?? null,
        }),
      };
    });
  }

  decide(actorId: string, poiId: string, key: string, input: ReturnType<typeof publicationDecisionInput>) {
    return this.execute(actorId, poiId, key, 'decide', input, async (client, before, workflow) => {
      const pending = requireWorkflow(workflow, 'pending');
      let head = before;
      if (input.decision === 'approved') {
        await requireCategory(client, pending.category_id);
        head = await promoteHead(client, before, pending);
        if (input.resolve_report_cases) {
          const approved = await getPoiRow(client, poiId);
          if (!approved) {
            throw new BffProblem('POI_REPORT_CASE_CONFLICT');
          }
          await resolvePoiReportCorrections(client, {
            poiId,
            reviewerId: actorId,
            head: approved,
            cases: input.resolve_report_cases,
          });
        }
        await client.query(
          `INSERT INTO geo.poi_moderation_events (poi_id, poi_revision_id, actor_user_id, decision, reason)
             VALUES ($1,$2,$3,$4,$5)`,
          [poiId, head.poi_revision_id, actorId, input.decision, input.reason ?? null],
        );
      }
      await client.query(
        `INSERT INTO geo.poi_publication_decisions (poi_id, submitted_revision_id, moderator_id, decision, reason, submitted_draft)
           VALUES ($1,$2,$3,$4,$5,$6)`,
        [poiId, pending.revision_id, actorId, input.decision, input.reason ?? null,
          JSON.stringify({ ...publicationDraft(before, pending), duplicate_reason: pending.duplicate_reason })],
      );
      const resulting = input.decision === 'approved'
        ? transition(pending, 'published')
        : transition(pending, 'rejected', input.reason);
      return { head, workflow: await writeWorkflow(client, resulting) };
    });
  }

  withdraw(actorId: string, poiId: string, key: string, input: ReturnType<typeof publicationRevisionInput>) {
    return this.execute(actorId, poiId, key, 'withdraw', input, async (client, before, workflow) => {
      const draft = requireWorkflow(workflow, 'draft', 'pending', 'rejected', 'published');
      const head = await revokePoiPublication(client, before, false);
      return { head, workflow: await writeWorkflow(client, transition(draft, 'draft')) };
    });
  }

  cancel(actorId: string, poiId: string, key: string, input: ReturnType<typeof publicationRevisionInput>) {
    return this.execute(actorId, poiId, key, 'cancel', input, async (client, head, workflow) => ({
      head,
      workflow: await writeWorkflow(client, transition(requireWorkflow(workflow, 'pending'), 'draft')),
    }));
  }
}
