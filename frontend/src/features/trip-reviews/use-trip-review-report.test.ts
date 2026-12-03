import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  shallowRef,
} from 'vue';
import { useTripReviewReport } from './use-trip-review-report';

const api = vi.hoisted(() => ({
  session: undefined as ReturnType<typeof sessionStore> | undefined,
  report: vi.fn(),
  reportReply: vi.fn(),
}));

vi.mock('@fsd/shared/api', async () => ({
  ...(await import('../../shared/api/read-failure')),
  get browserSession() {
    return api.session;
  },
  reportTripReview: api.report,
  reportTripReviewReply: api.reportReply,
}));

function sessionStore(id: string) {
  const profile = shallowRef({ id, csrf_token: 'csrf' });
  let revision = 0;
  return {
    profile,
    revision: () => revision,
    replace(nextId: string) {
      revision++;
      profile.value = { id: nextId, csrf_token: 'csrf' };
    },
  };
}

function target(viewerId: string | null = 'traveler', textHidden = false, authorId = 'author') {
  return {
    tripId: 'trip',
    viewerId,
    review: {
      id: 'review',
      author: { id: authorId, display_name: authorId },
      stars: 4,
      text: textHidden ? '' : 'Отзыв',
      text_hidden: textHidden,
      created_at: '2026-12-01T10:00:00Z',
      updated_at: '2026-12-01T10:00:00Z',
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  api.session = sessionStore('traveler');
});

it('rejects a guest, a stale viewer, the author and hidden or textless reviews', async () => {
  const current = shallowRef(target());
  const scope = effectScope();
  try {
    const report = scope.run(() => useTripReviewReport(() => current.value))!;
    for (const blocked of [
      target(null),
      target('different'),
      target('traveler', false, 'traveler'),
      target('traveler', true),
      { ...target(), review: { ...target().review, text: '' } },
    ]) {
      current.value = blocked;
      expect(report.available.value).toBe(false);
      expect(await report.submit('Есть нарушение')).toBe(false);
    }
    expect(api.report).not.toHaveBeenCalled();
  }
  finally {
    scope.stop();
  }
});

it('keeps the form open after a failure and submits a valid reason only once successfully', async () => {
  api.report.mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce(undefined);
  const scope = effectScope();
  try {
    const report = scope.run(() => useTripReviewReport(() => target()))!;
    expect(await report.submit('   ')).toBe(false);
    expect(await report.submit('🗺'.repeat(501))).toBe(false);
    expect(await report.submit('  Есть нарушение  ')).toBe(false);
    expect(report.issue.value).toBe('send');
    expect(await report.submit('  Есть нарушение  ')).toBe(true);
    expect(report.reported.value).toBe(true);
    expect(await report.submit('Другая причина')).toBe(false);
    expect(api.report).toHaveBeenCalledTimes(2);
    expect(api.report).toHaveBeenLastCalledWith('trip', 'review', { reason: 'Есть нарушение' }, 'csrf', expect.any(AbortSignal));
  }
  finally {
    scope.stop();
  }
});

it('reports a visible reply by its own ID even after the original review text was hidden', async () => {
  api.reportReply.mockResolvedValueOnce(undefined);
  const scope = effectScope();
  const source = target('traveler', true);
  const reply = {
    id: 'reply',
    author: { id: 'writer', display_name: 'Павел' },
    role: 'organizer' as const,
    text: 'Реплика',
    created_at: '2026-12-03T10:00:00Z',
  };
  try {
    const report = scope.run(() => useTripReviewReport(() => ({ ...source, reply })))!;
    expect(await report.submit('  Причина  ')).toBe(true);
    expect(api.reportReply).toHaveBeenCalledWith('trip', 'review', 'reply', { reason: 'Причина' }, 'csrf', expect.any(AbortSignal));
    expect(api.report).not.toHaveBeenCalled();
  }
  finally {
    scope.stop();
  }
});

it('aborts on account change and ignores the earlier request response', async () => {
  const response = Promise.withResolvers<undefined>();
  api.report.mockReturnValueOnce(response.promise);
  const scope = effectScope();
  try {
    const report = scope.run(() => useTripReviewReport(() => target()))!;
    const submitting = report.submit('Есть нарушение');
    const signal = api.report.mock.lastCall?.[4] as AbortSignal;
    expect(report.pending.value).toBe(true);
    api.session!.replace('next-traveler');
    expect(signal.aborted).toBe(true);
    response.resolve(undefined);
    expect(await submitting).toBe(false);
    expect(report.pending.value).toBe(false);
    expect(report.reported.value).toBe(false);
    expect(report.issue.value).toBeUndefined();
  }
  finally {
    scope.stop();
  }
});
