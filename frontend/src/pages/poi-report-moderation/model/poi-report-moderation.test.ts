import {
  expect,
  it,
} from 'vitest';
import {
  type CaseDetail,
  createDecision,
} from './poi-report-moderation';

const review: CaseDetail = {
  case_id: 'pinned-case',
  case_revision_id: 'case-revision',
  reason: 'privacy_disclosure',
  state: 'under_review',
  priority: true,
  updated_at: '2026-12-16T10:00:00Z',
  closed_at: null,
  report_revision_id: 'public-revision',
  available_actions: ['hide_photo', 'request_correction', 'withdraw_publication'],
  materials: {
    target: { kind: 'photo', media_id: 'reported-photo' },
    reviewed_report_revision_id: 'filed-revision',
    reports: [],
    next_reports_cursor: null,
    photos: [],
  },
};

it('uses the exact review revisions and reported photo for a hide decision', () => {
  expect(createDecision(review, 'hide_photo', ' Фото раскрывает личные сведения ', 'privacy_disclosure')).toEqual({
    action: 'hide_photo',
    case_revision_id: 'case-revision',
    report_revision_id: 'public-revision',
    basis: 'Фото раскрывает личные сведения',
    author_reason: 'privacy_disclosure',
    media_id: 'reported-photo',
  });
  expect(createDecision({ ...review, materials: null }, 'hide_photo', 'Есть нарушение', 'privacy_disclosure')).toBeUndefined();
});

it('requests a correction to the description when the report concerns a closed place', () => {
  expect(createDecision({
    ...review,
    reason: 'closed_or_missing',
    materials: { ...review.materials!, target: { kind: 'place' } },
  }, 'request_correction', 'Нужно уточнить период доступности', 'closed_or_missing')).toMatchObject({
    correction_target: { kind: 'description' },
    author_reason: 'closed_or_missing',
  });
});

it('allows closure of an unavailable subject with no public revision and rejects unavailable actions', () => {
  const unavailable: CaseDetail = {
    ...review,
    report_revision_id: null,
    available_actions: ['close_without_action'],
  };
  expect(createDecision(unavailable, 'close_without_action', 'Материал уже недоступен', 'privacy_disclosure')).toEqual({
    action: 'close_without_action',
    basis: 'Материал уже недоступен',
    case_revision_id: 'case-revision',
    report_revision_id: null,
  });
  expect(createDecision(unavailable, 'withdraw_publication', 'Недоступное действие', 'privacy_disclosure')).toBeUndefined();
  expect(createDecision(unavailable, 'close_without_action', '  ', 'privacy_disclosure')).toBeUndefined();
});
