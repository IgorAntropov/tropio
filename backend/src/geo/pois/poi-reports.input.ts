import { BffProblem } from '../../http/bff-problem.js';
import { uuid } from '../../identity/identity-input.js';

const subjects = {
  inaccurate_details: ['name', 'category', 'description'],
  wrong_position: ['position'],
  closed_or_missing: ['place'],
  content_violation: ['name', 'description', 'photo'],
  privacy_disclosure: ['name', 'description', 'position', 'photo'],
  other: ['name', 'category', 'description', 'position', 'photo', 'place'],
} as const;

export type ReportReason = keyof typeof subjects;
export type ReportTargetKind = typeof subjects.other[number];
export type ReportTarget = { kind: Exclude<ReportTargetKind, 'photo'> } | { kind: 'photo'; media_id: string };

export const reportStates = ['under_review', 'correction_requested', 'resolved', 'rejected', 'closed_without_action'] as const;
export type ReportState = typeof reportStates[number];

function fields(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value as Record<string, unknown>;
}

function reportText(value: unknown): string {
  if (typeof value !== 'string' || value.includes('\0') || /[\uD800-\uDFFF]/u.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const normalized = value.trim();
  if (!normalized || [...value].length > 1000) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return normalized;
}

export function reportId(value: unknown): string {
  return uuid(value).toLowerCase();
}

function reportTarget(value: unknown, allowed: readonly string[]): ReportTarget {
  const target = fields(value, ['kind', 'media_id']);
  const kind = subjects.other.find(item => item === target.kind && allowed.includes(item));
  if (!kind || (kind !== 'photo' && Object.hasOwn(target, 'media_id'))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return kind === 'photo' ? { kind, media_id: reportId(target.media_id) } : { kind };
}

export function createPoiReportInput(value: unknown) {
  const input = fields(value, ['report_revision_id', 'reason', 'target', 'details']);
  const reason = Object.keys(subjects).find(key => key === input.reason) as ReportReason | undefined;
  if (!reason) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const details = input.details !== undefined || reason === 'other' || reason === 'closed_or_missing'
    ? reportText(input.details)
    : undefined;
  return {
    report_revision_id: reportId(input.report_revision_id),
    reason,
    target: reportTarget(input.target, subjects[reason]),
    details,
  };
}

const actions = ['reject', 'close_without_action', 'hide_photo', 'withdraw_publication', 'request_correction'] as const;
export type ReportAction = typeof actions[number];

export function decidePoiReportInput(value: unknown) {
  const common = ['action', 'case_revision_id', 'report_revision_id', 'basis'];
  const input = fields(value, [...common, 'author_reason', 'correction_target', 'media_id']);
  const action = actions.find(item => item === input.action);
  if (!action) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const result = {
    case_revision_id: reportId(input.case_revision_id),
    report_revision_id: action === 'close_without_action' && input.report_revision_id === null ? null : reportId(input.report_revision_id),
    basis: reportText(input.basis),
  };
  if (action === 'reject' || action === 'close_without_action') {
    fields(input, common);
    return { ...result, action };
  }
  const author_reason = Object.keys(subjects).find(reason => reason === input.author_reason) as ReportReason | undefined;
  if (!author_reason) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const measure = [...common, 'author_reason'];
  if (action === 'hide_photo') {
    fields(input, [...measure, 'media_id']);
    return {
      ...result,
      action,
      author_reason,
      media_id: reportId(input.media_id),
    };
  }
  if (action === 'request_correction') {
    fields(input, [...measure, 'correction_target']);
    return {
      ...result,
      action,
      author_reason,
      correction_target: reportTarget(input.correction_target, subjects.other),
    };
  }
  fields(input, measure);
  return { ...result, action, author_reason };
}

export function viewPoiReportPhotoInput(value: unknown) {
  const common = ['case_revision_id', 'variant'];
  const input = fields(value, [...common, 'basis']);
  const case_revision_id = reportId(input.case_revision_id);
  if (input.variant === 'redacted') {
    fields(input, common);
    return { case_revision_id, variant: input.variant, basis: undefined };
  }
  if (input.variant !== 'original') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { case_revision_id, variant: input.variant, basis: input.basis === undefined ? undefined : reportText(input.basis) };
}

function reportPage(cursor: unknown, limit: unknown) {
  if ((cursor !== undefined && (typeof cursor !== 'string' || !/^[\w-]{1,1024}$/u.test(cursor)))
    || (limit !== undefined && (typeof limit !== 'string' || !/^(?:[1-9][0-9]?|100)$/u.test(limit)))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { cursor, limit: limit === undefined ? 30 : Number(limit) };
}

export function listPoiReportInput(value: unknown) {
  const input = fields(value, ['state', 'priority', 'cursor', 'limit']);
  const state = reportStates.find(item => item === input.state);
  if ((input.state !== undefined && !state)
    || (input.priority !== undefined && input.priority !== 'true' && input.priority !== 'false')) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { ...reportPage(input.cursor, input.limit), state, priority: input.priority === undefined ? undefined : input.priority === 'true' };
}

export function getPoiReportCaseInput(value: unknown) {
  const input = fields(value, ['reports_cursor', 'reports_limit']);
  return reportPage(input.reports_cursor, input.reports_limit);
}
