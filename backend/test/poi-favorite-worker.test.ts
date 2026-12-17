import {
  expect,
  it,
  vi,
} from 'vitest';
import { PoiFavoriteRefreshWorker } from '../src/profile/poi-favorite-refresh-worker.js';

const authorId = '697c84bd-7dde-4f06-908d-a966e4d8ed80';
const places = [
  { poi_id: '23915ed5-b6ae-42ac-950f-376d0d5f07b4', position_revision_id: '77f83171-29dc-46c7-b3ce-8eaea5335559' },
  { poi_id: '7ed2ce8f-b4f4-41a8-be8c-5aa5ee4b3022', position_revision_id: 'b6efa130-0b3e-486a-9588-a9f9af7eb832' },
];
const aggregate = { calculated_at: '2026-12-17T10:05:00Z', progress: 10, reaction_version: '31' };

function fixture() {
  const geo = {
    pendingPoiFavoriteAuthors: vi.fn().mockResolvedValue([authorId]),
    readPoiFavoriteSources: vi.fn()
      .mockResolvedValueOnce({
        author_id: authorId,
        geo_version: '12',
        next_cursor: 'page-2',
        places: [places[0]],
      })
      .mockResolvedValueOnce({
        author_id: authorId,
        geo_version: '12',
        next_cursor: null,
        places: [places[1]],
      }),
    readPoiFavoriteGeoVersion: vi.fn().mockResolvedValue('12'),
    acknowledgePoiFavoriteSources: vi.fn().mockResolvedValue(undefined),
  };
  const social = {
    pendingPoiFavoriteAuthors: vi.fn().mockResolvedValue([authorId]),
    readPoiFavoriteLikeCount: vi.fn().mockResolvedValue(aggregate),
    applyPoiFavoriteSnapshot: vi.fn().mockResolvedValue(true),
  };
  const worker = new PoiFavoriteRefreshWorker(...[{}, geo, social, false] as unknown as ConstructorParameters<typeof PoiFavoriteRefreshWorker>);
  return { geo, social, worker };
}

it('counts all pages of one Geo version and acknowledges only after Social accepts the snapshot', async () => {
  const { geo, social, worker } = fixture();
  await worker.refreshPending();
  expect(geo.readPoiFavoriteSources).toHaveBeenCalledTimes(2);
  expect(geo.readPoiFavoriteSources).toHaveBeenNthCalledWith(2, authorId, 'page-2');
  expect(social.readPoiFavoriteLikeCount).toHaveBeenCalledExactlyOnceWith(authorId, places);
  expect(social.applyPoiFavoriteSnapshot).toHaveBeenCalledExactlyOnceWith({
    author_id: authorId,
    geo_version: '12',
    ...aggregate,
  });
  expect(geo.acknowledgePoiFavoriteSources).toHaveBeenCalledExactlyOnceWith(authorId, '12');
  expect(social.applyPoiFavoriteSnapshot).toHaveBeenCalledBefore(geo.acknowledgePoiFavoriteSources);
});

it('discards a mixed snapshot when a place is withdrawn during Social reading', async () => {
  const { geo, social, worker } = fixture();
  social.readPoiFavoriteLikeCount.mockImplementationOnce(async () => {
    geo.readPoiFavoriteGeoVersion.mockResolvedValue('13');
    return aggregate;
  });
  await worker.refreshPending();
  expect(social.readPoiFavoriteLikeCount).toHaveBeenCalledOnce();
  expect(social.applyPoiFavoriteSnapshot).not.toHaveBeenCalled();
  expect(geo.acknowledgePoiFavoriteSources).not.toHaveBeenCalled();
});

it('leaves Geo work pending when Social rejects an older reaction version', async () => {
  const { geo, social, worker } = fixture();
  social.applyPoiFavoriteSnapshot.mockResolvedValueOnce(false);
  await worker.refreshPending();
  expect(social.applyPoiFavoriteSnapshot).toHaveBeenCalledOnce();
  expect(geo.acknowledgePoiFavoriteSources).not.toHaveBeenCalled();
});

it('does not publish an aggregate when a later Geo page fails', async () => {
  const { geo, social, worker } = fixture();
  geo.readPoiFavoriteSources.mockReset()
    .mockResolvedValueOnce({
      author_id: authorId,
      geo_version: '12',
      next_cursor: 'page-2',
      places: [places[0]],
    })
    .mockRejectedValueOnce(new Error('Geo unavailable'));
  await worker.refreshPending();
  expect(social.readPoiFavoriteLikeCount).not.toHaveBeenCalled();
  expect(social.applyPoiFavoriteSnapshot).not.toHaveBeenCalled();
  expect(geo.acknowledgePoiFavoriteSources).not.toHaveBeenCalled();
});

it('reaches later pending authors when an entire earlier batch changes during the read', async () => {
  const { geo, social, worker } = fixture();
  const firstBatch = Array.from({ length: 64 }, (_, index) => `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`);
  geo.pendingPoiFavoriteAuthors.mockResolvedValueOnce(firstBatch).mockResolvedValueOnce([authorId]);
  social.pendingPoiFavoriteAuthors.mockResolvedValue([]);
  geo.readPoiFavoriteSources.mockReset().mockImplementation(async id => ({
    author_id: id,
    geo_version: '12',
    places: [],
    next_cursor: null,
  }));
  geo.readPoiFavoriteGeoVersion.mockImplementation(async id => id === authorId ? '12' : '13');

  await worker.refreshPending();
  expect(social.applyPoiFavoriteSnapshot).not.toHaveBeenCalled();

  await worker.refreshPending();
  expect(geo.pendingPoiFavoriteAuthors).toHaveBeenNthCalledWith(2, 64, firstBatch.at(-1));
  expect(social.applyPoiFavoriteSnapshot).toHaveBeenCalledExactlyOnceWith({ author_id: authorId, geo_version: '12', ...aggregate });
  expect(geo.acknowledgePoiFavoriteSources).toHaveBeenCalledExactlyOnceWith(authorId, '12');
});
