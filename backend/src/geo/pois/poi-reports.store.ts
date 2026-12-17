import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import {
  getPoiDetailRow,
  isReadablePublicPoi,
} from './poi-data.js';
import type { PoiRow } from './poi-data.js';
import type { Cursor } from './poi-duplicates.input.js';
import type {
  ReportAction,
  ReportReason,
  ReportState,
  ReportTarget,
  ReportTargetKind,
} from './poi-reports.input.js';
import {
  fingerprint,
  subjectFingerprint,
} from './poi-reports.subject.js';

export type ReportOutcome = 'corrected' | 'photo_hidden' | 'publication_withdrawn' | 'not_confirmed' | 'already_corrected' | 'subject_unavailable';
export type ReportCommand = { actor: string; resource: string; key: string; operation: 'report' | 'decision' };
type Subject = { poi: string; reason: ReportReason; kind: ReportTargetKind; media: string | null };
type ReportReceipt = { report_id: string; status_href: string; created_at: string };
type ReportSummary = {
  case_id: string;
  reason: ReportReason;
  state: ReportState;
  priority: boolean;
  updated_at: string;
};
export type ReportCase = ReportSummary & {
  poi_id: string;
  case_revision_id: string;
  target_kind: ReportTargetKind;
  target_media_id: string | null;
  reviewed_report_revision_id: string;
  subject_fingerprint: string;
  closed_at: string | null;
};

const dateFormat = 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"';
const caseIsRetained = '(c.closed_at IS NULL OR c.closed_at + interval \'12 months\' > statement_timestamp())';
const matchesSubject = 'c.poi_id = $1 AND c.reason = $2 AND c.target_kind = $3 AND c.target_media_id IS NOT DISTINCT FROM $4::uuid';
const priority = '(c.reason = \'privacy_disclosure\')';
const receivedAt = `to_char(r.created_at AT TIME ZONE 'UTC', '${dateFormat}')`;
const summaryFields = `c.id AS case_id, c.reason, c.state, ${priority} AS priority,
  to_char(c.updated_at AT TIME ZONE 'UTC', '${dateFormat}') AS updated_at`;

export function caseTarget(item: ReportCase): ReportTarget {
  return item.target_kind === 'photo' ? { kind: 'photo', media_id: item.target_media_id! } : { kind: item.target_kind };
}

export async function lockReportPoi(client: PoolClient, poiId: string, mode: 'share' | 'update') {
  await client.query(`SELECT id FROM geo.pois WHERE id = $1 ${mode === 'share' ? 'FOR SHARE' : 'FOR UPDATE'}`, [poiId]);
}

export async function saveReportReceipt(client: PoolClient, command: ReportCommand, fingerprint: string, status: number, response: object) {
  await client.query(
    `INSERT INTO geo.poi_report_commands (actor_id,operation,resource_id,idempotency_key,fingerprint,status_code,response)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [command.actor, command.operation, command.resource, command.key, fingerprint, status, JSON.stringify(response)],
  );
}

export async function findReportReceipt<T>(client: PoolClient, command: ReportCommand) {
  const { rows: [row] } = await client.query<{ fingerprint: string; status_code: number; response: T | null }>(
    `SELECT k.fingerprint, k.status_code, CASE WHEN c.id IS NOT NULL AND ${caseIsRetained} THEN k.response END AS response
     FROM geo.poi_report_commands k
     LEFT JOIN geo.poi_reports r ON k.operation = 'report' AND r.id = (k.response->>'report_id')::uuid
         AND r.reporter_user_id = k.actor_id
     LEFT JOIN geo.poi_report_cases c ON c.id = CASE WHEN k.operation = 'report' THEN r.case_id ELSE k.resource_id END
     WHERE (k.actor_id,k.operation,k.resource_id,k.idempotency_key) = ($1,$2,$3,$4)`,
    [command.actor, command.operation, command.resource, command.key],
  );
  return row;
}

export async function findActiveCase(client: PoolClient, subject: Subject) {
  const { rows: [row] } = await client.query<{ case_id: string; subject_fingerprint: string }>(
    `SELECT c.id AS case_id, c.subject_fingerprint FROM geo.poi_report_cases c
     WHERE ${matchesSubject} AND c.closed_at IS NULL`,
    [subject.poi, subject.reason, subject.kind, subject.media],
  );
  return row;
}

export async function findReporterCase(client: PoolClient, caseId: string, actor: string) {
  const { rows: [row] } = await client.query<ReportReceipt & { latest_subject_fingerprint: string }>(
    `SELECT r.id AS report_id, '/poi-reports/' || r.id AS status_href, ${receivedAt} AS created_at, r.latest_subject_fingerprint
     FROM geo.poi_reports r WHERE r.case_id = $1 AND r.reporter_user_id = $2`, [caseId, actor],
  );
  return row;
}

export async function findPreviousReport(client: PoolClient, actor: string, subject: Subject) {
  const { rows: [row] } = await client.query<ReportReceipt & { subject_fingerprint: string }>(
    `SELECT r.id AS report_id, '/poi-reports/' || r.id AS status_href, ${receivedAt} AS created_at, c.subject_fingerprint
     FROM geo.poi_report_cases c JOIN geo.poi_reports r ON r.case_id = c.id
     WHERE ${matchesSubject} AND r.reporter_user_id = $5 AND c.closed_at IS NOT NULL AND ${caseIsRetained}
       AND NOT EXISTS (
         SELECT FROM geo.poi_report_cases newer
         WHERE (newer.poi_id,newer.reason,newer.target_kind) = (c.poi_id,c.reason,c.target_kind)
           AND newer.target_media_id IS NOT DISTINCT FROM c.target_media_id
           AND newer.outcome IN ('already_corrected','corrected') AND newer.subject_fingerprint <> c.subject_fingerprint
           AND (newer.closed_at,newer.id) > (c.closed_at,c.id)
       )
     ORDER BY c.closed_at DESC, c.id DESC LIMIT 1`,
    [subject.poi, subject.reason, subject.kind, subject.media, actor],
  );
  return row;
}

export async function insertReportCase(client: PoolClient, subject: Subject, fingerprint: string, revision: string) {
  const { rows: [row] } = await client.query<{ id: string }>(
    `INSERT INTO geo.poi_report_cases (poi_id,reason,target_kind,target_media_id,subject_fingerprint,reviewed_report_revision_id)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [subject.poi, subject.reason, subject.kind, subject.media, fingerprint, revision],
  );
  return row!.id;
}

export async function refreshReportCase(client: PoolClient, caseId: string) {
  await client.query(
    `UPDATE geo.poi_report_cases SET revision_id = gen_random_uuid(), updated_at = clock_timestamp()
     WHERE id = $1`, [caseId],
  );
}

async function insertReportMaterial(client: PoolClient, reportId: string, revision: string, details: string | undefined) {
  if (details) {
    await client.query(
      'INSERT INTO geo.poi_report_materials (report_id,report_revision_id,details) VALUES ($1,$2,$3)',
      [reportId, revision, details],
    );
  }
}

export async function registerReportUpdate(
  client: PoolClient, reportId: string, revision: string, signature: string, details: string | undefined,
) {
  await client.query('UPDATE geo.poi_reports SET latest_subject_fingerprint = $2 WHERE id = $1', [reportId, signature]);
  await insertReportMaterial(client, reportId, revision, details);
}

export async function insertPoiReport(client: PoolClient, caseId: string, actor: string, revision: string, signature: string, details?: string) {
  const { rows: [row] } = await client.query<ReportReceipt>(
    `INSERT INTO geo.poi_reports AS r (case_id,reporter_user_id,report_revision_id,latest_subject_fingerprint)
     VALUES ($1,$2,$3,$4) RETURNING r.id AS report_id, '/poi-reports/' || r.id AS status_href, ${receivedAt} AS created_at`,
    [caseId, actor, revision, signature],
  );
  await insertReportMaterial(client, row!.report_id, revision, details);
  return row!;
}

export async function getReportStatus(client: PoolClient, actor: string, reportId: string) {
  const { rows: [row] } = await client.query<{
    report_id: string;
    state: ReportState;
    outcome: ReportOutcome | null;
    created_at: string;
    updated_at: Date;
    closed_at: Date | null;
    poi_href: string | null;
  }>(
    `SELECT r.id AS report_id, c.state, c.outcome, ${receivedAt} AS created_at, c.updated_at, c.closed_at,
       CASE WHEN v.visibility = 'global' AND v.moderation_status = 'approved' AND v.deleted_at IS NULL
          AND v.position_revision_id = v.approved_position_revision_id AND geo.poi_author_publicly_available(p.author_user_id)
          THEN '/pois/' || c.poi_id END AS poi_href
     FROM geo.poi_reports r JOIN geo.poi_report_cases c ON c.id = r.case_id
     JOIN geo.pois p ON p.id = c.poi_id
     LEFT JOIN geo.poi_revisions v ON (v.poi_id, v.id) = (p.id, p.head_revision_id)
     WHERE r.id = $1 AND r.reporter_user_id = $2 AND ${caseIsRetained}`, [reportId, actor],
  );
  return row;
}

export async function authorDeletionWithdrewReportPlace(client: PoolClient, poiId: string) {
  const { rowCount } = await client.query(
    `SELECT 1 FROM geo.pois p
     JOIN geo.poi_author_withdrawals w ON w.author_user_id = p.author_user_id
     JOIN geo.poi_author_withdrawal_receipts r ON (r.operation_id, r.author_user_id) = (w.operation_id, w.author_user_id)
     WHERE p.id = $1 AND r.outcome = 'committed'
       AND r.expected_preview @> jsonb_build_array(jsonb_build_object('poi_id', p.id))`, [poiId],
  );
  return Boolean(rowCount);
}

export async function listReportCaseRows(
  client: PoolClient, state: ReportState | undefined, priorityFilter: boolean | undefined, cursor: (Cursor & { priority: boolean }) | undefined, limit: number,
) {
  const { rows } = await client.query<ReportSummary>(
    `SELECT ${summaryFields} FROM geo.poi_report_cases c
     WHERE ${caseIsRetained} AND ($1::text IS NULL OR c.state = $1)
       AND ($2::boolean IS NULL OR ${priority} = $2)
       AND ($3::boolean IS NULL OR (${priority},c.updated_at,c.id) < ($3,$4::timestamptz,$5::uuid))
     ORDER BY ${priority} DESC, c.updated_at DESC, c.id DESC LIMIT $6`,
    [state ?? null, priorityFilter ?? null, cursor?.priority ?? null, cursor?.at ?? null, cursor?.id ?? null, limit],
  );
  return rows;
}

export async function readReportCase(client: PoolClient, caseId: string) {
  const { rows: [row] } = await client.query<ReportCase>(
    `SELECT ${summaryFields}, c.poi_id, c.revision_id AS case_revision_id,
       c.target_kind,c.target_media_id,c.reviewed_report_revision_id,c.subject_fingerprint,
       to_char(c.closed_at AT TIME ZONE 'UTC', '${dateFormat}') AS closed_at
     FROM geo.poi_report_cases c WHERE c.id = $1 AND ${caseIsRetained}`, [caseId],
  );
  return row;
}

export async function listReportCaseMaterials(client: PoolClient, caseId: string, publicRevision: string | null, cursor: Cursor | undefined, limit: number) {
  const { rows } = await client.query<{ report_id: string; reporter_user_id: string; details: string | null; created_at: string }>(
    `SELECT r.id AS report_id, r.reporter_user_id, m.details, ${receivedAt} AS created_at
     FROM geo.poi_reports r LEFT JOIN geo.poi_report_materials m ON m.report_id = r.id AND m.report_revision_id = $2
     WHERE r.case_id = $1 AND ($3::timestamptz IS NULL OR (r.created_at,r.id) < ($3,$4::uuid))
     ORDER BY r.created_at DESC,r.id DESC LIMIT $5`, [caseId, publicRevision, cursor?.at ?? null, cursor?.id ?? null, limit],
  );
  return rows.map(({ details, ...row }) => ({ ...row, ...(details ? { details } : {}) }));
}

export async function recordReportDecision(
  client: PoolClient, item: ReportCase, actor: string, input: {
    action: ReportAction | 'confirm_correction';
    basis?: string;
    state: ReportState;
    outcome: ReportOutcome | null;
    reviewed?: { revision: string; fingerprint: string };
    feedback?: { reason: ReportReason; target: ReportTarget };
    photoNumber?: number;
  },
) {
  const { action, state, outcome, reviewed, feedback } = input;
  const { rows: [decision] } = await client.query<{ decision_id: string; decided_at: Date }>(
    `INSERT INTO geo.poi_report_decisions (case_id,actor_id,action,author_reason,target_kind,target_media_id,photo_number)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id AS decision_id, created_at AS decided_at`,
    [item.case_id, actor, action, feedback?.reason ?? null, feedback?.target.kind ?? null,
      feedback?.target.kind === 'photo' ? feedback.target.media_id : null, input.photoNumber ?? null],
  );
  if (input.basis) {
    await client.query('INSERT INTO geo.poi_report_decision_materials (decision_id,basis) VALUES ($1,$2)', [decision!.decision_id, input.basis]);
  }
  const { rows: [updated] } = await client.query<{ case_revision_id: string }>(
    `UPDATE geo.poi_report_cases
     SET state = $2,outcome = $3,updated_at = $4::timestamptz,
         closed_at = CASE WHEN $3::text IS NULL THEN NULL ELSE $4::timestamptz END,revision_id = gen_random_uuid(),
         reviewed_report_revision_id = coalesce($5,reviewed_report_revision_id),subject_fingerprint = coalesce($6,subject_fingerprint)
     WHERE id = $1 RETURNING revision_id AS case_revision_id`,
    [item.case_id, state, outcome, decision!.decided_at, reviewed?.revision ?? null, reviewed?.fingerprint ?? null],
  );
  return {
    ...decision!,
    ...updated!,
    case_id: item.case_id,
    action,
    state,
    outcome,
  };
}

export async function listPoiReportAuthorFeedback(client: PoolClient, poiId: string) {
  const { rows } = await client.query<{
    decision_id: string;
    action: 'request_correction' | 'hide_photo' | 'withdraw_publication';
    reason: ReportReason;
    target_kind: ReportTargetKind;
    target_media_id: string | null;
    photo_number: number | null;
    next_step: 'edit_and_submit' | 'review_remaining_photos' | 'submit_for_review';
    decided_at: Date;
  }>(
    `SELECT d.id AS decision_id,d.action,d.author_reason AS reason,d.target_kind,d.target_media_id,d.photo_number,
         CASE d.action WHEN 'request_correction' THEN 'edit_and_submit'
           WHEN 'hide_photo' THEN 'review_remaining_photos' ELSE 'submit_for_review' END AS next_step,
         d.created_at AS decided_at
     FROM geo.poi_report_decisions d JOIN geo.poi_report_cases c ON c.id = d.case_id
     WHERE c.poi_id = $1 AND ${caseIsRetained} AND d.author_reason IS NOT NULL AND (
       (d.action = 'request_correction' AND c.state = 'correction_requested')
       OR d.action = 'hide_photo'
       OR (d.action = 'withdraw_publication' AND NOT EXISTS (
         SELECT FROM geo.pois p JOIN geo.poi_revisions current ON (current.poi_id,current.id) = (p.id,p.head_revision_id)
         WHERE p.id = c.poi_id AND current.deleted_at IS NULL AND current.visibility = 'global'
           AND current.moderation_status = 'approved' AND current.approved_position_revision_id = current.position_revision_id
       )))
     ORDER BY d.created_at DESC,d.id DESC`, [poiId],
  );
  return rows.map(({ target_kind, target_media_id, photo_number, ...row }) => ({
    ...row,
    target: target_kind === 'photo' ? { kind: target_kind, media_id: target_media_id! } : { kind: target_kind },
    ...(photo_number === null ? {} : { photo_number }),
  }));
}

export async function listPoiReportCorrections(client: PoolClient, poiId: string) {
  const { rows } = await client.query<{
    case_id: string;
    case_revision_id: string;
    reason: ReportReason;
    correction_target_kind: ReportTargetKind;
    correction_target_media_id: string | null;
  }>(
    `SELECT c.id AS case_id,c.revision_id AS case_revision_id,c.reason,
         requested.target_kind AS correction_target_kind,requested.target_media_id AS correction_target_media_id
     FROM geo.poi_report_cases c
     JOIN LATERAL (
       SELECT d.target_kind,d.target_media_id FROM geo.poi_report_decisions d
       WHERE d.case_id = c.id AND d.action = 'request_correction'
       ORDER BY d.created_at DESC,d.id DESC LIMIT 1
     ) requested ON true
     WHERE c.poi_id = $1 AND c.state = 'correction_requested' AND c.closed_at IS NULL
     ORDER BY c.updated_at DESC,c.id DESC`, [poiId],
  );
  return rows.map(({ correction_target_kind, correction_target_media_id, ...row }) => ({
    ...row,
    target: correction_target_kind === 'photo'
      ? { kind: correction_target_kind, media_id: correction_target_media_id! }
      : { kind: correction_target_kind },
  }));
}

export async function resolvePoiReportCorrections(
  client: PoolClient, input: { poiId: string; reviewerId: string; head: PoiRow; cases: readonly { case_id: string; case_revision_id: string }[] },
) {
  if (!input.cases.length) {
    return;
  }
  const head = await getPoiDetailRow(client, input.poiId, true);
  if (!head?.report_revision_id || !isReadablePublicPoi(head) || head.poi_revision_id !== input.head.poi_revision_id) {
    throw new BffProblem('POI_REPORT_CASE_CONFLICT');
  }
  for (const expected of input.cases) {
    const item = await readReportCase(client, expected.case_id);
    if (!item || item.poi_id !== input.poiId || item.state !== 'correction_requested' || item.case_revision_id !== expected.case_revision_id) {
      throw new BffProblem('POI_REPORT_CASE_CONFLICT');
    }
    const target = caseTarget(item);
    const signature = subjectFingerprint(head, item.reason, target) ?? fingerprint([head.poi_id, item.reason, target.kind, null]);
    if (signature === item.subject_fingerprint) {
      throw new BffProblem('POI_REPORT_CASE_CONFLICT');
    }
    await recordReportDecision(client, item, input.reviewerId, {
      action: 'confirm_correction',
      state: 'resolved',
      outcome: 'corrected',
      reviewed: { revision: head.report_revision_id, fingerprint: signature },
    });
  }
}
