import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import { IdentityResponseError } from '@fsd/shared/api';
import type { PoiRatingView } from '@fsd/shared/api/poi-ratings';
import { usePoiRating } from './use-poi-rating';

const api = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));

vi.mock('@fsd/shared/api', async () => ({
  ...await import('../../../shared/api/read-failure'),
  IdentityResponseError: (await import('../../../shared/api/identity')).IdentityResponseError,
}));
vi.mock('@fsd/shared/api/poi-ratings', () => ({ poiRatingsApi: api }));

const baseline: PoiRatingView = {
  position_revision_id: 'position',
  public_epoch: 'epoch',
  summary: { average: 4, count: 2 },
  my_rating: { score: 4, visibility: 'public', revision_id: 'vote' },
  can_rate: true,
};

const changed: PoiRatingView = {
  ...baseline,
  position_revision_id: 'new-position',
  public_epoch: 'new-epoch',
  my_rating: null,
};
const publicScope = { poiId: 'place', viewer: 'viewer' };

beforeEach(() => {
  vi.resetAllMocks();
  api.read.mockResolvedValue(baseline);
});

it('preserves the write key and request body across a retry, but starts a new command after a choice', async () => {
  api.write.mockRejectedValue(new IdentityResponseError(503, 'DEPENDENCY_UNAVAILABLE'));
  const rating = usePoiRating(() => publicScope, vi.fn(), vi.fn());
  await rating.load();
  expect(await rating.save(5)).toBe(false);
  expect(rating.issue.value).toBe('retry');
  expect(rating.response.value).toBe(baseline);
  const [scope, body, key] = api.write.mock.calls[0]!;
  expect(body).toEqual({
    score: 5,
    position_revision_id: 'position',
    public_epoch: 'epoch',
    expected_rating_revision_id: 'vote',
  });

  await rating.save(5);
  expect(api.write).toHaveBeenLastCalledWith(scope, body, key, 'viewer', expect.any(AbortSignal));
  rating.choose();
  await rating.save(1);
  expect(api.write.mock.calls[2]![1]).toMatchObject({ score: 1 });
  expect(api.write.mock.calls[2]![2]).not.toBe(key);
});

it('reloads a changed context without repeating a write until another explicit save', async () => {
  const revalidate = vi.fn().mockResolvedValue(true);
  api.read.mockReset().mockResolvedValueOnce(baseline).mockResolvedValueOnce(changed);
  api.write.mockRejectedValueOnce(new IdentityResponseError(409, 'POI_RATING_CONTEXT_CHANGED')).mockResolvedValue(changed);
  const rating = usePoiRating(() => publicScope, vi.fn(), revalidate);
  await rating.load();
  await rating.save(5);
  expect(rating.issue.value).toBe('context');
  expect(revalidate).toHaveBeenCalledOnce();
  expect(rating.response.value).toBe(changed);
  expect(api.write).toHaveBeenCalledTimes(1);

  expect(await rating.save(3)).toBe(false);
  rating.choose();
  await rating.save(3);
  expect(api.write.mock.calls[1]![1]).toEqual({
    score: 3,
    position_revision_id: 'new-position',
    public_epoch: 'new-epoch',
    expected_rating_revision_id: null,
  });
  expect(api.write.mock.calls[1]![2]).not.toBe(api.write.mock.calls[0]![2]);
});

it('waits for the place refresh before reading a changed rating and retries that refresh after a failure', async () => {
  const pending = Promise.withResolvers<boolean>();
  const refresh = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(true);
  api.read.mockReset().mockResolvedValueOnce(baseline).mockResolvedValueOnce(changed);
  api.write.mockRejectedValueOnce(new IdentityResponseError(409, 'POI_RATING_CONTEXT_CHANGED')).mockResolvedValue(changed);
  const rating = usePoiRating(() => publicScope, vi.fn(), refresh);
  await rating.load();
  const saving = rating.save(5);
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(rating.loading.value).toBe(true);
  expect(api.read).toHaveBeenCalledTimes(1);
  rating.choose();
  expect(await rating.save(3)).toBe(false);

  pending.resolve(false);
  expect(await saving).toBe(false);
  expect(rating.readingFailed.value).toBe(true);
  expect(api.read).toHaveBeenCalledTimes(1);
  expect(await rating.save(3)).toBe(false);

  await rating.load();
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(api.read).toHaveBeenCalledTimes(2);
  expect(rating.readingFailed.value).toBe(false);
  expect(await rating.save(3)).toBe(false);
  rating.choose();
  expect(await rating.save(3)).toBe(true);
  expect(api.write).toHaveBeenCalledTimes(2);
});

it('refreshes only the rating on a vote revision conflict and keeps the selected score for explicit save', async () => {
  const updated = { ...baseline, my_rating: { score: 2, visibility: 'public' as const, revision_id: 'new-vote' } };
  const refresh = vi.fn();
  api.read.mockReset().mockResolvedValueOnce(baseline).mockResolvedValueOnce(updated);
  api.write.mockRejectedValueOnce(new IdentityResponseError(409, 'POI_RATING_STATE_CHANGED')).mockResolvedValue(updated);
  const rating = usePoiRating(() => publicScope, vi.fn(), refresh);
  await rating.load();
  expect(await rating.save(5)).toBe(false);
  expect(refresh).not.toHaveBeenCalled();
  expect(rating.requiresChoice.value).toBe(false);
  expect(rating.issue.value).toBe('changed');
  expect(api.write).toHaveBeenCalledTimes(1);
  expect(await rating.save(5)).toBe(true);
  expect(api.write.mock.calls[1]![1]).toMatchObject({ score: 5, expected_rating_revision_id: 'new-vote' });
});

it('sends a personal command without a public epoch and clears the result when access is withdrawn', async () => {
  const unavailable = vi.fn();
  api.read.mockResolvedValue({ ...baseline, public_epoch: null, summary: null });
  api.write.mockRejectedValue(new IdentityResponseError(404, 'NOT_FOUND'));
  const rating = usePoiRating(() => ({ ...publicScope, tripId: 'trip' }), unavailable, vi.fn());
  await rating.load();
  await rating.save(5);
  expect(api.write.mock.calls[0]![1]).toEqual({
    score: 5,
    position_revision_id: 'position',
    expected_rating_revision_id: 'vote',
  });
  expect(unavailable).toHaveBeenCalledOnce();
  expect(rating.response.value).toBeUndefined();
});

it('discards a late response from the previous viewer and hides a guest personal vote', async () => {
  const late = Promise.withResolvers<PoiRatingView>();
  let viewer: string | null = publicScope.viewer;
  api.read.mockReset().mockReturnValueOnce(late.promise).mockResolvedValueOnce(baseline);
  const rating = usePoiRating(() => ({ ...publicScope, viewer }), vi.fn(), vi.fn());
  const reading = rating.load();
  const signal = api.read.mock.calls[0]![1] as AbortSignal;
  viewer = null;
  rating.reset();
  await rating.load();
  expect(signal.aborted).toBe(true);
  late.resolve(baseline);
  await reading;
  expect(rating.response.value?.my_rating).toBeNull();
  expect(await rating.save(5)).toBe(false);
  expect(api.write).not.toHaveBeenCalled();
});
