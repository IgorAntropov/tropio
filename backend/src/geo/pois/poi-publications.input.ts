import { BffProblem } from '../../http/bff-problem.js';
import { uuid } from '../../identity/identity-input.js';
import {
  poiCreateInput,
  poiDuplicateConfirmation,
  poiModerationInput,
} from './poi-input.js';

export type PublicationScope = 'mine' | 'moderation';

function object(value: unknown, fields: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !fields.includes(key))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value as Record<string, unknown>;
}

export function publicationId(value: unknown) {
  return uuid(value).toLowerCase();
}

function page(input: Record<string, unknown>, cursorLength = 256) {
  const { limit = '30', cursor } = input;
  if (typeof limit !== 'string' || !/^(?:[1-9][0-9]?|100)$/u.test(limit)
    || (cursor !== undefined && (typeof cursor !== 'string' || !/^[\w-]+$/u.test(cursor) || cursor.length > cursorLength))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { limit: Number(limit), cursor };
}

export function publicationListInput(value: unknown) {
  const input = object(value, ['scope', 'limit', 'cursor']);
  if (input.scope !== 'mine' && input.scope !== 'moderation') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { scope: input.scope as PublicationScope, ...page(input) };
}

export function publicAuthorPublicationListInput(value: unknown) {
  return page(object(value, ['limit', 'cursor']), 2048);
}

export function publicationReadInput(value: unknown): PublicationScope {
  const { scope } = object(value, ['scope']);
  if (scope === undefined || scope === 'mine') {
    return 'mine';
  }
  if (scope === 'moderation') {
    return scope;
  }
  throw new BffProblem('INVALID_REQUEST');
}

export function publicationDraftInput(value: unknown) {
  const input = object(value, ['workflow_revision_id', 'category_id', 'name', 'description', 'position', 'media_ids']);
  if (!Object.hasOwn(input, 'description')) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const item = poiCreateInput({
    category_id: input.category_id,
    name: input.name,
    description: input.description,
    position: input.position,
    visibility: 'private',
  });
  let media: string[] | undefined;
  if (Object.hasOwn(input, 'media_ids')) {
    if (!Array.isArray(input.media_ids) || input.media_ids.length > 20) {
      throw new BffProblem('INVALID_REQUEST');
    }
    media = input.media_ids.map(publicationId);
    if (new Set(media).size !== media.length) {
      throw new BffProblem('INVALID_REQUEST');
    }
  }
  return {
    workflow_revision_id: input.workflow_revision_id === null ? null : publicationId(input.workflow_revision_id),
    category_id: item.category_id,
    name: item.name,
    description: item.description ?? null,
    position: item.position,
    media_ids: media,
  };
}

export function publicationRevisionInput(value: unknown) {
  const input = object(value, ['workflow_revision_id']);
  return { workflow_revision_id: publicationId(input.workflow_revision_id) };
}

export function publicationSubmitInput(value: unknown) {
  const input = object(value, ['workflow_revision_id', 'duplicate_confirmation']);
  return {
    workflow_revision_id: publicationId(input.workflow_revision_id),
    duplicate_confirmation: Object.hasOwn(input, 'duplicate_confirmation') ? poiDuplicateConfirmation(input.duplicate_confirmation) : undefined,
  };
}

export function publicationDecisionInput(value: unknown) {
  const input = object(value, ['workflow_revision_id', 'decision', 'reason', 'resolve_report_cases']);
  const decision = poiModerationInput({
    poi_revision_id: input.workflow_revision_id,
    decision: input.decision,
    ...(Object.hasOwn(input, 'reason') ? { reason: input.reason } : {}),
  });
  if (decision.decision === 'rejected' && !decision.reason) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const cases = input.resolve_report_cases;
  if (cases === undefined) {
    return { workflow_revision_id: decision.poi_revision_id, decision: decision.decision, reason: decision.reason };
  }
  if (decision.decision !== 'approved' || !Array.isArray(cases) || cases.length < 1 || cases.length > 20) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const resolveReportCases = cases.map((value) => {
    const item = object(value, ['case_id', 'case_revision_id']);
    return { case_id: publicationId(item.case_id), case_revision_id: publicationId(item.case_revision_id) };
  });
  if (new Set(resolveReportCases.map(item => item.case_id)).size !== resolveReportCases.length) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    workflow_revision_id: decision.poi_revision_id,
    decision: decision.decision,
    reason: decision.reason,
    resolve_report_cases: resolveReportCases,
  };
}
