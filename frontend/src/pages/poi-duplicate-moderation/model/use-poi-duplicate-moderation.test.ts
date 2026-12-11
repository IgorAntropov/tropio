import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import { effectScope } from 'vue';
import type { PoiDuplicateCaseDetail } from '@fsd/shared/api/poi-duplicates';
import { usePoiDuplicateModeration } from './use-poi-duplicate-moderation';

const api = vi.hoisted(() => ({
  listCases: vi.fn(),
  getCase: vi.fn(),
  decideCase: vi.fn(),
}));

vi.mock('@fsd/shared/api/poi-duplicates', () => ({ poiDuplicatesApi: api }));

const first = '6bf20cb9-5bac-4b56-a2af-10909d3ad3cf';
const second = 'a4d47e85-79ad-42c6-8405-ea647364d631';
const revision = '0318b9bc-86cd-47d7-bbfc-faa282240b7e';
const caseId = 'c533240b-8a4c-4594-83d6-c63fe431a2fe';
const reason = 'Обе метки обозначают один родник';
const pending: PoiDuplicateCaseDetail = {
  case_id: caseId,
  case_revision_id: revision,
  state: 'pending',
  pois: [first, second].map((id, index) => ({
    poi_id: id,
    poi_revision_id: revision,
    category_id: revision,
    name: ['Родник', 'Источник'][index]!,
    position: { lat: 56.489 + index / 1000, lon: 84.952 },
  })),
  current_decision: null,
  reports: [{ report_id: revision, reason, created_at: '2026-12-11T00:00:00Z' }],
  next_reports_cursor: 'older',
};
const redacted: PoiDuplicateCaseDetail = {
  case_id: caseId,
  case_revision_id: revision,
  state: 'pending',
  pois: pending.pois.slice(0, 1),
  current_decision: null,
};

function setup() {
  const scope = effectScope();
  return { model: scope.run(usePoiDuplicateModeration)!, stop: () => scope.stop() };
}

beforeEach(() => {
  vi.resetAllMocks();
  api.listCases.mockResolvedValue({
    items: [{ case_id: caseId, state: 'pending', updated_at: '2026-12-11T00:00:00Z' }],
    next_cursor: null,
  });
  api.getCase.mockResolvedValue(pending);
});

it('reloads a conflicted case, removing reviewed cards and the old decision inputs', async () => {
  const { model, stop } = setup();
  await model.openCase(caseId);
  api.decideCase.mockRejectedValueOnce({ status: 409, code: 'POI_DUPLICATE_CASE_CONFLICT' });
  api.getCase.mockResolvedValueOnce(redacted);

  await model.submitDecision('confirm', reason, first);

  expect(api.decideCase).toHaveBeenCalledWith(caseId, {
    action: 'confirm',
    case_revision_id: revision,
    reason,
    primary_poi_id: first,
    poi_revisions: [{ poi_id: first, poi_revision_id: revision }, { poi_id: second, poi_revision_id: revision }],
  }, expect.any(String));
  expect(model.detail.value).toEqual(redacted);
  expect(model.feedback.value?.tone).toBe('warning');
  await model.submitDecision('confirm', reason, first);
  expect(api.decideCase).toHaveBeenCalledTimes(1);
  stop();
});

it('retries an uncertain decision with the same body and idempotency key', async () => {
  const { model, stop } = setup();
  await model.openCase(caseId);
  api.decideCase.mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce({ action: 'reject', decision_id: revision });

  await model.submitDecision('reject', reason);
  expect(model.detail.value).toBeNull();
  expect(model.canRetryDecision.value).toBe(true);
  await model.retryDecision();

  expect(api.decideCase).toHaveBeenCalledTimes(2);
  expect(api.decideCase.mock.calls[0]).toEqual(api.decideCase.mock.calls[1]);
  expect(model.canRetryDecision.value).toBe(false);
  expect(model.feedback.value?.tone).toBe('success');
  stop();
});

it('clears loaded queue and detail when the moderator loses access', async () => {
  const { model, stop } = setup();
  await model.loadQueue();
  await model.openCase(caseId);
  api.decideCase.mockRejectedValueOnce({ status: 404 });

  await model.submitDecision('reject', reason);

  expect(model.items.value).toEqual([]);
  expect(model.detail.value).toBeNull();
  expect(model.accessDenied.value).toBe(true);
  stop();
});

it('drops earlier report material when pagination observes a newly private card', async () => {
  const { model, stop } = setup();
  await model.openCase(caseId);
  api.getCase.mockResolvedValueOnce(redacted);

  await model.loadMoreReports();

  expect(api.getCase).toHaveBeenLastCalledWith(caseId, { reports_cursor: 'older' }, expect.any(AbortSignal));
  expect(model.detail.value).toEqual(redacted);
  stop();
});

it('rejects a pending case with a newly unavailable card using only the allowed fields', async () => {
  const { model, stop } = setup();
  api.getCase.mockResolvedValueOnce(redacted);
  await model.openCase(caseId);
  api.decideCase.mockResolvedValueOnce({ action: 'reject', decision_id: revision });

  await model.submitDecision('reject', ` ${reason} `);

  expect(api.decideCase).toHaveBeenCalledWith(caseId, {
    action: 'reject',
    case_revision_id: revision,
    reason,
  }, expect.any(String));
  stop();
});

it('reconfirms the existing primary and allows withdrawal when direction is no longer visible', async () => {
  const { model, stop } = setup();
  const decision = { decision_id: revision, duplicate_poi_id: second, primary_poi_id: first };
  const reviewed: PoiDuplicateCaseDetail = { ...pending, state: 'needs_review', current_decision: decision };
  api.getCase.mockResolvedValueOnce(reviewed).mockResolvedValueOnce({
    ...redacted,
    state: 'needs_review',
    current_decision: { decision_id: revision },
  });
  api.decideCase.mockResolvedValue({ action: 'reconfirm', decision_id: revision });

  await model.openCase(caseId);
  await model.submitDecision('reconfirm', reason, second);
  await model.submitDecision('withdraw', reason);

  expect(api.decideCase.mock.calls).toEqual([
    [caseId, {
      action: 'reconfirm',
      case_revision_id: revision,
      reason,
      primary_poi_id: first,
      poi_revisions: [{ poi_id: first, poi_revision_id: revision }, { poi_id: second, poi_revision_id: revision }],
    }, expect.any(String)],
    [caseId, {
      action: 'withdraw',
      case_revision_id: revision,
      reason,
      decision_id: revision,
    }, expect.any(String)],
  ]);
  stop();
});

it('ignores a case response after a concurrent access check has removed the queue', async () => {
  const { model, stop } = setup();
  const response = Promise.withResolvers<PoiDuplicateCaseDetail>();
  api.getCase.mockReturnValueOnce(response.promise);
  api.listCases.mockRejectedValueOnce({ status: 404 });

  const opening = model.openCase(caseId);
  await model.loadQueue();
  response.resolve(pending);
  await opening;

  expect(model.accessDenied.value).toBe(true);
  expect(model.detail.value).toBeNull();
  stop();
});
