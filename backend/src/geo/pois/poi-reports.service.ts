import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import { GeoAccess } from '../geo-access.js';
import { GeoDatabase } from '../geo-database.js';
import {
  getPoiDetailRow,
  isPublicPoi,
} from './poi-data.js';
import type { PoiRow } from './poi-data.js';
import {
  decodeDuplicateCursor,
  encodeDuplicateCursor,
} from './poi-duplicates.input.js';
import { lockDuplicateCommand } from './poi-duplicates.store.js';
import type {
  createPoiReportInput,
  decidePoiReportInput,
  getPoiReportCaseInput,
  listPoiReportInput,
  ReportReason,
  ReportTarget,
} from './poi-reports.input.js';
import {
  findActiveCase,
  findPreviousReport,
  findReporterCase,
  findReportReceipt,
  getReportStatus,
  insertPoiReport,
  insertReportCase,
  listReportCaseMaterials,
  listReportCaseRows,
  lockReportPoi,
  readReportCase,
  recordReportDecision,
  refreshReportCase,
  registerReportUpdate,
  saveReportReceipt,
} from './poi-reports.store.js';
import type { ReportCommand } from './poi-reports.store.js';

type ReportReceipt = Awaited<ReturnType<typeof insertPoiReport>>;

function fingerprint(input: unknown) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

async function currentReportCard(client: PoolClient, poiId: string) {
  const row = await getPoiDetailRow(client, poiId, true);
  return row && isPublicPoi(row) && row.report_revision_id ? { ...row, report_revision_id: row.report_revision_id } : undefined;
}

function targetValue(row: PoiRow, reason: ReportReason, target: ReportTarget) {
  switch (target.kind) {
    case 'photo':
      return row.media.find(item => item.media_id === target.media_id)?.media_id;
    case 'name':
      return row.name;
    case 'description':
      return row.description;
    case 'category':
      return row.category_id;
    case 'position':
      return [row.position.lon, row.position.lat];
    case 'place':
      return reason === 'closed_or_missing'
        ? row.description
        : [row.name, row.description, row.category_id, row.position.lon, row.position.lat, row.media.map(item => item.media_id).sort()];
  }
}

function subjectFingerprint(row: PoiRow | undefined, reason: ReportReason, target: ReportTarget) {
  if (!row) {
    return undefined;
  }
  const value = targetValue(row, reason, target);
  return value === undefined ? undefined : fingerprint([row.poi_id, reason, target.kind, value]);
}

function caseTarget(item: NonNullable<Awaited<ReturnType<typeof readReportCase>>>): ReportTarget {
  return item.target_kind === 'photo' ? { kind: 'photo', media_id: item.target_media_id! } : { kind: item.target_kind };
}

function reviewedFragment(row: PoiRow, target: ReportTarget) {
  if (target.kind === 'category') {
    return { kind: target.kind, category_id: row.category_id };
  }
  if (target.kind === 'name' || target.kind === 'description') {
    const text = row[target.kind]?.trim();
    if (text) {
      return { kind: target.kind, excerpt: [...text].slice(0, 1000).join('') };
    }
  }
}

async function lockCommand(client: PoolClient, command: ReportCommand) {
  await lockDuplicateCommand(client, `geo.poi_report_commands:${command.actor}:${command.operation}:${command.resource}:${command.key}`);
}

async function replay<T>(client: PoolClient, command: ReportCommand, digest: string) {
  const previous = await findReportReceipt<T>(client, command);
  if (!previous) {
    return undefined;
  }
  if (previous.response === null) {
    throw new BffProblem('NOT_FOUND');
  }
  if (previous.fingerprint !== digest) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
  return { status: previous.status_code, response: previous.response };
}

@Injectable()
export class PoiReportsService {
  constructor(
    @Inject(GeoDatabase) private readonly database: GeoDatabase,
    @Inject(GeoAccess) private readonly access: GeoAccess,
  ) {}

  async report(actor: string, poiId: string, key: string, input: ReturnType<typeof createPoiReportInput>) {
    const command: ReportCommand = {
      actor,
      resource: poiId,
      key,
      operation: 'report',
    };
    const digest = fingerprint(input);
    return this.database.transaction(async (client) => {
      await lockCommand(client, command);
      const previous = await replay<ReportReceipt>(client, command, digest);
      if (previous) {
        return previous;
      }
      await lockReportPoi(client, poiId, 'update');
      const row = await currentReportCard(client, poiId);
      if (!row) {
        throw new BffProblem('NOT_FOUND');
      }
      if (row.report_revision_id !== input.report_revision_id) {
        throw new BffProblem('POI_REVISION_CONFLICT');
      }
      const signature = subjectFingerprint(row, input.reason, input.target);
      if (!signature) {
        throw new BffProblem('NOT_FOUND');
      }
      const target = {
        poi: poiId,
        reason: input.reason,
        kind: input.target.kind,
        media: input.target.kind === 'photo' ? input.target.media_id : null,
      };
      const active = await findActiveCase(client, target);
      const existing = active ? await findReporterCase(client, active.case_id, actor) : await findPreviousReport(client, actor, target);
      if (existing && (active || ('subject_fingerprint' in existing && existing.subject_fingerprint === signature))) {
        const { report_id, status_href, created_at } = existing;
        if (active && 'latest_subject_fingerprint' in existing && existing.latest_subject_fingerprint !== signature) {
          await registerReportUpdate(client, report_id, row.report_revision_id, signature, input.details);
          await refreshReportCase(client, active.case_id);
        }
        const response = { report_id, status_href, created_at };
        await saveReportReceipt(client, command, digest, 200, response);
        return { status: 200, response };
      }
      const caseId = active?.case_id ?? await insertReportCase(client, target, signature, row.report_revision_id);
      const response = await insertPoiReport(client, caseId, actor, row.report_revision_id, signature, input.details);
      if (active) {
        await refreshReportCase(client, active.case_id);
      }
      await saveReportReceipt(client, command, digest, 201, response);
      return { status: 201, response };
    });
  }

  async status(actor: string, reportId: string) {
    return this.database.transaction(async (client) => {
      const row = await getReportStatus(client, actor, reportId);
      if (!row) {
        throw new BffProblem('NOT_FOUND');
      }
      const { poi_href, ...status } = row;
      return { ...status, ...(poi_href ? { poi_href } : {}) };
    });
  }

  async cases(actor: string, input: ReturnType<typeof listPoiReportInput>) {
    await this.requireModerator(actor);
    const scope = `poi-report-cases:${actor}:${input.state ?? 'all'}:${input.priority ?? 'all'}`;
    const priority = input.cursor?.slice(0, 2);
    if (input.cursor !== undefined && priority !== '1-' && priority !== '0-') {
      throw new BffProblem('INVALID_REQUEST');
    }
    const position = decodeDuplicateCursor(scope, input.cursor?.slice(2));
    if (input.cursor !== undefined && !position) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const cursor = position && { ...position, priority: priority === '1-' };
    return this.database.transaction(async (client) => {
      const rows = await listReportCaseRows(client, input.state, input.priority, cursor, input.limit + 1);
      const items = rows.slice(0, input.limit);
      const last = items.at(-1);
      await this.requireModerator(actor);
      return {
        items,
        next_cursor: last && rows.length > input.limit
          ? `${last.priority ? '1' : '0'}-${encodeDuplicateCursor(scope, { at: last.updated_at, id: last.case_id })}`
          : null,
      };
    });
  }

  async detail(actor: string, caseId: string, input: ReturnType<typeof getPoiReportCaseInput>) {
    await this.requireModerator(actor);
    const scope = `poi-report:${actor}:${caseId}`;
    const cursor = decodeDuplicateCursor(scope, input.cursor);
    return this.database.transaction(async (client) => {
      const initial = await this.requireCase(client, caseId);
      await lockReportPoi(client, initial.poi_id, 'share');
      const item = await this.requireCase(client, caseId);
      const row = await currentReportCard(client, item.poi_id);
      const { case_id, case_revision_id, reason, state, priority, updated_at, closed_at } = item;
      const response = {
        case_id,
        case_revision_id,
        reason,
        state,
        priority,
        updated_at,
        closed_at,
        report_revision_id: row?.report_revision_id ?? null,
      };
      if (closed_at) {
        await this.requireModerator(actor);
        return { ...response, available_actions: [], materials: null };
      }
      const target = caseTarget(item);
      const signature = subjectFingerprint(row, reason, target);
      const currentCard = row && {
        poi_id: row.poi_id,
        category_id: row.category_id,
        name: row.name,
        position: row.position,
        media: row.media,
        ...(row.description === null ? {} : { description: row.description }),
      };
      const fragment = row && row.report_revision_id === item.reviewed_report_revision_id && reason !== 'privacy_disclosure'
        ? reviewedFragment(row, target)
        : undefined;
      const reports = await listReportCaseMaterials(client, caseId,
        reason === 'privacy_disclosure' ? null : response.report_revision_id, cursor, input.limit + 1);
      const page = reports.slice(0, input.limit);
      const last = page.at(-1);
      await this.requireModerator(actor);
      return {
        ...response,
        available_actions: [
          ...(signature ? ['reject'] : []),
          ...(signature === item.subject_fingerprint ? [] : ['close_without_action']),
        ],
        materials: {
          target,
          reviewed_report_revision_id: item.reviewed_report_revision_id,
          ...(currentCard ? { current_card: currentCard } : {}),
          ...(fragment ? { reviewed_fragment: fragment } : {}),
          reports: page,
          next_reports_cursor: last && reports.length > input.limit
            ? encodeDuplicateCursor(scope, { at: last.created_at, id: last.report_id })
            : null,
          photos: [],
        },
      };
    });
  }

  async decide(actor: string, caseId: string, key: string, input: ReturnType<typeof decidePoiReportInput>) {
    await this.requireModerator(actor);
    const command: ReportCommand = {
      actor,
      resource: caseId,
      key,
      operation: 'decision',
    };
    const digest = fingerprint(input);
    return this.database.transaction(async (client) => {
      await lockCommand(client, command);
      const initial = await this.requireCase(client, caseId);
      await lockReportPoi(client, initial.poi_id, 'update');
      await this.requireModerator(actor);
      const previous = await replay<Awaited<ReturnType<typeof recordReportDecision>>>(client, command, digest);
      if (previous) {
        return previous.response;
      }
      const item = await this.requireCase(client, caseId);
      const row = await currentReportCard(client, item.poi_id);
      const signature = subjectFingerprint(row, item.reason, caseTarget(item));
      const { action } = input;
      if (action !== 'reject' && action !== 'close_without_action') {
        throw new BffProblem('POI_REPORT_CASE_CONFLICT');
      }
      if (item.closed_at || item.case_revision_id !== input.case_revision_id
        || (row?.report_revision_id ?? null) !== input.report_revision_id
        || (action === 'reject' ? !signature : signature === item.subject_fingerprint)) {
        throw new BffProblem('POI_REPORT_CASE_CONFLICT');
      }
      const outcome = action === 'reject' ? 'not_confirmed' : signature ? 'already_corrected' : 'subject_unavailable';
      const reviewed = row && signature ? { revision: row.report_revision_id, fingerprint: signature } : undefined;
      const result = await recordReportDecision(client, item, actor, action, input.basis, reviewed, outcome);
      await saveReportReceipt(client, command, digest, 200, result);
      await this.requireModerator(actor);
      return result;
    });
  }

  private async requireModerator(actor: string) {
    if (!await this.access.canModerate(actor)) {
      throw new BffProblem('NOT_FOUND');
    }
  }

  private async requireCase(client: PoolClient, caseId: string) {
    const item = await readReportCase(client, caseId);
    if (!item) {
      throw new BffProblem('NOT_FOUND');
    }
    return item;
  }
}
