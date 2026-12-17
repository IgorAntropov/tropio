import {
  expect,
  it,
  vi,
} from 'vitest';
import { PoiGuideRefreshWorker } from '../src/profile/poi-guide-refresh-worker.js';

const snapshot = {
  run_id: '697c84bd-7dde-4f06-908d-a966e4d8ed80',
  as_of: '2027-01-03T00:00:00.000000Z',
  snapshot_day: '2027-01-03',
  window_start: '2027-01-02T00:00:00.000000Z',
};
const first = {
  run_id: snapshot.run_id,
  as_of: snapshot.as_of,
  snapshot_day: snapshot.snapshot_day,
  items: [{ author_id: '2a83940a-ce32-43bb-8e88-40a487ae6f76', progress: 5 }],
  next_cursor: 'first-page',
};
const final = { ...first, items: [], next_cursor: null };

function fixture() {
  const geo = {
    openPoiGuideSnapshot: vi.fn().mockResolvedValue(undefined),
    readPoiGuidePage: vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(final),
    releasePoiGuideSnapshot: vi.fn().mockResolvedValue(undefined),
  };
  const social = {
    startPoiGuideSnapshot: vi.fn().mockResolvedValue(snapshot),
    stagePoiGuidePage: vi.fn().mockResolvedValue(undefined),
    publishPoiGuideSnapshot: vi.fn().mockResolvedValue(true),
    discardPoiGuideSnapshot: vi.fn().mockResolvedValue(undefined),
  };
  const worker = new PoiGuideRefreshWorker(...[{}, geo, social, false] as unknown as ConstructorParameters<typeof PoiGuideRefreshWorker>);
  return { worker, geo, social };
}

it('relays only pages of the claimed snapshot and publishes after a terminal page', async () => {
  const { worker, social, geo } = fixture();
  const refresh = worker.refresh(snapshot.as_of);
  expect(worker.refresh()).toBe(refresh);
  await expect(refresh).resolves.toBe(true);
  expect(geo.openPoiGuideSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot.run_id, snapshot.as_of, snapshot.window_start);
  expect(geo.readPoiGuidePage.mock.calls).toEqual([[snapshot.run_id, null], [snapshot.run_id, first.next_cursor]]);
  expect(social.stagePoiGuidePage.mock.calls).toEqual([[first, null], [final, first.next_cursor]]);
  expect(social.publishPoiGuideSnapshot).toHaveBeenCalledAfter(social.stagePoiGuidePage);
  expect(social.publishPoiGuideSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot.run_id);
  expect(geo.releasePoiGuideSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot.run_id);
  expect(social.discardPoiGuideSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot.run_id);
});

it('discards a failed or mismatched attempt without publishing it', async () => {
  const { worker, social, geo } = fixture();
  geo.readPoiGuidePage.mockReset().mockResolvedValueOnce(first).mockResolvedValueOnce({ ...final, snapshot_day: '2027-01-04' });
  await expect(worker.refresh()).rejects.toThrow('snapshot page mismatch');
  expect(social.stagePoiGuidePage).toHaveBeenCalledExactlyOnceWith(first, null);
  expect(social.publishPoiGuideSnapshot).not.toHaveBeenCalled();
  expect(social.discardPoiGuideSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot.run_id);
  expect(geo.releasePoiGuideSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot.run_id);

  geo.readPoiGuidePage.mockReset().mockRejectedValueOnce(new Error('Travel unavailable'));
  await expect(worker.refresh()).rejects.toThrow('Travel unavailable');
  expect(social.publishPoiGuideSnapshot).not.toHaveBeenCalled();
  expect(social.discardPoiGuideSnapshot).toHaveBeenCalledTimes(2);
});

it('skips Geo when the UTC day already has a published result', async () => {
  const { worker, geo, social } = fixture();
  social.startPoiGuideSnapshot.mockResolvedValueOnce(undefined);
  await expect(worker.refresh()).resolves.toBe(false);
  expect(geo.openPoiGuideSnapshot).not.toHaveBeenCalled();
  expect(social.publishPoiGuideSnapshot).not.toHaveBeenCalled();
});
