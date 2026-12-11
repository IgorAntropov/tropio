import { BffProblem } from '../../http/bff-problem.js';
import { uuid } from '../../identity/identity-input.js';

export const duplicateCaseStates = ['pending', 'rejected', 'confirmed', 'needs_review', 'withdrawn'] as const;
export type DuplicateCaseState = typeof duplicateCaseStates[number];
export type StoredDuplicateCaseState = Exclude<DuplicateCaseState, 'needs_review'>;
export type PoiPair = readonly [string, string];

type ComparedPoi = { poi_id: string; poi_revision_id: string };
type ComparedPair = readonly [ComparedPoi, ComparedPoi];
type DecisionInput = { reason: string; case_revision_id: string };
export type DuplicateDecisionInput = DecisionInput & (
  | { action: 'confirm' | 'reconfirm'; primary_poi_id: string; poi_revisions: ComparedPair }
  | { action: 'reject'; poi_revisions?: ComparedPair }
  | { action: 'withdraw'; decision_id: string }
);

export type DuplicateReportInput = { poi_ids: PoiPair; reason: string };
export type Cursor = { at: string; id: string };

function fields(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value as Record<string, unknown>;
}

function reasonInput(value: unknown): string {
  if (typeof value !== 'string' || value.includes('\0') || /[\uD800-\uDFFF]/u.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const reason = value.trim();
  if (!reason || [...reason].length > 1000) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return reason;
}

export function duplicateResourceId(value: unknown): string {
  return uuid(value).toLowerCase();
}

function pairInput<T>(value: unknown, parse: (entry: unknown) => T, identity: (entry: T) => string): readonly [T, T] {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const first = parse(value[0]);
  const second = parse(value[1]);
  if (identity(first) === identity(second)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return identity(first) < identity(second) ? [first, second] : [second, first];
}

export function duplicateReportInput(value: unknown): DuplicateReportInput {
  const input = fields(value, ['poi_ids', 'reason']);
  return { poi_ids: pairInput(input.poi_ids, duplicateResourceId, id => id), reason: reasonInput(input.reason) };
}

function comparedPair(value: unknown): ComparedPair {
  return pairInput(value, (entry) => {
    const item = fields(entry, ['poi_id', 'poi_revision_id']);
    return { poi_id: duplicateResourceId(item.poi_id), poi_revision_id: duplicateResourceId(item.poi_revision_id) };
  }, item => item.poi_id);
}

export function duplicateDecisionInput(value: unknown): DuplicateDecisionInput {
  const common = ['action', 'case_revision_id', 'reason'];
  const input = fields(value, [...common, 'poi_revisions', 'primary_poi_id', 'decision_id']);
  const action = input.action;
  const draft = { case_revision_id: duplicateResourceId(input.case_revision_id), reason: reasonInput(input.reason) };
  if (action === 'withdraw') {
    fields(input, [...common, 'decision_id']);
    return { ...draft, action, decision_id: duplicateResourceId(input.decision_id) };
  }
  if (action === 'confirm' || action === 'reconfirm') {
    fields(input, [...common, 'poi_revisions', 'primary_poi_id']);
    const poi_revisions = comparedPair(input.poi_revisions);
    const primary_poi_id = duplicateResourceId(input.primary_poi_id);
    if (!poi_revisions.some(item => item.poi_id === primary_poi_id)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return {
      ...draft,
      action,
      poi_revisions,
      primary_poi_id,
    };
  }
  if (action !== 'reject') {
    throw new BffProblem('INVALID_REQUEST');
  }
  fields(input, [...common, 'poi_revisions']);
  return { ...draft, action, ...(Object.hasOwn(input, 'poi_revisions') ? { poi_revisions: comparedPair(input.poi_revisions) } : {}) };
}

function limitInput(value: unknown): number {
  if (value === undefined) {
    return 30;
  }
  if (typeof value !== 'string' || !/^(?:[1-9][0-9]?|100)$/u.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return Number(value);
}

function cursorInput(value: unknown): string | undefined {
  if (value !== undefined && (typeof value !== 'string' || !/^[\w-]{1,300}$/u.test(value))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value;
}

export function duplicateCaseListInput(value: unknown) {
  const input = fields(value, ['state', 'cursor', 'limit']);
  const state = duplicateCaseStates.find(state => state === input.state);
  if (input.state !== undefined && state === undefined) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { state, cursor: cursorInput(input.cursor), limit: limitInput(input.limit) };
}

export function duplicateCaseDetailInput(value: unknown) {
  const input = fields(value, ['reports_cursor', 'reports_limit']);
  return { cursor: cursorInput(input.reports_cursor), limit: limitInput(input.reports_limit) };
}

export function encodeDuplicateCursor(scope: string, value: Cursor): string {
  return Buffer.from(`${scope}|${value.at}|${value.id}`).toString('base64url');
}

export function decodeDuplicateCursor(scope: string, value: string | undefined): Cursor | undefined {
  if (!value) {
    return undefined;
  }
  const [signature, at, id] = Buffer.from(value, 'base64url').toString('utf8').split('|');
  const normalizedId = duplicateResourceId(id);
  if (signature !== scope || !at || !/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u.test(at)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const date = new Date(at);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 23) !== at.slice(0, 23)
    || encodeDuplicateCursor(scope, { at, id: normalizedId }) !== value) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { at, id: normalizedId };
}
