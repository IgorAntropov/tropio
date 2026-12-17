import {
  expect,
  it,
  vi,
} from 'vitest';
import { ProfilePoiFavorite } from '../src/profile/profile-poi-favorite.js';

const authorId = '697c84bd-7dde-4f06-908d-a966e4d8ed80';
const calculatedAt = '2026-12-17T10:05:00Z';
const snapshot = {
  calculated_at: calculatedAt,
  geo_version: '12',
  grade: 1,
  next_threshold: 50,
  progress: 10,
  reaction_version: '31',
};
const current = {
  calculated_at: calculatedAt,
  code: 'poi_favorite',
  grade: 1,
  next_threshold: 50,
  progress: 10,
  state: 'current',
};

function fixture() {
  const geo = { readPoiFavoriteGeoVersion: vi.fn().mockResolvedValue('12') };
  const social = {
    readPoiFavoriteProgress: vi.fn().mockResolvedValue({ snapshot, reaction_version: '31' }),
    requestInitialPoiFavoriteCalculation: vi.fn().mockResolvedValue(undefined),
  };
  const profile = new ProfilePoiFavorite(...[geo, social] as unknown as ConstructorParameters<typeof ProfilePoiFavorite>);
  return { geo, social, profile };
}

it('returns only private profile fields and marks previous progress stale when either source changes', async () => {
  const { geo, social, profile } = fixture();
  expect(await profile.ownProgress(authorId)).toEqual(current);
  geo.readPoiFavoriteGeoVersion.mockResolvedValueOnce('13');
  expect(await profile.ownProgress(authorId)).toEqual({ ...current, state: 'stale' });
  social.readPoiFavoriteProgress.mockResolvedValueOnce({ snapshot, reaction_version: '32' });
  expect(await profile.ownProgress(authorId)).toEqual({ ...current, state: 'stale' });
});

it('keeps the previous complete progress when Geo is unavailable', async () => {
  const { geo, profile } = fixture();
  geo.readPoiFavoriteGeoVersion.mockRejectedValueOnce(new Error('Geo unavailable'));
  expect(await profile.ownProgress(authorId)).toEqual({ ...current, state: 'stale' });
});

it('enqueues a first calculation and distinguishes pending progress from a confirmed zero', async () => {
  const { social, profile } = fixture();
  social.readPoiFavoriteProgress.mockResolvedValueOnce({ reaction_version: '0' });
  expect(await profile.ownProgress(authorId)).toEqual({
    calculated_at: null,
    code: 'poi_favorite',
    grade: null,
    next_threshold: null,
    progress: null,
    state: 'pending',
  });
  expect(social.requestInitialPoiFavoriteCalculation).toHaveBeenCalledExactlyOnceWith(authorId);
  social.readPoiFavoriteProgress.mockResolvedValueOnce({
    reaction_version: '0',
    snapshot: {
      ...snapshot,
      grade: null,
      next_threshold: 10,
      progress: 0,
      reaction_version: '0',
    },
  });
  expect(await profile.ownProgress(authorId)).toEqual({
    ...current,
    grade: null,
    next_threshold: 10,
    progress: 0,
  });
});
