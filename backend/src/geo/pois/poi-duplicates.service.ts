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
  decodeDuplicateCursor,
  encodeDuplicateCursor,
} from './poi-duplicates.input.js';
import type {
  DuplicateCaseState,
  DuplicateDecisionInput,
  DuplicateReportInput,
} from './poi-duplicates.input.js';
import {
  advanceDuplicateCase,
  casePair,
  comparisonRevisions,
  createDuplicateCase,
  decisionReceipt,
  duplicateCards,
  getOrCreatePair,
  incompatibleDuplicateLink,
  listCaseReports,
  listDuplicateCases,
  lockDuplicateCommand,
  lockDuplicatePois,
  readDuplicateCase,
  readReportState,
  removeDuplicateLink,
  reportReceipt,
  storeDuplicateDecision,
  storeDuplicateLink,
  storeDuplicateReport,
} from './poi-duplicates.store.js';
import type {
  ComparisonRevision,
  DuplicateCase,
  DuplicateDecision,
} from './poi-duplicates.store.js';

type PageInput = { limit: number; cursor: string | undefined };

function fingerprint(input: DuplicateReportInput | DuplicateDecisionInput): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

function compareReceipt(previous: string, current: string) {
  if (previous !== current) {
    throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
  }
}

function revisionsMatch(
  actual: readonly ComparisonRevision[], expected: Extract<DuplicateDecisionInput, { action: 'confirm' | 'reject' | 'reconfirm' }>['poi_revisions'],
): boolean {
  return actual.length === 2 && !!expected && actual.every((row, index) => {
    const supplied = expected[index]!;
    return row.poi_id === supplied.poi_id && row.poi_revision_id === supplied.poi_revision_id;
  });
}

function decisionDetails(item: DuplicateCase, revisions: readonly ComparisonRevision[], direction?: { duplicate: string; primary: string }): DuplicateDecision {
  return {
    duplicate_poi_id: direction?.duplicate ?? null,
    primary_poi_id: direction?.primary ?? null,
    first_poi_revision_id: revisions.find(row => row.poi_id === item.first_poi_id)?.poi_revision_id ?? null,
    second_poi_revision_id: revisions.find(row => row.poi_id === item.second_poi_id)?.poi_revision_id ?? null,
  };
}

function publicDecision(item: DuplicateCase) {
  if (!item.current_decision_id) {
    return null;
  }
  return {
    decision_id: item.current_decision_id,
    ...(item.both_available && item.duplicate_poi_id && item.primary_poi_id
      ? { duplicate_poi_id: item.duplicate_poi_id, primary_poi_id: item.primary_poi_id }
      : {}),
  };
}

@Injectable()
export class PoiDuplicatesService {
  constructor(
    @Inject(GeoDatabase) private readonly database: GeoDatabase,
    @Inject(GeoAccess) private readonly access: GeoAccess,
  ) {}

  async report(actorId: string, key: string, input: DuplicateReportInput) {
    const hash = fingerprint(input);
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      await lockDuplicateCommand(client, `geo.poi_duplicate_reports:${actorId}:${key}`);
      await lockDuplicatePois(client, input.poi_ids);
      if ((await comparisonRevisions(client, input.poi_ids)).length !== 2) {
        throw new BffProblem('NOT_FOUND');
      }
      const previous = await reportReceipt(client, actorId, key);
      if (previous) {
        compareReceipt(previous.fingerprint, hash);
        return { report_id: previous.report_id };
      }
      const pair = await getOrCreatePair(client, input.poi_ids);
      const current = pair.current_case_id ? await readDuplicateCase(client, pair.current_case_id) : undefined;
      const caseId = !current || current.state === 'rejected' || current.state === 'withdrawn'
        ? await createDuplicateCase(client, pair.pair_id)
        : current.case_id;
      return storeDuplicateReport(client, caseId, actorId, key, hash, input.reason);
    });
  }

  async reportStatus(actorId: string, reportId: string) {
    return this.database.transaction(async (client) => {
      const report = await readReportState(client, actorId, reportId);
      if (!report) {
        throw new BffProblem('NOT_FOUND');
      }
      return { report_id: reportId, state: report.state };
    });
  }

  async cases(actorId: string, input: PageInput & { state: DuplicateCaseState | undefined }) {
    await this.requireModerator(actorId);
    const scope = `cases:${input.state ?? 'all'}`;
    const cursor = decodeDuplicateCursor(scope, input.cursor);
    return this.database.transaction(async (client) => {
      const rows = await listDuplicateCases(client, input.state, cursor, input.limit + 1);
      const items = rows.slice(0, input.limit);
      const last = items.at(-1);
      await this.requireModerator(actorId);
      return {
        items,
        next_cursor: last && rows.length > input.limit ? encodeDuplicateCursor(scope, { at: last.updated_at, id: last.case_id }) : null,
      };
    });
  }

  async caseDetail(actorId: string, caseId: string, input: PageInput) {
    await this.requireModerator(actorId);
    const scope = `reports:${caseId}`;
    const cursor = decodeDuplicateCursor(scope, input.cursor);
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const item = await readDuplicateCase(client, caseId);
      if (!item) {
        throw new BffProblem('NOT_FOUND');
      }
      const pois = await duplicateCards(client, [item.first_poi_id, item.second_poi_id]);
      const response = {
        case_id: item.case_id,
        case_revision_id: item.case_revision_id,
        state: item.state,
        pois,
        current_decision: publicDecision(item),
      };
      if (!item.both_available) {
        await this.requireModerator(actorId);
        return response;
      }
      const rows = await listCaseReports(client, caseId, cursor, input.limit + 1);
      const reports = rows.slice(0, input.limit);
      const last = reports.at(-1);
      await this.requireModerator(actorId);
      return {
        ...response,
        reports,
        next_reports_cursor: last && rows.length > input.limit ? encodeDuplicateCursor(scope, { at: last.created_at, id: last.report_id }) : null,
      };
    });
  }

  async decide(actorId: string, caseId: string, key: string, input: DuplicateDecisionInput) {
    await this.requireModerator(actorId);
    const hash = fingerprint(input);
    return this.database.poiAuthorVisibilityTransaction('shared', async (client) => {
      await lockDuplicateCommand(client, `geo.poi_duplicate_decisions:${caseId}:${actorId}:${key}`);
      const pair = await casePair(client, caseId);
      if (!pair) {
        throw new BffProblem('NOT_FOUND');
      }
      await lockDuplicatePois(client, pair);
      await this.requireModerator(actorId);
      const previous = await decisionReceipt(client, caseId, actorId, key);
      if (previous) {
        compareReceipt(previous.fingerprint, hash);
        return { decision_id: previous.decision_id, action: previous.action };
      }
      const item = await readDuplicateCase(client, caseId);
      if (!item || item.current_case_id !== caseId || item.case_revision_id !== input.case_revision_id) {
        throw new BffProblem('POI_DUPLICATE_CASE_CONFLICT');
      }
      const revisions = await comparisonRevisions(client, pair);
      const result = await this.applyDecision(client, actorId, item, revisions, key, hash, input);
      await this.requireModerator(actorId);
      return result;
    });
  }

  private async requireModerator(actorId: string): Promise<void> {
    if (!await this.access.canModerate(actorId)) {
      throw new BffProblem('NOT_FOUND');
    }
  }

  private async applyDecision(
    client: PoolClient, actorId: string, item: DuplicateCase, revisions: readonly ComparisonRevision[],
    key: string, hash: string, input: DuplicateDecisionInput,
  ) {
    const caseId = item.case_id;
    if (input.action === 'withdraw') {
      if (item.active_decision_id !== input.decision_id || !item.duplicate_poi_id || !item.primary_poi_id) {
        throw new BffProblem('POI_DUPLICATE_CASE_CONFLICT');
      }
      const details = decisionDetails(item, revisions, { duplicate: item.duplicate_poi_id, primary: item.primary_poi_id });
      const result = await storeDuplicateDecision(client, item, actorId, key, hash, input, details);
      await removeDuplicateLink(client, caseId, input.decision_id);
      await advanceDuplicateCase(client, caseId, result.decision_id, 'withdrawn');
      return result;
    }

    const matched = revisionsMatch(revisions, input.poi_revisions);
    if (input.action === 'reject') {
      if (item.state !== 'pending' || (item.both_available ? !matched : input.poi_revisions !== undefined)) {
        throw new BffProblem('POI_DUPLICATE_CASE_CONFLICT');
      }
      const result = await storeDuplicateDecision(client, item, actorId, key, hash, input, decisionDetails(item, revisions));
      await advanceDuplicateCase(client, caseId, result.decision_id, 'rejected');
      return result;
    }

    const primary = revisions.find(row => row.poi_id === input.primary_poi_id);
    const duplicate = revisions.find(row => row.poi_id !== input.primary_poi_id);
    const stateMatches = input.action === 'confirm'
      ? item.state === 'pending'
      : item.state === 'needs_review' && item.primary_poi_id === input.primary_poi_id;
    if (!matched || !stateMatches || !primary || !duplicate || await incompatibleDuplicateLink(client, caseId, duplicate.poi_id, primary.poi_id)) {
      throw new BffProblem('POI_DUPLICATE_CASE_CONFLICT');
    }
    const details = decisionDetails(item, revisions, { duplicate: duplicate.poi_id, primary: primary.poi_id });
    const result = await storeDuplicateDecision(client, item, actorId, key, hash, input, details);
    await storeDuplicateLink(client, caseId, result.decision_id, duplicate, primary);
    await advanceDuplicateCase(client, caseId, result.decision_id, 'confirmed');
    return result;
  }
}
