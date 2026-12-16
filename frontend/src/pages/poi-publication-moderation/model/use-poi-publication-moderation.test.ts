import { effectScope } from 'vue';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { PoiPublication } from '@fsd/shared/api/poi-publications';
import { usePoiPublicationModeration } from './use-poi-publication-moderation';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  decide: vi.fn(),
}));
vi.mock('@fsd/shared/api/poi-publications', () => ({ poiPublicationsApi: api }));
vi.mock('@fsd/shared/api/read-failure', () => import('../../../shared/api/read-failure'));

const row: PoiPublication = {
  poi_id: '74484116-8e90-4150-9822-ff2a742709ea',
  workflow_revision_id: 'a6f1cc19-ecc8-430a-b30b-6e7c4c48cb3f',
  state: 'pending',
  draft: {
    category_id: 'e0ba4f8e-ba42-45fa-8027-54431ec2a38e',
    name: 'Белое озеро',
    description: 'Смотровая площадка',
    position: { lon: 84.973, lat: 56.502 },
    media: [],
  },
  has_publication: false,
  reason: null,
  updated_at: '2026-12-11T09:00:00Z',
};

let scope: ReturnType<typeof effectScope>;
beforeEach(() => {
  vi.resetAllMocks();
  api.list.mockResolvedValue({ items: [row], next_cursor: null });
  api.get.mockResolvedValue(row);
  scope = effectScope();
});
afterEach(() => scope.stop());

function setup() {
  return scope.run(usePoiPublicationModeration)!;
}

describe('publication moderation', () => {
  it('uses the submitted revision and rejects a refusal without a reason', async () => {
    const app = setup();
    await app.open(row.poi_id);
    await app.decide('rejected', '  ');
    expect(api.decide).not.toHaveBeenCalled();

    api.decide.mockResolvedValueOnce({ ...row, state: 'rejected' });
    await app.decide('rejected', '  Отметь площадку у входа  ');
    expect(api.decide).toHaveBeenCalledWith(
      row.poi_id, {
        workflow_revision_id: row.workflow_revision_id,
        decision: 'rejected',
        reason: 'Отметь площадку у входа',
      }, expect.any(String), expect.any(AbortSignal),
    );
    expect(app.detail.value).toBeUndefined();
    expect(app.feedback.value?.tone).toBe('success');
  });

  it('uses the same command key and reviewed version when the response is lost', async () => {
    const app = setup();
    await app.open(row.poi_id);
    api.decide.mockRejectedValueOnce(new TypeError('Network error')).mockResolvedValueOnce({ ...row, state: 'published' });
    await app.decide('approved');
    expect(app.canRetry.value).toBe(true);
    await app.retryDecision();
    expect(api.decide.mock.calls[0]?.slice(0, 3)).toEqual(api.decide.mock.calls[1]?.slice(0, 3));
    expect(app.canRetry.value).toBe(false);
  });

  it('approves with only corrections explicitly selected from the current application', async () => {
    const first = {
      case_id: 'fa493e92-2af9-4c7f-a7cf-905d46c5b454',
      case_revision_id: '70043b41-500d-4c18-a8c0-00568f7e055a',
      reason: 'wrong_position',
      target: { kind: 'position' },
    } as const;
    const second = {
      case_id: '36543695-43a8-424d-a5af-e63b63a77f47',
      case_revision_id: '0d854be0-4b79-4ac1-987c-10b815658a37',
      reason: 'inaccurate_details',
      target: { kind: 'description' },
    } as const;
    api.get.mockResolvedValueOnce({ ...row, report_corrections: [first, second] });
    const app = setup();
    await app.open(row.poi_id);
    await app.decide('approved', '', [first.case_id, row.poi_id]);
    expect(api.decide).not.toHaveBeenCalled();

    api.decide.mockResolvedValueOnce({ ...row, state: 'published' });
    await app.decide('approved', '', [second.case_id]);
    expect(api.decide).toHaveBeenCalledWith(
      row.poi_id, {
        workflow_revision_id: row.workflow_revision_id,
        decision: 'approved',
        resolve_report_cases: [{ case_id: second.case_id, case_revision_id: second.case_revision_id }],
      }, expect.any(String), expect.any(AbortSignal),
    );
  });

  it('reloads a changed application after a conflict and never repeats the old command', async () => {
    const app = setup();
    await app.open(row.poi_id);
    const current = { ...row, workflow_revision_id: '70043b41-500d-4c18-a8c0-00568f7e055a' };
    api.get.mockResolvedValueOnce(current);
    api.decide.mockRejectedValueOnce({ status: 409 });
    await app.decide('approved');
    expect(app.detail.value?.workflow_revision_id).toBe(current.workflow_revision_id);
    expect(app.feedback.value?.tone).toBe('warning');
    expect(app.canRetry.value).toBe(false);
  });

  it('clears protected details and the queue after the moderator loses access', async () => {
    const app = setup();
    await app.loadQueue();
    await app.open(row.poi_id);
    api.decide.mockRejectedValueOnce({ status: 404 });
    api.list.mockRejectedValueOnce({ status: 404 });
    await app.decide('approved');
    expect(app.items.value).toEqual([]);
    expect(app.detail.value).toBeUndefined();
    expect(app.accessDenied.value).toBe(true);
  });

  it('ignores a late response from a previously selected application', async () => {
    const app = setup();
    const previous = Promise.withResolvers<PoiPublication>();
    const current = { ...row, poi_id: 'fa493e92-2af9-4c7f-a7cf-905d46c5b454' };
    api.get.mockReturnValueOnce(previous.promise).mockResolvedValueOnce(current);

    const stale = app.open(row.poi_id);
    await app.open(current.poi_id);
    previous.resolve(row);
    await stale;

    expect(app.detail.value?.poi_id).toBe(current.poi_id);
    expect(api.get.mock.calls[0]?.[2].aborted).toBe(true);
  });
});
