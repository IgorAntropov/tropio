import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import { effectScope } from 'vue';
import type { CaseDetail } from './poi-report-moderation';
import { usePoiReportModeration } from './use-poi-report-moderation';

const api = vi.hoisted(() => ({ list: vi.fn(), detail: vi.fn(), decide: vi.fn() }));
vi.mock('./poi-report-case-api', () => ({
  caseApi: api,
  statusOf: (error: { status?: number }) => error.status,
}));
vi.mock('@fsd/shared/api/session-store', () => ({ browserSession: undefined }));

const listEntry = {
  case_id: 'pinned-case',
  reason: 'privacy_disclosure',
  state: 'under_review',
  priority: true,
  updated_at: '2026-12-16T10:00:00Z',
} as const;
const initial: CaseDetail = {
  ...listEntry,
  case_revision_id: 'case-revision',
  closed_at: null,
  report_revision_id: 'public-revision',
  available_actions: ['hide_photo'],
  materials: {
    target: { kind: 'photo', media_id: 'reported-photo' },
    reviewed_report_revision_id: 'filed-revision',
    reports: [],
    next_reports_cursor: null,
    photos: [],
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  api.list.mockResolvedValue({ items: [listEntry], next_cursor: null });
  api.detail.mockResolvedValue(initial);
});

it('clears the queue and case when Geo no longer authorizes the reviewer', async () => {
  const scope = effectScope();
  const view = scope.run(usePoiReportModeration)!;
  try {
    await view.loadQueue();
    await view.openCase(listEntry.case_id);
    expect(view.detail.value?.materials).toBeTruthy();
    api.list.mockRejectedValueOnce({ status: 404 });
    await view.revalidateAccess();
    expect(view.accessDenied.value).toBe(true);
    expect(view.items.value).toEqual([]);
    expect(view.detail.value).toBeUndefined();
    expect(view.selectedCase.value).toBeUndefined();
  }
  finally {
    scope.stop();
  }
});

it('refreshes the case after a conflict and leaves the next decision to the reviewer', async () => {
  const scope = effectScope();
  const view = scope.run(usePoiReportModeration)!;
  try {
    await view.openCase(listEntry.case_id);
    api.decide.mockRejectedValueOnce({ status: 409 });
    api.detail.mockResolvedValueOnce({ ...initial, case_revision_id: 'updated-revision' });
    await view.decide({
      action: 'hide_photo',
      case_revision_id: initial.case_revision_id,
      report_revision_id: initial.report_revision_id!,
      basis: 'Обоснование',
      author_reason: 'privacy_disclosure',
      media_id: 'reported-photo',
    });
    expect(view.notice.value?.text).toMatch('Дело изменилось');
    expect(view.detail.value?.case_revision_id).toBe('updated-revision');
    expect(view.pendingCommand.value).toBeUndefined();
    expect(api.decide).toHaveBeenCalledTimes(1);
  }
  finally {
    scope.stop();
  }
});

it('discards loaded materials and aborts a pending decision synchronously on pagehide', async () => {
  const scope = effectScope();
  const view = scope.run(usePoiReportModeration)!;
  try {
    await view.loadQueue();
    await view.openCase(listEntry.case_id);
    api.decide.mockImplementationOnce((_id, _body, _key, signal: AbortSignal) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
    const decision = view.decide({
      action: 'hide_photo',
      case_revision_id: initial.case_revision_id,
      report_revision_id: initial.report_revision_id!,
      basis: 'Обоснование',
      author_reason: 'privacy_disclosure',
      media_id: 'reported-photo',
    });
    view.suspend();
    expect(view.items.value).toEqual([]);
    expect(view.detail.value).toBeUndefined();
    expect(view.pendingCommand.value).toBeUndefined();
    expect(view.submitting.value).toBe(false);
    await decision;
    expect(api.decide).toHaveBeenCalledTimes(1);
    expect(api.detail).toHaveBeenCalledTimes(1);
  }
  finally {
    scope.stop();
  }
});
