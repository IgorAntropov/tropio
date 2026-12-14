import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  parsePoiTripSource,
  readPoiTripSource,
} from './poi-trip-source';

const mocks = vi.hoisted(() => ({ getTrip: vi.fn(), getRoute: vi.fn() }));
vi.mock('@fsd/shared/api', async () => ({
  ...await import('../../../shared/api/resource-id'),
  editorApi: mocks,
}));

const source = {
  trip: '2e57f2fc-eed7-45dc-8584-662c98da91d2',
  day: 'a388da8f-80b9-4391-9af7-74e417d85e39',
  point: '399658f1-8c37-41ef-9aa4-cfd663a03e0e',
};
const routeId = 'c0d0898e-bf6a-4be6-90a0-1220a5468b60';
const trip = { trip_id: source.trip, days: [{ day_id: source.day, route_id: routeId }] };
const point = {
  point_id: source.point,
  name: '<Вид на реку>',
  description: 'Приватная заметка',
  position: { lat: 56.46331, lon: 84.97585 },
  requested_position: { lat: 56.46332, lon: 84.97586 },
};
const route = {
  route_id: routeId,
  route_revision_id: 'fc0a6432-99d1-4abd-a0fc-ec2e7c68b14a',
  availability: 'available',
  points: [point],
};
const signal = new AbortController().signal;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getTrip.mockResolvedValue(trip);
  mocks.getRoute.mockResolvedValue(route);
});

it('accepts only a single UUID for each source parameter', () => {
  expect(parsePoiTripSource({ ...source, trip: source.trip.toUpperCase() })).toEqual(source);
  expect(parsePoiTripSource({ ...source, point: [source.point] })).toBeUndefined();
  expect(parsePoiTripSource({ ...source, trip: '/map' })).toBeUndefined();
  expect(parsePoiTripSource({ trip: source.trip, day: source.day })).toBeUndefined();
});

it('reads the bound route and copies only the name and user-selected position', async () => {
  expect(await readPoiTripSource(source, signal)).toEqual({ name: point.name, position: point.requested_position });
  expect(mocks.getTrip).toHaveBeenCalledWith(source.trip, signal);
  expect(mocks.getRoute).toHaveBeenCalledWith(routeId, signal);
});

it('stops before reading Geo when Travel rejects ownership or the trip day is unavailable', async () => {
  const denied = new Error('Trip not found');
  mocks.getTrip.mockRejectedValueOnce(denied)
    .mockResolvedValueOnce({ ...trip, organization_id: routeId })
    .mockResolvedValueOnce({ ...trip, days: [] });
  await expect(readPoiTripSource(source, signal)).rejects.toBe(denied);
  expect(await readPoiTripSource(source, signal)).toBeUndefined();
  expect(await readPoiTripSource(source, signal)).toBeUndefined();
  expect(mocks.getRoute).not.toHaveBeenCalled();
});

it('withholds prefilling for restricted geometry, a missing revision, or a linked POI', async () => {
  mocks.getRoute.mockResolvedValueOnce({ ...route, availability: 'geometry_restricted' })
    .mockResolvedValueOnce({ ...route, route_revision_id: null })
    .mockResolvedValueOnce({ ...route, points: [{ ...point, poi_id: routeId }] });
  expect(await readPoiTripSource(source, signal)).toBeUndefined();
  expect(await readPoiTripSource(source, signal)).toBeUndefined();
  expect(await readPoiTripSource(source, signal)).toBeUndefined();
});

it('does not pass the source to Geo after navigation cancels the Travel read', async () => {
  const request = new AbortController();
  mocks.getTrip.mockImplementationOnce(async () => {
    request.abort();
    return trip;
  });
  await expect(readPoiTripSource(source, request.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(mocks.getRoute).not.toHaveBeenCalled();
});
