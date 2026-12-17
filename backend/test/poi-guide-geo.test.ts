import type { PoolClient } from 'pg';
import {
  expect,
  it,
  vi,
} from 'vitest';
import type { GeoDatabase } from '../src/geo/geo-database.js';
import { PoiGuideGeo } from '../src/geo/pois/poi-guide-geo.js';
import type { TripPoiInterval } from '../src/geo/pois/poi-trip-use-evidence.js';
import { TravelService } from '../src/travel/travel.service.js';

const uuid = (value: number) => `00000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`;
const runId = uuid(1);
const author = uuid(2);
const otherAuthor = uuid(3);
const firstPlace = uuid(4);
const secondPlace = uuid(5);
const start = '2027-01-03T00:00:00.000000Z';
const through = '2027-01-04T00:00:00.000000Z';
const before = '2027-01-02T00:00:00.000000Z';
const oneMicrosecondAfterStart = '2027-01-03T00:00:00.000001Z';
const snapshot = {
  run_id: runId,
  as_of: through,
  snapshot_day: '2027-01-04',
  window_start: start,
};

function link(id: number, person: number, place = firstPlace, from = before, until: string | null = null) {
  return {
    id: uuid(id),
    author_id: author,
    trip_id: uuid(id + 100),
    poi_id: place,
    added_by_user_id: uuid(person),
    visible_from: from,
    visible_until: until,
  };
}

function fixtures(rows: readonly (TripPoiInterval & { author_id: string })[] = [], authors = [author, otherAuthor]) {
  const query = vi.fn(async (sql: string, values: readonly unknown[] = []) => {
    if (sql.includes('FROM geo.poi_guide_runs WHERE')) {
      return { rows: [snapshot], rowCount: 1 };
    }
    if (sql.includes('SELECT DISTINCT place.author_id')) {
      const after = values[1] as string | null;
      return { rows: authors.filter(id => !after || id > after).slice(0, 65).map(author_id => ({ author_id })) };
    }
    if (sql.includes('JOIN geo.poi_trip_visibility_intervals')) {
      const after = values[4];
      const offset = after ? rows.findIndex(row => row.id === after) + 1 : 0;
      return { rows: rows.slice(offset, offset + 512) };
    }
    return { rowCount: 1 };
  });
  const transaction = vi.fn((work: (client: PoolClient) => Promise<unknown>) => work({ query } as unknown as PoolClient));
  const database = { transaction } as unknown as GeoDatabase;
  const readiness = vi.fn(async (_asOf: string, trips: readonly string[]) =>
    new Map(trips.map(trip => [trip, [{ readyFrom: before, readyUntil: null }]])));
  const geo = new PoiGuideGeo(database, { poiTripReadiness: readiness } as unknown as TravelService);
  return {
    geo,
    query,
    readiness,
    transaction,
  };
}

it('counts one person across the author places and keeps exactly 24 hours within one pair', async () => {
  const rows = [
    link(10, 10),
    link(11, 11, firstPlace, start),
    link(12, 12, firstPlace, oneMicrosecondAfterStart),
    link(13, 13, firstPlace, before, through),
    link(14, 14, firstPlace, before, oneMicrosecondAfterStart),
    link(15, 14, firstPlace, oneMicrosecondAfterStart),
    link(16, 15, firstPlace, before, oneMicrosecondAfterStart),
    link(17, 10, secondPlace),
    link(18, 15, secondPlace, oneMicrosecondAfterStart),
  ];
  const { geo, query, readiness } = fixtures(rows);

  expect(await geo.readPoiGuidePage(runId, null)).toEqual({
    run_id: runId,
    as_of: through,
    snapshot_day: '2027-01-04',
    items: [{ author_id: author, progress: 3 }, { author_id: otherAuthor, progress: 0 }],
    next_cursor: null,
  });
  expect(readiness).toHaveBeenCalledWith(through, rows.map(row => row.trip_id), start);
  const [, args] = query.mock.calls.find(([sql]) => sql.includes('JOIN geo.poi_trip_visibility_intervals'))!;
  expect(args).toEqual([through, [author, otherAuthor], null, null, null, start, 512]);
});

it('stops a page on unconfirmed Travel evidence', async () => {
  const { geo, readiness } = fixtures([link(10, 10)]);
  readiness.mockResolvedValueOnce(new Map());

  await expect(geo.readPoiGuidePage(runId, null)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
});

it('keeps intervals of the same pair across link pages and counts beyond grade III', async () => {
  const firstPage = Array.from({ length: 512 }, (_, index) => link(1000 + index, 10, firstPlace, before, oneMicrosecondAfterStart));
  const continuation = link(1512, 10, firstPlace, oneMicrosecondAfterStart);
  const otherPeople = Array.from({ length: 51 }, (_, index) => link(2000 + index, 20 + index));
  const { geo, readiness } = fixtures([...firstPage, continuation, ...otherPeople], [author]);

  expect(await geo.readPoiGuidePage(runId, null)).toMatchObject({
    items: [{ author_id: author, progress: 52 }],
    next_cursor: null,
  });
  expect(readiness).toHaveBeenCalledTimes(2);
});

it('binds its keyset cursor to the run and confirms Travel even for a page without links', async () => {
  const authors = Array.from({ length: 65 }, (_, index) => uuid(index + 10));
  const { geo, readiness, transaction } = fixtures([], authors);
  const page = await geo.readPoiGuidePage(runId, null);
  expect(page.items.map(({ author_id }) => author_id)).toEqual(authors.slice(0, 64));
  expect(page.next_cursor).toEqual(`${runId}:${authors[63]}`);
  expect(await geo.readPoiGuidePage(runId, page.next_cursor)).toMatchObject({
    items: [{ author_id: authors[64], progress: 0 }],
    next_cursor: null,
  });
  expect(readiness.mock.calls).toEqual([[through, [], start], [through, [], start]]);

  await expect(geo.readPoiGuidePage(runId, `${uuid(2)}:${authors[63]}`)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  expect(transaction).toHaveBeenCalledTimes(2);
});

it('confirms Travel before opening the Geo transaction', async () => {
  const { geo, readiness, transaction } = fixtures();
  readiness.mockRejectedValueOnce(new Error('Travel unavailable'));

  await expect(geo.openPoiGuideSnapshot(runId, through, start)).rejects.toThrow('Travel unavailable');
  expect(readiness).toHaveBeenCalledWith(through, [], start);
  expect(transaction).not.toHaveBeenCalled();
});

it('treats an empty Travel request as complete only when the history covers the window', async () => {
  const query = vi.fn()
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({ rowCount: 0 });
  const transaction = (work: (client: PoolClient) => Promise<unknown>) => work({ query } as unknown as PoolClient);
  const travel = new TravelService(...[{ transaction }, {}, {}, false] as unknown as ConstructorParameters<typeof TravelService>);

  await expect(travel.poiTripReadiness(through, [], start)).resolves.toEqual(new Map());
  await expect(travel.poiTripReadiness(through, [], start)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  expect(query).toHaveBeenNthCalledWith(1, 'SELECT travel.confirm_poi_integrity_snapshot($1)', [through]);
  expect(query).toHaveBeenNthCalledWith(4, expect.stringContaining('retained_from <= $1::timestamptz'), [start]);
});
