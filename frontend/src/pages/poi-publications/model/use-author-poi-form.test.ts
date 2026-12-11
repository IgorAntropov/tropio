import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  ref,
} from 'vue';
import type { PoiPublication } from '@fsd/shared/api/poi-publications';
import { useAuthorPoiForm } from './use-author-poi-form';

const mocks = vi.hoisted(() => ({
  me: vi.fn(),
  create: vi.fn(),
  checkCreate: vi.fn(),
  readPublic: vi.fn(),
  get: vi.fn(),
  save: vi.fn(),
  check: vi.fn(),
  submit: vi.fn(),
}));

vi.mock('@fsd/shared/api', () => ({
  editorApi: {
    createPoi: mocks.create,
    checkPoiDuplicates: mocks.checkCreate,
    getPoi: mocks.readPublic,
  },
  identityApi: { me: mocks.me },
  readFailureStatus: (error?: { status?: number }) => error?.status ?? 503,
}));
vi.mock('@fsd/shared/api/poi-publications', () => ({
  poiPublicationsApi: {
    get: mocks.get,
    save: mocks.save,
    checkDuplicates: mocks.check,
    submit: mocks.submit,
  },
}));

const poiId = 'c95ec39a-48b4-4751-acf5-d27f479e3586';
const revision = '916d06b7-dc35-4ae3-861c-7f6d2242d837';
const categoryId = 'c91d4f4e-6ca4-4541-906c-5f086b73f73a';
const place = { lat: 56.46331, lon: 84.97585 };
const review = { items: [], review_token: 'a'.repeat(64) };

const item: PoiPublication = {
  poi_id: poiId,
  workflow_revision_id: revision,
  has_publication: false,
  state: 'draft',
  reason: null,
  updated_at: '2026-12-11T00:00:00Z',
  draft: {
    name: 'Вид на реку',
    description: null,
    category_id: categoryId,
    position: place,
    media: [],
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.me.mockResolvedValue({ csrf_token: 'session' });
  mocks.checkCreate.mockResolvedValue(review);
  mocks.check.mockResolvedValue(review);
});

it('retries creation with the same review and request key if the response is lost', async () => {
  mocks.create.mockRejectedValueOnce(new TypeError('Network interrupted')).mockResolvedValue({ poi_id: poiId });
  mocks.get.mockResolvedValue(item);
  const scope = effectScope();
  try {
    const form = scope.run(() => useAuthorPoiForm(undefined, ref(place), vi.fn()))!;
    form.name.value = item.draft.name;
    form.categoryId.value = categoryId;
    await form.save();
    await form.save();
    expect(mocks.checkCreate).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.create.mock.calls[0]?.[0]).toEqual(mocks.create.mock.calls[1]?.[0]);
    expect(mocks.create.mock.calls[0]?.[1].key).toBe(mocks.create.mock.calls[1]?.[1].key);
    expect(form.record.value?.poi_id).toBe(poiId);
  }
  finally {
    scope.stop();
  }
});

it('warns about the current public position before explicitly submitting a saved move', async () => {
  const previous = { ...item, has_publication: true, state: 'published' as const };
  const moved = { ...place, lon: 84.98 };
  const edit = { ...item, has_publication: true, draft: { ...item.draft, position: moved } };
  mocks.get.mockResolvedValue(previous);
  mocks.save.mockResolvedValue(edit);
  mocks.readPublic.mockResolvedValue({ position: place });
  mocks.submit.mockResolvedValue({ ...edit, state: 'pending', has_publication: false });
  const position = ref(place);
  const scope = effectScope();
  try {
    const form = scope.run(() => useAuthorPoiForm(poiId, position, vi.fn()))!;
    await form.load();
    position.value = moved;
    await form.reviewSubmission();
    expect(mocks.save.mock.calls[0]?.[1]).toMatchObject({ position: moved });
    expect(form.review.value?.moved).toBe(true);
    expect(mocks.submit).not.toHaveBeenCalled();
    await form.confirmReview();
    expect(mocks.submit.mock.calls[0]?.[1]).toEqual({
      workflow_revision_id: revision,
      duplicate_confirmation: { review_token: review.review_token },
    });
    expect(form.record.value).toMatchObject({ state: 'pending', has_publication: false });
  }
  finally {
    scope.stop();
  }
});
